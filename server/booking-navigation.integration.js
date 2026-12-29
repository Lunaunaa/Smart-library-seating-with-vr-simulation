// Exercise HTTP booking and navigation against PostgreSQL inside one rollback-only transaction.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import pool from "./db.js";
import { planRoute } from "./navigation.js";

process.env.JWT_SECRET ||= randomBytes(32).toString("hex");
const client = await pool.connect();
const originalQuery = pool.query;
const originalConnect = pool.connect;
let server;
let sequence = 0;
try {
  await client.query("BEGIN");
  const password = randomBytes(24).toString("hex");
  const hash = await bcrypt.hash(password, 12);
  const emails = [0, 1].map(() => `test-${randomUUID()}@rvce.edu.in`);
  for (const email of emails) {
    await client.query("INSERT INTO users (email,display_name,password_hash) VALUES ($1,$2,$3)", [email, "Temporary test student", hash]);
  }
  pool.query = client.query.bind(client);
  // The application uses its normal transaction helper. Nest those operations
  // as savepoints so no test account or booking can be committed.
  pool.connect = async () => {
    const name = "seatspace_test_" + (++sequence);
    return {
      async query(sql, values) {
        if (sql === "BEGIN") return client.query("SAVEPOINT " + name);
        if (sql === "COMMIT") return client.query("RELEASE SAVEPOINT " + name);
        if (sql === "ROLLBACK") {
          await client.query("ROLLBACK TO SAVEPOINT " + name);
          return client.query("RELEASE SAVEPOINT " + name);
        }
        return client.query(sql, values);
      },
      release() {},
    };
  };
  const { default: app } = await import("./app.js");
  server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(path, method = "GET", body, cookie) {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => ({})), cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }
  const cookies = [];
  for (const email of emails) {
    const result = await call("/api/auth/login", "POST", { email, password });
    assert.equal(result.status, 200);
    cookies.push(result.cookie);
  }
  const start = new Date(Date.now() + 60 * 60 * 1000);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const candidates = {};
  for (const floor of [3, 4]) {
    const layout = await call(`/api/floors/${floor}/layout`);
    assert.equal(layout.status, 200);
    const availability = await call(`/api/floors/${floor}/availability?startAt=${encodeURIComponent(start.toISOString())}&endAt=${encodeURIComponent(end.toISOString())}`);
    assert.equal(availability.status, 200);
    const available = new Set(availability.body.seats.filter((s) => s.status === "available").map((s) => s.seatId ?? s.id));
    candidates[floor] = layout.body.tables.flatMap((t) => t.seats).find((s) => available.has(s.id)
      && planRoute(layout.body.layout, layout.body.tables, s.id))?.id;
    assert.ok(candidates[floor], `Floor ${floor} needs an available, reachable seat`);
  }
  const payload = (seatId) => ({ seatId, startAt: start.toISOString(), endAt: end.toISOString() });
  const first = await call("/api/bookings", "POST", payload(candidates[3]), cookies[0]);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.booking.seatId, candidates[3]);
  const conflict = await call("/api/bookings", "POST", payload(candidates[4]), cookies[0]);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "STUDENT_BOOKING_OVERLAP");
  assert.equal((await call("/api/bookings", "POST", payload(candidates[3]), cookies[1])).status, 409);
  assert.equal((await call(`/api/bookings/${first.body.booking.id}/cancel`, "PATCH", {}, cookies[1])).status, 404);
  for (const message of ["Find an available seat on the third floor", "Find a seat near a window", "Show my current booking", "Cancel my booking", "Navigate to my booked seat"]) {
    assert.equal((await call("/api/assistant/interpret", "POST", { message }, cookies[0])).status, 200);
  }
  const route3 = await call(`/api/navigation/bookings/${first.body.booking.id}`, "GET", undefined, cookies[0]);
  assert.equal(route3.status, 200);
  assert.equal(route3.body.seatId, candidates[3]);
  assert.equal(route3.body.floorNumber, 3);
  assert.equal((await call(`/api/bookings/${first.body.booking.id}/cancel`, "PATCH", {}, cookies[0])).status, 200);
  const second = await call("/api/bookings", "POST", payload(candidates[4]), cookies[0]);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const route4 = await call(`/api/navigation/bookings/${second.body.booking.id}`, "GET", undefined, cookies[0]);
  assert.equal(route4.status, 200);
  assert.equal(route4.body.seatId, candidates[4]);
  assert.equal(route4.body.floorNumber, 4);
  assert.equal((await call(`/api/bookings/${second.body.booking.id}/cancel`, "PATCH", {}, cookies[0])).status, 200);
  console.log("Passed: real HTTP login, both-floor booking and navigation, conflicts, ownership, cancellation and student assistant. All PostgreSQL changes roll back.");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  pool.query = originalQuery;
  pool.connect = originalConnect;
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}

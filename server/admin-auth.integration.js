// Exercise the real password routes with temporary PostgreSQL rows, then roll back.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import pool from "./db.js";
import { planRoute } from "./navigation.js";

const adminEmail = `test-admin-${randomUUID()}@rvce.edu.in`;
const studentEmail = `test-student-${randomUUID()}@rvce.edu.in`;
const password = randomBytes(32).toString("hex");
process.env.ADMIN_EMAILS = adminEmail;
process.env.JWT_SECRET ||= randomBytes(32).toString("hex");
const client = await pool.connect();
const originalQuery = pool.query;
let server;
try {
  await client.query("BEGIN");
  const hash = await bcrypt.hash(password, 12);
  for (const email of [adminEmail, studentEmail]) {
    await client.query("INSERT INTO users (email,display_name,password_hash) VALUES ($1,$2,$3)", [email, "Temporary test account", hash]);
  }
  // Keep every API query in the same transaction, invisible to other sessions.
  pool.query = client.query.bind(client);
  const { default: app } = await import("./app.js");
  server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await login("/api/auth/admin/login", { email: adminEmail, password: "wrong-password" })).status, 401);
  const admin = await login("/api/auth/admin/login", { email: adminEmail, password });
  assert.equal(admin.status, 200);
  assert.equal((await admin.json()).user.isAdmin, true);
  const cookie = admin.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(base + "/api/admin/layout/floors/3", { headers: { cookie } })).status, 200);
  const unity = await login("/api/auth/login", { email: adminEmail, password });
  assert.equal(unity.status, 200);
  assert.equal((await unity.json()).user.isAdmin, true);
  assert.equal((await login("/api/auth/admin/login", { email: studentEmail, password })).status, 401);
  const student = await login("/api/auth/login", { email: studentEmail, password });
  assert.equal(student.status, 200);
  const studentCookie = student.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(base + "/api/admin/layout/floors/3", { headers: { cookie: studentCookie } })).status, 403);
  const assistant = (path, cookie, message) => fetch(base+path, {method:"POST",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({message})});
  assert.equal((await assistant("/api/admin/assistant/interpret", studentCookie, "Add six seats to T11")).status, 403);
  assert.equal((await assistant("/api/admin/assistant/interpret", cookie, "Add six seats to T11")).status, 200);
  assert.equal((await assistant("/api/assistant/interpret", studentCookie, "Find seats on the third floor")).status, 200);
  const floor = (await client.query("SELECT layout FROM library_floors WHERE floor_number=3")).rows[0];
  const tables = (await client.query(`SELECT t.id,t.label,t.position,t.dimensions,t.rotation,
    COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'position',s.position)) FILTER (WHERE s.id IS NOT NULL),'[]') seats
    FROM library_tables t LEFT JOIN seats s ON s.table_id=t.id AND s.is_active
    WHERE t.floor_number=3 AND t.is_active GROUP BY t.id`)).rows;
  const target = tables.flatMap((table)=>table.seats).find((seat)=>planRoute(floor.layout,tables,seat.id));
  assert.ok(target, "At least one floor-3 seat must have a route");
  const userId = (await client.query("SELECT id FROM users WHERE email=$1",[studentEmail])).rows[0].id;
  const booking = (await client.query(`INSERT INTO bookings (seat_id,user_id,start_at,end_at,check_in_deadline)
    VALUES ($1,$2,now()+interval '1 hour',now()+interval '2 hours',now()+interval '70 minutes') RETURNING id`,[target.id,userId])).rows[0];
  const route = await fetch(base+`/api/navigation/bookings/${booking.id}`,{headers:{cookie:studentCookie}});
  assert.equal(route.status,200); assert.equal((await route.json()).seatId,target.id);
  const startsResponse = await fetch(base+`/api/navigation/bookings/${booking.id}?listStarts=1`,{headers:{cookie:studentCookie}});
  assert.equal(startsResponse.status,200);
  const starts = (await startsResponse.json()).starts;
  assert.ok(starts.some((point) => point.id === "entrance"));
  assert.equal((await fetch(base+`/api/navigation/bookings/${booking.id}?start=unknown`,{headers:{cookie:studentCookie}})).status,422);
  assert.equal((await fetch(base+`/api/navigation/bookings/${booking.id}?startFloor=4`,{headers:{cookie:studentCookie}})).status,422);
  assert.equal((await fetch(base+`/api/navigation/bookings/${booking.id}`,{headers:{cookie}})).status,404);
  const logout = await fetch(base+"/api/auth/logout",{method:"POST",headers:{cookie}});
  assert.equal(logout.status,204); assert.match(logout.headers.get("set-cookie"),/Expires=Thu, 01 Jan 1970/i);
  console.log("Passed: admin password login, Unity-compatible password login, invalid password rejection, and student authorization denial. Test accounts will roll back.");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  pool.query = originalQuery;
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}

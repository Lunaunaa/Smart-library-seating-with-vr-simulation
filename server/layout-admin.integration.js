// Run against the configured PostgreSQL database. All test changes are rolled back.
import "dotenv/config";
import assert from "node:assert/strict";
import express from "express";
import pool from "./db.js";
import { registerLayoutAdminRoutes } from "./layout-admin.js";

const client = await pool.connect();
let server;
try {
  await client.query("BEGIN");
  const actor = (await client.query("SELECT id FROM users ORDER BY created_at LIMIT 1")).rows[0];
  assert.ok(actor, "An existing user is required as the temporary audit actor");
  const floors = (await client.query("SELECT floor_number,layout_version,layout FROM library_floors WHERE floor_number IN (3,4)")).rows;
  const versions = Object.fromEntries(floors.map((floor) => [String(floor.floor_number), Number(floor.layout_version)]));
  const centers = Object.fromEntries(floors.map((floor) => {
    const zone = floor.layout.zones.find((item) => item.w >= 2 && item.d >= 2);
    assert.ok(zone, `Floor ${floor.floor_number} needs a suitable zone`);
    return [floor.floor_number, [zone.x, zone.z]];
  }));
  const app = express();
  app.use(express.json());
  registerLayoutAdminRoutes(app, {
    pool: client,
    requireUser: (req, res, next) => req.headers["x-test-auth"] === "yes" ? (req.user = actor, next()) : res.sendStatus(401),
    requireAdministrator: (_req, _res, next) => next(),
    withTransaction: async (work) => {
      await client.query("SAVEPOINT layout_test");
      try { const result = await work(client); await client.query("RELEASE SAVEPOINT layout_test"); return result; }
      catch (error) { await client.query("ROLLBACK TO SAVEPOINT layout_test"); throw error; }
    },
  });
  app.use((error, _req, res, _next) => res.status(error.status || (error.name === "ZodError" ? 400 : 500)).json({ error: error.message, code: error.code }));
  server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}/api/admin/layout`;
  async function call(path, method = "GET", body, auth = true) {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(auth ? { "x-test-auth": "yes" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  }
  assert.equal((await call("/floors/3", "GET", undefined, false)).status, 401);
  const create = async (floor) => {
    const [x, z] = centers[floor];
    const result = await call(`/floors/${floor}/tables`, "POST", { label: "Rollback test", seatCount: 2, position: [x, z], dimensions: [0.2, 0.2], outdoor: false,
      seats: [1, 2].map((number) => ({ number, position: { x, z, rotation: 0 } })), expectedVersions: versions });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    Object.assign(versions, result.body.versions);
    return result.body.tableId;
  };
  const table3 = await create(3);
  const table4 = await create(4);
  let result = await call(`/tables/${table3}/seats`, "POST", { number: 3, position: { x: centers[3][0] + 0.1, z: centers[3][1], rotation: 0 }, expectedVersions: versions });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  const seat = result.body.seatId;
  Object.assign(versions, result.body.versions);
  result = await call(`/tables/${table3}`, "PATCH", { rotation: Math.PI / 2, expectedVersions: versions });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  Object.assign(versions, result.body.versions);
  const rotated = (await call("/floors/3")).body.tables.find((table) => table.id === table3).seats.find((item) => item.id === seat);
  assert.ok(Math.abs(rotated.position.x - centers[3][0]) < 1e-6);
  assert.ok(Math.abs(rotated.position.z - (centers[3][1] - 0.1)) < 1e-6);
  result = await call(`/tables/${table3}/seats`, "POST", { seats: [4, 5].map((number) => ({ number, position: { x: centers[3][0], z: centers[3][1], rotation: 0 } })), expectedVersions: versions });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.seats.length, 2);
  Object.assign(versions, result.body.versions);
  assert.equal((await call(`/tables/${table3}/seats`, "POST", { seats: [4, 4].map((number) => ({ number, position: { x: centers[3][0], z: centers[3][1], rotation: 0 } })), expectedVersions: versions })).status, 400);
  assert.equal((await call(`/seats/${seat}`, "PATCH", { tableId: table4, expectedVersions: versions })).status, 400);
  result = await call(`/seats/${seat}`, "PATCH", { tableId: table4, confirmed: true, number: 3, position: { x: centers[4][0], z: centers[4][1], rotation: 0 }, expectedVersions: versions });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  Object.assign(versions, result.body.versions);
  result = await call(`/tables/${table3}/seats`, "POST", { number: 3, position: { x: centers[3][0], z: centers[3][1], rotation: 0 }, expectedVersions: versions });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.notEqual(result.body.seatId, seat, "A moved seat retains its original ID");
  Object.assign(versions, result.body.versions);
  assert.equal((await call(`/seats/${seat}`, "PATCH", { number: 4, expectedVersions: { ...versions, 4: 1 } })).status, 409);
  const booking = await client.query(
    `INSERT INTO bookings (seat_id,user_id,start_at,end_at,check_in_deadline)
     SELECT $1,$2,slot,slot+interval '1 hour',slot+interval '10 minutes'
     FROM (SELECT greatest(now(),COALESCE(max(end_at),now()))+interval '1 day' AS slot FROM bookings) t RETURNING id`,
    [seat, actor.id],
  );
  assert.equal((await call(`/seats/${seat}/deactivate`, "POST", { confirmed: true, expectedVersions: versions })).status, 409);
  await client.query("UPDATE bookings SET status='cancelled',cancelled_at=now() WHERE id=$1", [booking.rows[0].id]);
  assert.equal((await call(`/seats/${seat}/deactivate`, "POST", { expectedVersions: versions })).status, 400);
  result = await call(`/seats/${seat}/deactivate`, "POST", { confirmed: true, expectedVersions: versions });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  Object.assign(versions, result.body.versions);
  assert.equal((await call(`/tables/${table3}`, "PATCH", { targetFloorNumber: 4, expectedVersions: versions })).status, 400);
  result = await call(`/tables/${table3}`, "PATCH", { confirmed: true, targetFloorNumber: 4, position: centers[4], expectedVersions: versions });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  Object.assign(versions, result.body.versions);
  const layout = await call("/floors/4");
  assert.ok(layout.body.tables.some((table) => table.id === table3));
  assert.ok(layout.body.tables.find((table) => table.id === table4).seats.some((item) => item.id === seat && !item.isActive));
  console.log("Passed: authorization, table creation, seat creation, cross-floor moves, stale version rejection, active-booking protection, deactivation, and layout refresh. Transaction will roll back.");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}

import test from "node:test";
import assert from "node:assert/strict";
import { createUnityLayout } from "./export-unity-layout.js";
import { floor4 } from "../src/scene3DData.js";

test("Unity export preserves the approved third-floor layout and stable seat IDs", () => {
  const floor = createUnityLayout();
  const seats = floor.tables.flatMap((table) => table.seats);
  assert.equal(floor.floorNumber, 3);
  assert.equal(floor.tables.length, 24);
  assert.equal(seats.length, 154);
  assert.equal(new Set(seats.map((seat) => seat.id)).size, 154);
  assert.equal(seats.some((seat) => seat.id === "T14-S1"), true);
  assert.equal(seats.some((seat) => seat.id === "T20-S8"), true);
  assert.equal(floor.layout.walls.length > 0, true);
  assert.equal(floor.layout.doors.length > 0, true);
  assert.equal(floor.layout.shelves.length, 9);
});

test("Unity export includes a distinct fourth-floor model and unique seat IDs", () => {
  const floor = createUnityLayout(floor4, 4);
  const seats = floor.tables.flatMap((table) => table.seats);
  assert.equal(floor.floorNumber, 4);
  assert.equal(floor.tables.length, 14);
  assert.equal(seats.length, 95);
  assert.equal(new Set(seats.map((seat) => seat.id)).size, 95);
  assert.ok(floor.layout.roomLabels.some(({ label }) => label.includes("HOD Office")));
  assert.ok(floor.layout.walls.length > 0);
});

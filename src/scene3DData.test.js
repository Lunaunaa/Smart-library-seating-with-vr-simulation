import test from "node:test";
import assert from "node:assert/strict";
import * as layout from "./scene3DData.js";

test("both separate floor models exist and keep stable floor identities", () => {
  assert.ok(layout.floor3);
  assert.ok(layout.floor4);
  assert.equal(layout.floor3.id, "floor-3");
  assert.equal(layout.floor4.id, "floor-4");
});

test("third-floor table IDs and seat IDs are unique and capacities match", () => {
  const tables = layout.floor3.tables;
  assert.equal(tables.length, 24);
  assert.equal(new Set(tables.map(({ id }) => id)).size, tables.length);
  assert.equal(tables.reduce((count, table) => count + table.seats, 0), 154);
  for (const table of tables) assert.equal(table.chairPositions.length, table.seats, table.id);
  assert.ok(tables.some(({ id, label }) => id === "T14" && label.includes("T14")));
  assert.ok(tables.some(({ id, label }) => id === "T20" && label.includes("T20")));
});

test("offline layout still draws every seat without presenting it as bookable", () => {
  const seats = layout.buildSeatState(layout.floor3.tables, {}, layout.STATUS.UNKNOWN);
  assert.equal(Object.keys(seats).length, 154);
  assert.ok(Object.values(seats).every((status) => status === layout.STATUS.UNKNOWN));
});

test("tables use the same image-pixel-to-metre scale as the floor zones", () => {
  const leftPatioTable = layout.floor3.tables.find(({ id }) => id === "T1");
  const largeTable = layout.floor3.tables.find(({ id }) => id === "T6");
  assert.deepEqual(leftPatioTable.size, [0.6, 0.6]);
  assert.deepEqual(largeTable.size, [2, 0.48]);
  assert.ok(layout.floor3.floorZones.some(({ id }) => id === "left-patio"));
  assert.ok(layout.floor3.floorZones.some(({ id }) => id === "garden-patio"));
});

test("garden tables have eight separate chairs around their long sides", () => {
  for (const table of layout.floor3.tables.filter(({ id }) => /^T(?:1[7-9]|2[0-3])$/.test(id))) {
    const left = table.chairPositions.filter(([x]) => x < -0.5);
    const right = table.chairPositions.filter(([x]) => x > 0.5);
    const ends = table.chairPositions.filter(([x]) => Math.abs(x) < 0.01);
    assert.equal(left.length, 3, table.id);
    assert.equal(right.length, 3, table.id);
    assert.equal(ends.length, 2, table.id);
  }
});

test("the washroom partition reaches the T14 row and doors remain represented", () => {
  // Wall extended from pixel y=355 → y=400 so it reaches past T14 (centre y=375, south edge y=399)
  const x = (608 - 680) / 50;
  const zStart = (181 - 400) / 50;
  const zEnd   = (400 - 400) / 50;   // 0.0 — extended endpoint past T14
  assert.ok(
    layout.floor3.wallSegments.some(
      (wall) => wall.x1 === x && wall.x2 === x && wall.z1 === zStart && wall.z2 === zEnd,
    ),
    `Expected a vertical wall at world-x=${x} from z=${zStart} to z=${zEnd} (pixel x=608, y=181→400)`,
  );
  assert.ok(layout.floor3.doors.some(({ id }) => id === "entry-left"));
  assert.ok(layout.floor3.doors.some(({ id }) => id === "entry-right"));
});

test("fourth-floor seats have stable unique IDs and chair counts match the reference-derived layout", () => {
  const tables = layout.floor4.tables;
  const seats = tables.flatMap((table) => table.chairPositions.map((_, index) => `${table.id}-S${index + 1}`));
  assert.equal(tables.length, 14);
  assert.equal(seats.length, 95);
  assert.equal(new Set(tables.map(({ id }) => id)).size, tables.length);
  assert.equal(new Set(seats).size, seats.length);
  for (const table of tables) assert.equal(table.seats, table.chairPositions.length, table.id);
  assert.equal(tables.find(({ id }) => id === "F4-PERIMETER").seats, 31);
  const officeLabel = layout.floor4.roomLabels.find(({ id }) => id === "hod");
  const officeZone = layout.floor4.floorZones.find(({ id }) => id === "hod-office");
  assert.ok(officeLabel?.label.includes("Librarian / Library") && officeLabel.label.includes("HOD Office"));
  assert.ok(officeLabel.x >= officeZone.x - officeZone.w / 2 && officeLabel.x <= officeZone.x + officeZone.w / 2);
  assert.ok(officeLabel.z >= officeZone.z - officeZone.d / 2 && officeLabel.z <= officeZone.z + officeZone.d / 2);
  assert.ok(layout.floor4.tables.every(({ id }) => !id.startsWith("F4-HOD")), "HOD office has no reservable table groups");
  assert.ok(layout.floor4.fitBounds[0] > 0 && layout.floor4.fitBounds[1] > 0);
});

test("adding the fourth-floor layout leaves the approved third-floor counts and IDs unchanged", () => {
  assert.equal(layout.floor3.tables.length, 24);
  assert.equal(layout.floor3.tables.reduce((sum, table) => sum + table.seats, 0), 154);
  assert.ok(layout.floor3.tables.some(({ id }) => id === "T14"));
  assert.ok(layout.floor3.tables.some(({ id }) => id === "T20"));
  assert.equal(layout.floor4.tables.some(({ id }) => layout.floor3.tables.some((existing) => existing.id === id)), false);
});

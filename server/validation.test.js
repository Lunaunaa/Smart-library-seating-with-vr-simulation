import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { bookingSchema, bookingWindowError, loginIdentifierSchema, loginRequestSchema, usnSchema } from "./validation.js";
import { floor4 } from "../src/scene3DData.js";

test("USN validation accepts the RVCE format and normalizes letter case", () => {
  assert.equal(usnSchema.parse("1rv26is001"), "1RV26IS001");
  assert.equal(usnSchema.parse("1RV23EC021"), "1RV23EC021");
  for (const value of ["1RV26IS01", "1RV26IS0001", "2RV26IS001", "1RV26I1001", "1RV26IS0001"]) {
    assert.equal(usnSchema.safeParse(value).success, false, value);
  }
});

test("login identifier accepts either an email address or a USN", () => {
  assert.equal(loginIdentifierSchema.parse("1rv26is001"), "1RV26IS001");
  assert.equal(loginIdentifierSchema.parse("Student@RVCE.edu.in"), "student@rvce.edu.in");
  assert.equal(loginIdentifierSchema.safeParse("student@example.com").success, false);
  assert.equal(loginIdentifierSchema.safeParse("not-a-usn-or-email").success, false);
});

test("login request keeps the Unity email payload and accepts the browser USN payload", () => {
  assert.deepEqual(loginRequestSchema.parse({ email: "Student@RVCE.edu.in", password: "pw" }), {
    email: "student@rvce.edu.in", password: "pw", loginId: "student@rvce.edu.in",
  });
  assert.deepEqual(loginRequestSchema.parse({ loginId: "1rv26is001", password: "pw" }), {
    loginId: "1RV26IS001", password: "pw",
  });
  assert.equal(loginRequestSchema.safeParse({ email: "bad", password: "pw" }).success, false);
  assert.equal(loginRequestSchema.safeParse({ email: "student@example.com", password: "pw" }).success, false);
});

test("booking request validation accepts a stable third-floor seat ID", () => {
  assert.equal(bookingSchema.safeParse({
    seatId: "T14-S4",
    startAt: "2027-01-01T10:00:00.000Z",
    endAt: "2027-01-01T12:00:00.000Z",
  }).success, true);
});

test("booking request validation accepts namespaced fourth-floor seat IDs", () => {
  assert.equal(bookingSchema.safeParse({ seatId: "F4-UPPER-1-S6", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, true);
  assert.equal(bookingSchema.safeParse({ seatId: "F4-PERIMETER-S31", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, true);
});

test("booking validation accepts generated admin seats on Floors 3 and 4, including seat 100", () => {
  for (const seatId of [
    "F3-ADM-123e4567-e89b-12d3-a456-426614174000-S1",
    "F4-ADM-123e4567-e89b-12d3-a456-426614174000-S100",
  ]) {
    assert.equal(bookingSchema.safeParse({ seatId, startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, true, seatId);
  }
  assert.equal(bookingSchema.safeParse({ seatId: "F5-ADM-123e4567-e89b-12d3-a456-426614174000-S1", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, false);
});

test("every reference-derived fourth-floor seat ID is accepted by booking validation", () => {
  const seatIds = floor4.tables.flatMap((table) => table.chairPositions.map((_, index) => `${table.id}-S${index + 1}`));
  assert.equal(seatIds.length, 95);
  for (const seatId of seatIds) {
    assert.equal(bookingSchema.safeParse({ seatId, startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, true, seatId);
  }
});

test("booking request validation rejects other floors and malformed seat IDs", () => {
  assert.equal(bookingSchema.safeParse({ seatId: "T4-S4", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, true);
  assert.equal(bookingSchema.safeParse({ seatId: "floor4-T1-S1", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, false);
  assert.equal(bookingSchema.safeParse({ seatId: "T6-S0", startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T11:00:00.000Z" }).success, false);
});

test("booking time limits reject past, reversed, long and far-future intervals", () => {
  const now = Date.parse("2026-11-01T00:00:00.000Z");
  const future = (hours) => new Date(now + hours * 60 * 60 * 1000);
  assert.equal(bookingWindowError(future(1), future(2), now), null);
  assert.match(bookingWindowError(future(-1), future(1), now), /future/);
  assert.match(bookingWindowError(future(2), future(1), now), /end time/);
  assert.match(bookingWindowError(future(1), future(6), now), /four hours/);
  assert.match(bookingWindowError(future(31 * 24), future(31 * 24 + 1), now), /30 days/);
});

test("Unity 30m, 1h and 2h selections use exact API-valid intervals", async () => {
  const runtime = await readFile(new URL("../UnityVirtualLibrary/Assets/Scripts/SeatSpaceRuntime.cs", import.meta.url), "utf8");
  const apiClient = await readFile(new URL("../UnityVirtualLibrary/Assets/Scripts/API/SeatSpaceApiClient.cs", import.meta.url), "utf8");
  const durationMatch = runtime.match(/BookingDurationsMinutes\s*=\s*\{([^}]+)\}/);
  assert.ok(durationMatch, "Unity booking duration list exists");
  const durations = [...durationMatch[1].matchAll(/\d+/g)].map((match) => Number(match[0]));
  assert.deepEqual(durations.slice(0, 3), [30, 60, 120]);
  assert.match(runtime, /end\s*=\s*start\.AddMinutes\(BookingDurationsMinutes\[/);
  assert.match(runtime, /nextDurationIndex\s*!=\s*bookingDurationIndex[\s\S]*?RefreshSeats\(\)/);
  assert.match(runtime, /api\.RefreshAvailability\(chosenStart, chosenEnd\)/);
  assert.match(apiClient, /start\.ToString\("o", CultureInfo\.InvariantCulture\)/);
  assert.match(apiClient, /end\.ToString\("o", CultureInfo\.InvariantCulture\)/);
  assert.match(apiClient, /availabilityRequestPending/);

  const start = new Date("2030-01-01T09:00:00.000Z");
  const now = new Date("2029-12-31T00:00:00.000Z").getTime();
  for (const minutes of durations.slice(0, 3)) {
    const end = new Date(start.getTime() + minutes * 60_000);
    assert.equal((end.getTime() - start.getTime()) / 60_000, minutes);
    const payload = { seatId: "T1-S1", startAt: start.toISOString(), endAt: end.toISOString() };
    assert.equal(bookingSchema.safeParse(payload).success, true, `${minutes}-minute API payload`);
    assert.equal(bookingWindowError(start, end, now), null, `${minutes}-minute interval policy`);
  }
});

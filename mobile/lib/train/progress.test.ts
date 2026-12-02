// Tests for progress charts and the "Add PR" form.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProgressPoint } from "../api/personal-records";
import {
  DAY_MS,
  rangePeriod,
  chartPoints,
  dayBest,
  emptyPrForm,
  pointsInRange,
  preparePersonalRecordAttempt,
  prInputFromForm,
  progressChange,
  rangeStart,
  trendEnds,
} from "./progress";

const point = (date: string, e1rm: number): ProgressPoint => ({
  date,
  estimatedOneRepMax: e1rm,
  topWeightKg: e1rm,
  sessionId: "s",
  recordId: null,
});

const byHand = (date: string, e1rm: number): ProgressPoint => ({
  ...point(date, e1rm),
  reps: 1,
  sessionId: null,
  recordId: "r",
});

test("ranges start the same day months back, clamped to the month's end", () => {
  assert.equal(rangeStart("3m", "2026-12-02"), "2026-09-02");
  assert.equal(rangeStart("1y", "2026-12-02"), "2025-12-02");
  assert.equal(rangeStart("3m", "2026-05-31"), "2026-02-28");
  assert.equal(rangeStart("3m", "2026-02-15"), "2025-11-15");
  assert.equal(rangeStart("all", "2026-12-02"), null);
});

test("points outside the range are left out", () => {
  const points = [point("2026-01-10", 90), point("2026-09-02", 95), point("2026-11-30", 100)];
  assert.deepEqual(
    pointsInRange(points, "3m", "2026-12-02").map((p) => p.date),
    ["2026-09-02", "2026-11-30"],
  );
  assert.equal(pointsInRange(points, "all", "2026-12-02").length, 3);
});

test("the chart keeps each day's best, in order, in the user's unit", () => {
  const data = chartPoints(
    [point("2026-11-30", 100), point("2026-11-28", 90), point("2026-11-30", 105)],
    "kg",
  );
  assert.deepEqual(data, [
    { day: Date.UTC(2026, 10, 28) / DAY_MS, date: "2026-11-28", e1rm: 90, byHand: null },
    { day: Date.UTC(2026, 10, 30) / DAY_MS, date: "2026-11-30", e1rm: 105, byHand: null },
  ]);
  assert.equal(chartPoints([point("2026-11-30", 100)], "lb")[0].e1rm, 220.5);
});

test("the horizontal distances between chart points reflect days elapsed", () => {
  const data = chartPoints(
    [point("2026-09-01", 100), point("2026-09-02", 105), point("2026-11-30", 110)],
    "kg",
  );
  assert.equal(data[1].day - data[0].day, 1);
  assert.equal(data[2].day - data[1].day, 89);
});

test("PRs entered by hand are kept off the line, so a 1-rep test isn't a dip", () => {
  const data = chartPoints(
    [point("2026-11-01", 100), byHand("2026-11-15", 95), point("2026-11-30", 110)],
    "kg",
  );
  assert.deepEqual(data[1], {
    day: Date.UTC(2026, 10, 15) / DAY_MS,
    date: "2026-11-15",
    e1rm: null,
    byHand: 95,
  });
  assert.equal(dayBest(data[1]), 95);
  assert.deepEqual(trendEnds(data), [100, 110]);
  assert.equal(progressChange(data), 10);
  // Under two logged days, the trend uses every day's best.
  assert.equal(progressChange(chartPoints([point("2026-11-01", 100), byHand("2026-11-30", 120)], "kg")), 20);
});

test("change needs two days", () => {
  assert.equal(progressChange([]), null);
  assert.equal(progressChange(chartPoints([point("2026-11-30", 100)], "kg")), null);
  assert.equal(
    progressChange(chartPoints([point("2026-11-01", 100), point("2026-11-30", 112.5)], "kg")),
    12.5,
  );
});

test("a PR by hand is checked like the server checks it", () => {
  const today = "2026-12-02";
  const ok = prInputFromForm(
    "ex-1",
    { weight: "102,5", reps: "3", date: "2026-11-30", notes: " gym test " },
    "kg",
    today,
  );
  assert.deepEqual(ok, {
    ok: true,
    value: { exerciseId: "ex-1", weightKg: 102.5, reps: 3, achievedOn: "2026-11-30", notes: "gym test" },
  });
  const lb = prInputFromForm("ex-1", { ...emptyPrForm(today), weight: "225" }, "lb", today);
  assert.equal(lb.ok && lb.value.weightKg, 102.06);
  assert.equal(lb.ok && lb.value.notes, null);

  const bad = (form: Partial<ReturnType<typeof emptyPrForm>>) =>
    prInputFromForm("ex-1", { ...emptyPrForm(today), weight: "100", ...form }, "kg", today).ok;
  assert.equal(bad({ weight: "0" }), false);
  assert.equal(bad({ weight: "1001" }), false);
  assert.equal(bad({ reps: "0" }), false);
  assert.equal(bad({ reps: "101" }), false);
  assert.equal(bad({ reps: "2.5" }), false);
  assert.equal(bad({ date: "2026-12-03" }), false);
  assert.equal(bad({ date: "1999-12-31" }), false);
  assert.equal(bad({ date: "2026-02-30" }), false);
  assert.equal(bad({ notes: "x".repeat(501) }), false);
  assert.equal(bad({}), true);
});

test("each range reads naturally in a sentence", () => {
  assert.equal(rangePeriod("3m"), "the last 3 months");
  assert.equal(rangePeriod("1y"), "the last year");
  assert.equal(rangePeriod("all"), "your whole history");
});

test("a PR retry preserves its client id and pre-save version for the same account and input", () => {
  const input = { exerciseId: "ex-1", weightKg: 100, reps: 3, achievedOn: "2026-11-30", notes: null };
  const first = preparePersonalRecordAttempt(null, "user-1", input, () => "first");
  first.writeVersion = 0;
  const retry = preparePersonalRecordAttempt(first, "user-1", { ...input }, () => "second");
  assert.equal(retry.clientId, "first");
  assert.equal(retry.writeVersion, 0);

  const changed = preparePersonalRecordAttempt(first, "user-1", { ...input, reps: 4 }, () => "second");
  assert.equal(changed.clientId, "second");
  assert.equal(changed.writeVersion, undefined);
  assert.equal(preparePersonalRecordAttempt(first, "user-2", input, () => "third").clientId, "third");
});

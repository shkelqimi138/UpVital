// Tests for body weight over time and the "Log weight" form (lib/train/body-weight.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WeightEntry } from "../api/weight";
import {
  RANGE_DAYS,
  changeWords,
  entryKg,
  prepareWeightAttempt,
  weightChange,
  weightChartPoints,
  weightDays,
  weightDaysInRange,
  weightInputFromForm,
  weightSummaryLine,
} from "./body-weight";
import { DAY_MS, rangeStart } from "./progress";
import { localSessionDate } from "./session-format";

const entry = (date: Date, value: number, unit = "kg", source = "manual"): WeightEntry => ({
  id: `${date.getTime()}`,
  value,
  unit,
  date: date.toISOString(),
  data_source: source,
});

test("old lb entries are read as kg", () => {
  assert.equal(Math.round(entryKg(entry(new Date(), 220.5, "lb")) * 10) / 10, 100);
});

test("one point per local day: the day's latest entry, oldest first", () => {
  const days = weightDays([
    entry(new Date(2026, 10, 30, 20), 81),
    entry(new Date(2026, 10, 30, 7), 80),
    entry(new Date(2026, 10, 28, 9), 82),
  ]);
  assert.deepEqual(days, [
    { date: "2026-11-28", kg: 82 },
    { date: "2026-11-30", kg: 81 },
  ]);
});

test("range trims to the exact start day", () => {
  const days = [
    { date: "2026-08-31", kg: 85 },
    { date: "2026-09-02", kg: 84 },
    { date: "2026-12-01", kg: 80 },
  ];
  assert.deepEqual(
    weightDaysInRange(days, "3m", "2026-12-02").map((d) => d.date),
    ["2026-09-02", "2026-12-01"],
  );
  assert.equal(weightDaysInRange(days, "all", "2026-12-02").length, 3);
});

test("each range asks the server for enough days to reach back to its first day", () => {
  // The server counts back from now: up to the end of today, plus a clock change's extra hour,
  // from midnight on the first day. 2 days over the calendar days between them covers that.
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2029, 0, 1); t += DAY_MS) {
    const today = new Date(t).toISOString().slice(0, 10);
    for (const range of ["3m", "1y"] as const) {
      const start = rangeStart(range, today);
      assert.ok(start);
      const days = (Date.parse(today) - Date.parse(start)) / DAY_MS;
      assert.ok(days + 2 <= RANGE_DAYS[range], `${range} on ${today} spans ${days} days`);
    }
  }
});

test("chart points sit on their calendar day, so gaps show", () => {
  const points = weightChartPoints(
    [
      { date: "2026-11-01", kg: 80 },
      { date: "2026-11-02", kg: 80.5 },
      { date: "2026-11-30", kg: 79 },
    ],
    "lb",
  );
  // 1 Nov 2026 is a clock-change day in many places; whole days either side.
  assert.deepEqual(
    points.map((p) => p.day - points[0].day),
    [0, 1, 29],
  );
  assert.ok(points.every((p) => Number.isInteger(p.day)));
  assert.deepEqual(
    points.map((p) => p.line),
    [176.4, 177.5, 174.2],
  );
});

test("change over the days shown, in the user's unit", () => {
  assert.equal(weightChange([{ date: "2026-12-01", kg: 80 }], "kg"), null);
  const days = [
    { date: "2026-11-01", kg: 82.4 },
    { date: "2026-12-01", kg: 80 },
  ];
  assert.equal(weightChange(days, "kg"), -2.4);
  assert.equal(weightChange(days, "lb"), -5.3);
  // Rounding each end first would give 179.5 − 176.1 = 3.4 lb; the real change is 3.3 lb.
  const sim = [
    { date: "2026-09-02", kg: 81.4 },
    { date: "2026-12-02", kg: 79.9 },
  ];
  assert.equal(weightChange(sim, "lb"), -3.3);
  assert.equal(weightChange(sim, "kg"), -1.5);
  assert.equal(changeWords(-2.4, "kg"), "down 2.4 kg");
  assert.equal(changeWords(1, "lb"), "up 1 lb");
  assert.equal(changeWords(0, "kg"), "unchanged");
});

test("the log form is checked like the server checks it", () => {
  const now = new Date(2026, 11, 2, 18, 30);
  const today = weightInputFromForm({ weight: "80,5", date: "2026-12-02" }, "kg", now);
  assert.deepEqual(today, { ok: true, value: { weightKg: 80.5, date: now.toISOString() } });

  const earlier = weightInputFromForm({ weight: "176.4", date: "2026-11-20" }, "lb", now);
  assert.ok(earlier.ok);
  if (earlier.ok) {
    assert.equal(earlier.value.weightKg, 80.01);
    assert.equal(earlier.value.date, new Date(2026, 10, 20, 12).toISOString());
  }

  assert.equal(weightInputFromForm({ weight: "", date: "2026-12-02" }, "kg", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "19", date: "2026-12-02" }, "kg", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "401", date: "2026-12-02" }, "kg", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "80", date: "2026-12-03" }, "kg", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "80", date: "2026-02-30" }, "kg", now).ok, false);
  const bad = weightInputFromForm({ weight: "10", date: "2026-12-02" }, "lb", now);
  assert.deepEqual(bad, { ok: false, error: "Weight must be 45–881 lb." });
  // The message's whole numbers are the real bounds: 44.5 lb (20.19 kg) is refused, 45 lb accepted.
  assert.equal(weightInputFromForm({ weight: "44.5", date: "2026-12-02" }, "lb", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "881.5", date: "2026-12-02" }, "lb", now).ok, false);
  assert.equal(weightInputFromForm({ weight: "45", date: "2026-12-02" }, "lb", now).ok, true);
});

test("the earliest day is sent as the server's earliest moment east of UTC+12", () => {
  const saved = process.env.TZ;
  process.env.TZ = "Pacific/Kiritimati"; // UTC+14: local noon on 1 Jan 2000 is 31 Dec 1999 in UTC
  try {
    const r = weightInputFromForm(
      { weight: "80", date: "2000-01-01" },
      "kg",
      new Date(Date.UTC(2026, 11, 2)),
    );
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.value.date, "2000-01-01T00:00:00.000Z");
      assert.equal(localSessionDate(new Date(r.value.date)), "2000-01-01");
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("a retried save of the same weight and day reuses its id and time", () => {
  const first = prepareWeightAttempt(null, { weightKg: 80.2, date: "2026-12-02T07:00:00.000Z" }, () => "a");
  assert.equal(first.clientId, "a");
  // Retried a minute later: today's entry would get a new time, but it's the same save.
  const retry = prepareWeightAttempt(first, { weightKg: 80.2, date: "2026-12-02T07:01:00.000Z" }, () => "b");
  assert.equal(retry, first);
  assert.equal(
    prepareWeightAttempt(first, { weightKg: 80.3, date: first.input.date }, () => "c").clientId,
    "c",
  );
  const otherDay = prepareWeightAttempt(
    first,
    { weightKg: 80.2, date: "2026-11-20T11:00:00.000Z" },
    () => "d",
  );
  assert.equal(otherDay.clientId, "d");
});

test("the Progress row's line", () => {
  assert.equal(weightSummaryLine(null, "kg"), "Track your weight over time");
  assert.equal(
    weightSummaryLine({ latestKg: null, change: null }, "kg"),
    "Log your weight to track it over time",
  );
  assert.equal(weightSummaryLine({ latestKg: 80, change: null }, "kg"), "Log it again to see a trend");
  assert.equal(weightSummaryLine({ latestKg: 80, change: -1.5 }, "kg"), "Down 1.5 kg over the last 3 months");
  assert.equal(weightSummaryLine({ latestKg: 80, change: 0 }, "lb"), "Unchanged over the last 3 months");
});

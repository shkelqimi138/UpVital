// Unit tests for the 12/24-hour time helpers (format-time.ts).
// Run with `npm test` (mobile) via tsx.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatClockTime, formatDateTime, formatHour, setUse24HourClock } from "./format-time";

const evening = new Date(2026, 11, 11, 20, 5);

describe("formatClockTime", () => {
  it("shows 24-hour time with two-digit hours", () => {
    assert.equal(formatClockTime(evening, true), "20:05");
    assert.equal(formatClockTime(new Date(2026, 0, 1, 0, 30), true), "00:30");
  });

  it("shows 12-hour time with a day period", () => {
    const text = formatClockTime(evening, false);
    assert.match(text, /^8[:.]05/);
    assert.ok(!text.startsWith("20"));
  });
});

describe("formatHour", () => {
  afterEach(() => setUse24HourClock(null));

  it("follows the app's clock setting", () => {
    setUse24HourClock(true);
    assert.equal(formatHour(7), "07:00");
    setUse24HourClock(false);
    assert.match(formatHour(19), /^7[:.]00/);
  });
});

describe("formatDateTime", () => {
  it("joins the date and the clock time", () => {
    const text = formatDateTime(new Date(2026, 0, 2, 0, 5), true);
    assert.match(text, /2026/);
    assert.ok(text.endsWith(", 00:05"));
  });
});

// Tests the calendar-age and date limits used by Apple Health profile choices.
import assert from "node:assert/strict";
import { it } from "node:test";
import { isHealthBirthdate, isUnderMinAge } from "./min-age";

it("uses calendar birthdays, including March 1 for a leap-day birth in non-leap years", () => {
  assert.equal(isUnderMinAge("2010-12-11", "2026-12-10"), true);
  assert.equal(isUnderMinAge("2010-12-11", "2026-12-11"), false);
  assert.equal(isUnderMinAge("2084-02-29", "2100-02-28"), true);
  assert.equal(isUnderMinAge("2084-02-29", "2100-03-01"), false);
});

it("uses UTC+14 and allows the exact 16th and 120th birthdays", () => {
  const before = new Date("2026-12-09T09:59:59Z");
  const after = new Date("2026-12-09T10:00:00Z");
  assert.equal(isHealthBirthdate("2010-12-10", before), false);
  assert.equal(isHealthBirthdate("2010-12-10", after), true);
  assert.equal(isHealthBirthdate("1906-12-10", after), true);
  assert.equal(isHealthBirthdate("1906-12-09", after), false);
});

it("rejects invalid dates, year zero, future dates and non-string values", () => {
  const now = new Date("2026-12-10T09:00:00Z");
  for (const value of ["0000-01-01", "1980-02-30", "2026-12-11", "1980-5-01", 1980, null]) {
    assert.equal(isHealthBirthdate(value, now), false);
  }
  assert.equal(isHealthBirthdate("1980-02-29", now), true);
});

// Checks device region defaults and the optional first-launch setup inputs.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultSetupWeightUnit,
  setupBirthdate,
  setupHeightInput,
  setupHeightUnit,
  setupTemperatureUnit,
  setupWeightInput,
} from "./setup-validation";

test("the device region suggests pounds and matching height units where expected", () => {
  for (const locale of ["en-US", "en_LR@calendar=gregorian", "my-Mymr-MM", "en-GB-u-ca-gregory-rg-uszzzz"]) {
    assert.equal(defaultSetupWeightUnit(locale), "lb");
  }
  for (const locale of ["en-GB", "sr-Latn-RS", "en", "", "en_US@rg=dezzzz"]) {
    assert.equal(defaultSetupWeightUnit(locale), "kg");
  }
  assert.equal(setupHeightUnit("lb"), "ftin");
  assert.equal(setupHeightUnit("kg"), "cm");
  assert.equal(setupTemperatureUnit("lb"), "F");
  assert.equal(setupTemperatureUnit("kg"), "C");
});

test("starting weight uses the existing log range and today's timestamp", () => {
  const now = new Date(2026, 11, 6, 14);
  assert.deepEqual(setupWeightInput("180,5", "lb", now), {
    ok: true,
    value: { weightKg: 81.87, date: now.toISOString() },
  });
  assert.equal(setupWeightInput("20", "kg", now).ok, true);
  assert.equal(setupWeightInput("400", "kg", now).ok, true);
  assert.equal(setupWeightInput("19.9", "kg", now).ok, false);
  assert.equal(setupWeightInput("400.1", "kg", now).ok, false);
  assert.equal(setupWeightInput("44.5", "lb", now).ok, false);
  assert.equal(setupWeightInput("", "kg", now).ok, false);
});

test("height is validated in centimeters after converting imperial input", () => {
  const metric = { cm: "175", feet: "", inches: "" };
  assert.deepEqual(setupHeightInput(metric, "cm"), { ok: true, value: 175 });
  assert.equal(setupHeightInput({ ...metric, cm: "300" }, "cm").ok, true);
  for (const cm of ["", "0", "175.5", "301", "1e2"]) {
    assert.equal(setupHeightInput({ ...metric, cm }, "cm").ok, false);
  }
  const imperial = { cm: "", feet: "5", inches: "9" };
  assert.deepEqual(setupHeightInput(imperial, "ftin"), { ok: true, value: 175 });
  assert.equal(setupHeightInput({ ...imperial, inches: "12" }, "ftin").ok, false);
  assert.equal(setupHeightInput({ ...imperial, feet: "-1" }, "ftin").ok, false);
  assert.equal(setupHeightInput({ ...imperial, feet: "10" }, "ftin").ok, false);
});

test("birth years for ages 16 through 100 become January 1 dates", () => {
  assert.deepEqual(setupBirthdate(" 1990 ", 2026), { ok: true, value: "1990-01-01" });
  assert.equal(setupBirthdate("2010", 2026).ok, true);
  assert.equal(setupBirthdate("1926", 2026).ok, true);
  for (const year of ["2011", "2013", "1925", "2027", "90", "1990-06-01"]) {
    assert.equal(setupBirthdate(year, 2026).ok, false);
  }
});

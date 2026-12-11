// Tests the agreement check for hiding a manual or Apple Health weigh-in.
import assert from "node:assert/strict";
import { it } from "node:test";
import { canHideWeight } from "./health-weight";

const kg = (value: number) => ({ value, unit: "kg" });

it("rejects a hide if any opposite-source reading agrees within a tenth of a kilo", () => {
  assert.equal(canHideWeight(kg(80), [kg(81), kg(80.1)]), false);
  assert.equal(canHideWeight(kg(80), [kg(81), kg(80.11)]), true);
  assert.equal(canHideWeight(kg(80), [{ value: 176.5, unit: "lb" }]), false);
});

it("protects the agreeing readings in both pairs even for a stale card showing the wrong pair", () => {
  assert.equal(canHideWeight(kg(80), [kg(80), kg(80.18)]), false);
  assert.equal(canHideWeight(kg(80.18), [kg(80.09), kg(80)]), false);
});

// Tests profile answers and same-day weight comparisons for the Apple Health review.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WeightEntry } from "../api/weight";
import { nextWeightConflict, profileAnswerKey, profileComparisons } from "./conflicts";

describe("Apple Health personal details", () => {
  const profile = { heightCm: 178, birthdate: "1990-01-01" };
  const health = { heightCm: 181, birthdate: "1990-05-20" };

  it("offers Health values for both empty fields without treating them as conflicts", () => {
    assert.deepEqual(profileComparisons({ heightCm: null, birthdate: null }, health, []), [
      { field: "heightCm", profileValue: null, healthValue: 181 },
      { field: "birthdate", profileValue: null, healthValue: "1990-05-20" },
    ]);
  });

  it("ignores absent, out-of-range and matching values, rounding cm for storage", () => {
    assert.deepEqual(profileComparisons(profile, { heightCm: 178.4, birthdate: "1990-01-01" }, []), []);
    assert.deepEqual(profileComparisons(profile, { heightCm: 301, birthdate: null }, []), []);
  });

  it("ignores under-16 Health birthdates for both prefill and review", () => {
    const today = "2026-12-10";
    const underage = { heightCm: null, birthdate: "2010-12-11" };
    const empty = { heightCm: null, birthdate: null };
    assert.deepEqual(profileComparisons(empty, underage, [], today), []);
    assert.deepEqual(profileComparisons(profile, underage, [], today), []);
    assert.deepEqual(profileComparisons(empty, { ...underage, birthdate: "2010-12-10" }, [], today), [
      { field: "birthdate", profileValue: null, healthValue: "2010-12-10" },
    ]);
  });

  it("ignores impossible, future and more than 120-year-old birthdates", () => {
    for (const birthdate of ["0000-01-01", "1980-02-30", "2026-12-11", "1906-12-09"]) {
      assert.deepEqual(profileComparisons(profile, { heightCm: null, birthdate }, [], "2026-12-10"), []);
    }
  });

  it("remembers each answered pair while asking about other fields and changed values", () => {
    const [height, birthdate] = profileComparisons(profile, health, []);
    const answers = [profileAnswerKey(height), "heightCm:178:179"];
    assert.deepEqual(profileComparisons(profile, health, answers), [birthdate]);
    assert.deepEqual(profileComparisons(profile, health, [...answers, profileAnswerKey(birthdate)]), []);
    assert.deepEqual(profileComparisons(profile, { ...health, heightCm: 179 }, answers), [birthdate]);
    assert.deepEqual(profileComparisons({ ...profile, heightCm: 177 }, health, answers), [
      { field: "heightCm", profileValue: 177, healthValue: 181 },
      birthdate,
    ]);
  });
});

function weight(id: string, data_source: string, value: number, date: Date, unit = "kg"): WeightEntry {
  return { id, data_source, value, unit, date: date.toISOString() };
}

describe("Apple Health weight conflicts", () => {
  const morning = new Date(2026, 11, 10, 0, 10);
  const evening = new Date(2026, 11, 10, 23, 50);
  const yesterday = new Date(2026, 11, 9, 23, 50);
  const manual = weight("a", "manual", 80, evening);
  const health = weight("b", "healthkit", 81, morning);

  it("compares local days and different sources, keeping unrelated entries independent", () => {
    assert.deepEqual(nextWeightConflict([manual, health]), { day: "2026-12-10", manual, health });
    assert.equal(nextWeightConflict([manual, { ...health, date: yesterday.toISOString() }]), null);
    assert.equal(nextWeightConflict([manual, { ...health, data_source: "manual" }]), null);
    assert.equal(nextWeightConflict([manual, { ...health, data_source: "demo" }]), null);
  });

  it("ignores differences up to 0.1 kg, including legacy readings in pounds", () => {
    assert.equal(nextWeightConflict([manual, { ...health, value: 80.1 }]), null);
    assert.equal(nextWeightConflict([manual, { ...health, value: 176.5, unit: "lb" }]), null);
    assert.ok(nextWeightConflict([manual, { ...health, value: 80.11 }]));
  });

  it("uses the latest conflicting readings and skips a pair once its loser is hidden", () => {
    const earlier = weight("c", "manual", 79, morning);
    const entries = [earlier, health, manual];
    assert.equal(nextWeightConflict(entries)?.manual.id, "a");
    assert.equal(nextWeightConflict(entries.filter((entry) => entry.id !== health.id)), null);
    assert.equal(nextWeightConflict([health, manual].filter((entry) => entry.id !== manual.id)), null);
  });

  it("matches agreeing same-day readings before comparing additional ones", () => {
    const earlier = weight("c", "manual", 81, morning);
    assert.equal(nextWeightConflict([health, earlier, manual]), null);
    const later = weight("d", "healthkit", 79, evening);
    assert.deepEqual(nextWeightConflict([health, earlier, manual, later]), {
      day: "2026-12-10",
      manual,
      health: later,
    });
  });

  it("matches both pairs when the newest manual reading agrees with either Health reading", () => {
    const entries = [
      weight("a", "manual", 80.09, evening),
      weight("c", "manual", 80, morning),
      weight("b", "healthkit", 80, morning),
      weight("d", "healthkit", 80.18, evening),
    ];
    assert.equal(nextWeightConflict(entries), null);
    assert.equal(nextWeightConflict([...entries].reverse()), null);
  });

  it("offers only rows that can both be hidden, even when an agreeing reading has been paired", () => {
    const duplicate = weight("c", "manual", 80.05, morning);
    const agreement = weight("d", "healthkit", 80, evening);
    assert.equal(nextWeightConflict([manual, duplicate, health, agreement]), null);
    const separate = weight("e", "manual", 79, morning);
    assert.deepEqual(nextWeightConflict([manual, duplicate, health, agreement, separate]), {
      day: "2026-12-10",
      manual: separate,
      health,
    });
  });
});

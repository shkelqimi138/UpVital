// Tests the Phase 6 rules for offering Apple Health workouts on Today (lib/health-match.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activityKey,
  buildFromHealth,
  healthSessionSeconds,
  MAX_SUGGESTIONS,
  overlapsLoggedSession,
  suggestTemplate,
  workoutKind,
  type CandidateWorkout,
  type ScheduledTemplate,
} from "./health-match";

const at = (iso: string) => new Date(iso);

function workout(over: Partial<CandidateWorkout> = {}): CandidateWorkout {
  return {
    id: "w1",
    workoutType: "traditionalStrengthTraining",
    startDate: at("2026-12-07T18:00:00Z"),
    endDate: at("2026-12-07T18:50:00Z"),
    durationSeconds: 3000,
    calories: 320,
    avgHeartRate: 118,
    weekday: 1,
    ...over,
  };
}

const chest: ScheduledTemplate = { id: "t-chest", name: "Chest + Triceps", kind: "strength", activity: null };
const kick: ScheduledTemplate = { id: "t-kick", name: "Kickboxing", kind: "timed", activity: "Kick Boxing" };

describe("workoutKind", () => {
  it("knows the strength and timed types, with or without the HealthKit prefix", () => {
    assert.equal(workoutKind("traditionalStrengthTraining"), "strength");
    assert.equal(workoutKind("HKWorkoutActivityTypeFunctionalStrengthTraining"), "strength");
    assert.equal(workoutKind("crossTraining"), "strength");
    assert.equal(workoutKind("kickboxing"), "timed");
    assert.equal(workoutKind("highIntensityIntervalTraining"), "timed");
    assert.equal(workoutKind("cardioDance"), "timed");
    assert.equal(workoutKind("hkworkoutactivitytypeYoga"), "timed");
    assert.equal(workoutKind("HKWORKOUTACTIVITYTYPETRADITIONALSTRENGTHTRAINING"), "strength");
  });

  it("never offers cardio or unknown types", () => {
    for (const t of ["running", "walking", "cycling", "swimming", "other", "", null, undefined, "37"]) {
      assert.equal(workoutKind(t), null, String(t));
    }
  });
});

describe("activityKey", () => {
  it("compares letters only and treats HIIT as the long name", () => {
    assert.equal(activityKey("Kick Boxing"), activityKey("kickboxing"));
    assert.equal(activityKey("HIIT"), activityKey("highIntensityIntervalTraining"));
    assert.equal(activityKey(null), "");
  });
});

describe("overlapsLoggedSession", () => {
  const start = at("2026-12-07T18:00:00Z");
  const end = at("2026-12-07T18:50:00Z");

  it("matches a session in the same time range, within 15 minutes either side", () => {
    assert.equal(
      overlapsLoggedSession(start, end, [{ startedAt: at("2026-12-07T18:10:00Z"), durationSeconds: 1800 }]),
      true,
    );
    assert.equal(
      overlapsLoggedSession(start, end, [{ startedAt: at("2026-12-07T19:05:00Z"), durationSeconds: 600 }]),
      true,
    );
    assert.equal(
      overlapsLoggedSession(start, end, [{ startedAt: at("2026-12-07T19:06:00Z"), durationSeconds: 600 }]),
      false,
    );
  });

  it("treats a length of 0 as a moment, not an hour", () => {
    const zero = [{ startedAt: at("2026-12-07T17:20:00Z"), durationSeconds: 0 }];
    assert.equal(overlapsLoggedSession(start, end, zero), false);
    const close = [{ startedAt: at("2026-12-07T17:50:00Z"), durationSeconds: 0 }];
    assert.equal(overlapsLoggedSession(start, end, close), true);
  });

  it("treats a session without a length as an hour", () => {
    const before = [{ startedAt: at("2026-12-07T16:50:00Z"), durationSeconds: null }];
    assert.equal(overlapsLoggedSession(start, end, before), true);
    const earlier = [{ startedAt: at("2026-12-07T16:44:00Z"), durationSeconds: null }];
    assert.equal(overlapsLoggedSession(start, end, earlier), false);
  });
});

describe("suggestTemplate", () => {
  it("strength picks the first strength template that day", () => {
    assert.equal(suggestTemplate("strength", "traditionalStrengthTraining", [kick, chest])?.id, "t-chest");
    assert.equal(suggestTemplate("strength", "traditionalStrengthTraining", [kick]), null);
  });

  it("timed needs a timed template with the same activity", () => {
    assert.equal(suggestTemplate("timed", "kickboxing", [chest, kick])?.id, "t-kick");
    assert.equal(suggestTemplate("timed", "boxing", [chest, kick]), null);
    assert.equal(suggestTemplate("timed", "kickboxing", [{ ...kick, activity: null }]), null);
  });
});

describe("buildFromHealth", () => {
  const byDay = new Map([[1, [chest, kick]]]);

  it("offers a strength workout with that weekday's template", () => {
    const [item] = buildFromHealth([workout()], [], byDay);
    assert.deepEqual(item, {
      workoutId: "w1",
      workoutType: "traditionalStrengthTraining",
      kind: "strength",
      startedAt: "2026-12-07T18:00:00.000Z",
      durationSeconds: 3000,
      calories: 320,
      avgHeartRate: 118,
      suggested: { templateId: "t-chest", name: "Chest + Triceps", kind: "strength" },
    });
  });

  it("offers no template on a day without a plan, skips cardio and covered workouts", () => {
    const items = buildFromHealth(
      [
        workout({
          id: "tue",
          weekday: 2,
          startDate: at("2026-12-08T18:00:00Z"),
          endDate: at("2026-12-08T18:40:00Z"),
        }),
        workout({ id: "run", workoutType: "running" }),
        workout({ id: "logged", startDate: at("2026-12-06T10:00:00Z"), endDate: at("2026-12-06T11:00:00Z") }),
      ],
      [{ startedAt: at("2026-12-06T10:05:00Z"), durationSeconds: 3000 }],
      byDay,
    );
    assert.deepEqual(
      items.map((i) => [i.workoutId, i.suggested]),
      [["tue", null]],
    );
  });

  it("skips a timed workout Health recorded without a length", () => {
    const noLength = workout({
      id: "kick",
      workoutType: "kickboxing",
      durationSeconds: null,
      endDate: at("2026-12-07T18:00:00Z"),
    });
    assert.deepEqual(buildFromHealth([noLength], [], byDay), []);
    const strengthNoLength = { ...noLength, id: "lift", workoutType: "traditionalStrengthTraining" };
    assert.equal(buildFromHealth([strengthNoLength], [], byDay).length, 1);
  });

  it("is newest first and stops at the limit", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      workout({
        id: `w${i}`,
        startDate: new Date(Date.UTC(2026, 11, 7, i)),
        endDate: new Date(Date.UTC(2026, 11, 7, i, 30)),
      }),
    );
    const items = buildFromHealth(many, [], byDay);
    assert.equal(items.length, MAX_SUGGESTIONS);
    assert.equal(items[0].workoutId, "w7");
  });
});

describe("healthSessionSeconds", () => {
  const s = at("2026-12-07T18:00:00Z");
  it("uses the recorded duration, else end − start, rounded and capped", () => {
    assert.equal(healthSessionSeconds(3000.4, s, at("2026-12-07T19:00:00Z"), 86400), 3000);
    assert.equal(healthSessionSeconds(null, s, at("2026-12-07T18:45:00Z"), 86400), 2700);
    assert.equal(healthSessionSeconds(0, s, at("2026-12-07T18:45:00Z"), 86400), 2700);
    assert.equal(healthSessionSeconds(200000, s, s, 86400), 86400);
    assert.equal(healthSessionSeconds(200000, s, s), 86400);
  });
  it("rounds before the one-second minimum", () => {
    assert.equal(healthSessionSeconds(0.8, s, s), 1);
    assert.equal(healthSessionSeconds(0.4, s, s), null);
  });
  it("is null without a usable length", () => {
    assert.equal(healthSessionSeconds(null, s, s, 86400), null);
    assert.equal(healthSessionSeconds(Number.NaN, s, s, 86400), null);
  });
});

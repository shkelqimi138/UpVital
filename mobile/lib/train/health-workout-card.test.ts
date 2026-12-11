// Tests Today card copy and action choices using fake responses from the Phase 6 API.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HealthWorkoutSuggestion } from "../api/today";
import {
  healthWorkoutCard,
  healthWorkoutPickerSections,
  healthWorkoutTemplates,
} from "./health-workout-card";
import { timedHealthWorkoutInput } from "./session-form";
import { formatTimeOfDay } from "./session-format";

const strength: HealthWorkoutSuggestion = {
  workoutId: "health-strength",
  workoutType: "HKWorkoutActivityTypeTraditionalStrengthTraining",
  kind: "strength",
  startedAt: new Date(2026, 11, 11, 18, 5).toISOString(),
  durationSeconds: 3120,
  calories: 180.3,
  avgHeartRate: 110,
  suggested: { templateId: "template-1", name: "Chest + Triceps", kind: "strength" },
};
const now = new Date(2026, 11, 11, 19);
const time = formatTimeOfDay(strength.startedAt);
const timed: HealthWorkoutSuggestion = {
  ...strength,
  workoutId: "health-timed",
  workoutType: "kickboxing",
  kind: "timed",
  durationSeconds: 2700,
  calories: null,
  avgHeartRate: null,
  suggested: null,
};

test("a suggested workout offers one-tap logging and another template", () => {
  assert.deepEqual(healthWorkoutCard(strength, now), {
    label: "Traditional Strength Training",
    details: `${time} · 52 min · 180 kcal`,
    prompt: null,
    primary: {
      kind: "template",
      label: "Log as Chest + Triceps",
      template: { id: "template-1", name: "Chest + Triceps" },
    },
    showOther: true,
    accessibilityLabel: `Traditional Strength Training from Apple Health at ${time}, 52 minutes, 180 calories.`,
  });
  assert.equal(
    healthWorkoutCard(
      { ...timed, suggested: { templateId: "template-2", name: "Fight Night", kind: "timed" } },
      now,
    ).primary.label,
    "Log as Fight Night",
  );
});

test("a strength workout without a suggestion asks for a template", () => {
  const card = healthWorkoutCard(
    { ...strength, workoutType: "hkworkoutactivitytypeCORETRAINING", suggested: null },
    now,
  );
  assert.equal(card.label, "Core Training");
  assert.equal(card.prompt, "Log this workout?");
  assert.deepEqual(card.primary, { kind: "picker", label: "Choose a template" });
  assert.equal(card.showOther, false);
});

test("a timed workout can be logged without a template and shows only available metrics", () => {
  const card = healthWorkoutCard(timed, now);
  assert.equal(card.details, `${time} · 45 min`);
  assert.deepEqual(card.primary, { kind: "timed", label: "Log Kickboxing · 45 min" });
  assert.equal(card.showOther, true);
  const noDuration = { ...timed, durationSeconds: null };
  assert.equal(healthWorkoutCard(noDuration, now).primary.label, "Log Kickboxing");
  assert.equal(healthWorkoutCard(noDuration, now).details, time);
  assert.deepEqual(timedHealthWorkoutInput(timed, card.label), {
    kind: "timed",
    name: "Kickboxing",
    activity: "Kickboxing",
    source: "one_tap",
    startedAt: timed.startedAt,
    durationSeconds: 2700,
    healthWorkoutId: "health-timed",
    exercises: [],
  });
  assert.equal(timedHealthWorkoutInput(noDuration, card.label).durationSeconds, null);
});

test("an earlier day is shown and zero calories are still displayed", () => {
  const card = healthWorkoutCard({ ...timed, calories: 0 }, new Date(2026, 11, 12, 12));
  assert.equal(card.details, `Yesterday, ${time} · 45 min · 0 kcal`);
});

test("the picker shows strength first for a strength workout and preserves order otherwise", () => {
  const mine = [
    { id: "timed-1", kind: "timed" },
    { id: "strength-1", kind: "strength" },
    { id: "strength-2", kind: "strength" },
    { id: "timed-2", kind: "timed" },
  ] as const;
  assert.deepEqual(healthWorkoutTemplates([...mine], "strength"), [mine[1], mine[2], mine[0], mine[3]]);
  assert.deepEqual(healthWorkoutTemplates([...mine], "timed"), mine);
});

test("the picker lists your templates, then the starters, and skips an empty list", () => {
  const mine = [
    { id: "mine-timed", kind: "timed" as const },
    { id: "mine-lift", kind: "strength" as const },
  ];
  const starters = [{ id: "push", kind: "strength" as const }];
  assert.deepEqual(healthWorkoutPickerSections(mine, starters, "strength"), [
    { title: "Your templates", data: [mine[1], mine[0]] },
    { title: "Starters", data: starters },
  ]);
  assert.deepEqual(healthWorkoutPickerSections([], starters, "strength"), [
    { title: "Starters", data: starters },
  ]);
  assert.deepEqual(healthWorkoutPickerSections([], [], "timed"), []);
});

// Unit tests for the Train tab helpers: weekdays, the template form and exercise search.
// Run with `npm test` (mobile) via tsx — no React Native / Expo imports here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Exercise } from "../api/exercises";
import type { Template } from "../api/templates";
import { filterExercises, groupByCategory, hasExerciseNamed, sortCategories } from "./exercise-search";
import {
  convertFormUnit,
  emptyTemplateForm,
  isFormDirty,
  formFromTemplate,
  moveRow,
  parseDecimal,
  rowForExercise,
  templateInputFromForm,
  templateSummary,
} from "./template-form";
import { formatWeekdays, toggleWeekday } from "./weekdays";

const ex = (over: Partial<Exercise>): Exercise => ({
  id: "e1",
  name: "Bench Press",
  category: "Chest",
  muscle: "Chest",
  equipment: "Barbell",
  instructions: null,
  custom: false,
  ...over,
});

const template: Template = {
  id: "t1",
  name: "Monday Session",
  kind: "strength",
  activity: null,
  description: null,
  defaultDurationMinutes: null,
  weekdays: [1],
  starter: false,
  exercises: [
    { exerciseId: "e1", name: "Bench Press", category: "Chest", sets: 3, reps: 12, weightKg: 61.23 },
    { exerciseId: "e2", name: "Push-Up", category: "Chest", sets: 3, reps: 15, weightKg: null },
  ],
};

describe("weekdays", () => {
  it("toggles a day and keeps the list sorted", () => {
    assert.deepEqual(toggleWeekday([5], 1), [1, 5]);
    assert.deepEqual(toggleWeekday([1, 5], 1), [5]);
  });
  it("formats common patterns", () => {
    assert.equal(formatWeekdays([]), "");
    assert.equal(formatWeekdays([4, 1]), "Mon · Thu");
    assert.equal(formatWeekdays([1, 2, 3, 4, 5]), "Weekdays");
    assert.equal(formatWeekdays([6, 7]), "Weekends");
    assert.equal(formatWeekdays([1, 2, 3, 4, 5, 6, 7]), "Every day");
  });
});

describe("template form", () => {
  it("round-trips a template without nudging an untouched lb weight", () => {
    const form = formFromTemplate(template, "lb");
    assert.equal(form.exercises[0].weight, "135"); // 61.23 kg shown as 135 lb
    const out = templateInputFromForm(form, "lb");
    assert.ok(out.ok);
    assert.equal(out.value.exercises[0].weightKg, 61.23); // sent back exactly as stored
    assert.equal(out.value.exercises[1].weightKg, null);
    assert.deepEqual(out.value.weekdays, [1]);
  });
  it("sends the description back unchanged, so saving doesn't clear it", () => {
    const copied = { ...template, description: "Bench, chest work, triceps" };
    const out = templateInputFromForm(formFromTemplate(copied, "kg"), "kg");
    assert.ok(out.ok);
    assert.equal(out.value.description, "Bench, chest work, triceps");
    const timed = { ...copied, kind: "timed" as const, exercises: [], defaultDurationMinutes: 60 };
    const outTimed = templateInputFromForm(formFromTemplate(timed, "kg"), "kg");
    assert.ok(outTimed.ok);
    assert.equal(outTimed.value.description, "Bench, chest work, triceps");
    assert.equal(
      templateInputFromForm({ ...emptyTemplateForm(), name: "Run", kind: "timed" }, "kg").ok,
      true,
    );
  });
  it("converts a changed weight from the user's unit and accepts a decimal comma", () => {
    const form = formFromTemplate(template, "kg");
    form.exercises[0].weight = "62,5";
    const out = templateInputFromForm(form, "kg");
    assert.ok(out.ok);
    assert.equal(out.value.exercises[0].weightKg, 62.5);
    const lb = formFromTemplate(template, "lb");
    lb.exercises[0].weight = "140";
    const outLb = templateInputFromForm(lb, "lb");
    assert.ok(outLb.ok);
    assert.equal(outLb.value.exercises[0].weightKg, 63.5);
  });
  it("rejects bad input with a readable message", () => {
    const form = emptyTemplateForm();
    assert.equal(templateInputFromForm(form, "kg").ok, false); // no name
    form.name = "Legs";
    const r = templateInputFromForm(form, "kg");
    assert.ok(!r.ok && r.error.includes("exercise")); // no exercises
    form.exercises = [rowForExercise({ id: "e1", name: "Squat", category: "Legs" })];
    form.exercises[0].sets = "0";
    assert.equal(templateInputFromForm(form, "kg").ok, false);
    form.exercises[0].sets = "3";
    form.exercises[0].reps = "8.5";
    assert.equal(templateInputFromForm(form, "kg").ok, false);
    form.exercises[0].reps = "8";
    form.exercises[0].weight = "abc";
    assert.equal(templateInputFromForm(form, "kg").ok, false);
    form.exercises[0].weight = "1001";
    assert.equal(templateInputFromForm(form, "kg").ok, false);
    form.exercises[0].weight = "100";
    assert.equal(templateInputFromForm(form, "kg").ok, true);
  });
  it("builds a timed template without exercises", () => {
    const form = { ...emptyTemplateForm(), name: "Kickboxing", kind: "timed" as const, minutes: "60" };
    form.exercises = [rowForExercise({ id: "e1", name: "Squat", category: "Legs" })];
    const out = templateInputFromForm(form, "kg");
    assert.ok(out.ok);
    assert.equal(out.value.defaultDurationMinutes, 60);
    assert.deepEqual(out.value.exercises, []);
    assert.equal(templateInputFromForm({ ...form, minutes: "0" }, "kg").ok, false);
    assert.equal(templateInputFromForm({ ...form, minutes: "" }, "kg").ok, true);
  });
  it("moves rows and ignores moves past the ends", () => {
    assert.deepEqual(moveRow(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
    assert.deepEqual(moveRow(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
    assert.deepEqual(moveRow(["a", "b", "c"], 2, 1), ["a", "b", "c"]);
  });
  it("summarizes templates", () => {
    assert.equal(templateSummary(template), "2 exercises");
    assert.equal(templateSummary({ ...template, exercises: [template.exercises[0]] }), "1 exercise");
    assert.equal(templateSummary({ ...template, kind: "timed", defaultDurationMinutes: 60 }), "60 min");
    assert.equal(templateSummary({ ...template, kind: "timed", defaultDurationMinutes: null }), "Timed");
  });
  it("converts weights in place when the unit changes, keeping untouched ones exact", () => {
    const kgForm = formFromTemplate(template, "kg");
    kgForm.exercises[1].weight = "20"; // typed (push-up with a weight vest)
    const lbForm = convertFormUnit(kgForm, "kg", "lb");
    assert.equal(lbForm.exercises[0].weight, "135"); // untouched: from the stored 61.23 kg
    assert.equal(lbForm.exercises[0].weight, lbForm.exercises[0].storedShown);
    assert.equal(lbForm.exercises[1].weight, "44.1"); // typed 20 kg → 44.1 lb
    const out = templateInputFromForm(lbForm, "lb");
    assert.ok(out.ok);
    assert.equal(out.value.exercises[0].weightKg, 61.23); // still sent back exactly
    assert.equal(convertFormUnit(kgForm, "kg", "kg"), kgForm);
  });
  it("detects unsaved changes", () => {
    const loaded = formFromTemplate(template, "kg");
    assert.equal(isFormDirty(loaded, loaded), false);
    assert.equal(isFormDirty({ ...loaded, name: "Tuesday" }, loaded), true);
    assert.equal(isFormDirty({ ...loaded, weekdays: [1] }, loaded), false); // same days
    assert.equal(isFormDirty({ ...loaded, weekdays: [1, 3] }, loaded), true);
    const edited = {
      ...loaded,
      exercises: loaded.exercises.map((r, i) => (i === 0 ? { ...r, reps: "10" } : r)),
    };
    assert.equal(isFormDirty(edited, loaded), true);
    assert.equal(isFormDirty(emptyTemplateForm(), emptyTemplateForm()), false);
  });
  it("parses decimals strictly", () => {
    assert.equal(parseDecimal("62,5"), 62.5);
    assert.ok(Number.isNaN(parseDecimal("6e2")));
    assert.ok(Number.isNaN(parseDecimal("-5")));
  });
});

describe("exercise search", () => {
  const list = [
    ex({ id: "1", name: "Bench Press" }),
    ex({ id: "2", name: "Lat Pulldown", category: "Back", muscle: "Back", equipment: "Cable" }),
    ex({ id: "3", name: "Snatch", category: "Olympic", muscle: "Full Body" }),
    ex({ id: "4", name: "Cable Fly", category: "Chest", equipment: "Cable" }),
  ];
  it("matches every word across name, category, muscle and equipment", () => {
    assert.deepEqual(
      filterExercises(list, "cable chest", null).map((e) => e.id),
      ["4"],
    );
    assert.deepEqual(
      filterExercises(list, "  ", "Back").map((e) => e.id),
      ["2"],
    );
    assert.deepEqual(
      filterExercises(list, "BENCH", null).map((e) => e.id),
      ["1"],
    );
  });
  it("groups main muscle groups first, names A–Z", () => {
    const groups = groupByCategory(list);
    assert.deepEqual(
      groups.map((g) => g.category),
      ["Chest", "Back", "Olympic"],
    );
    assert.deepEqual(
      groups[0].exercises.map((e) => e.name),
      ["Bench Press", "Cable Fly"],
    );
    assert.deepEqual(sortCategories(["Strongman", "Arms", "Chest", "MetCon"]), [
      "Chest",
      "Arms",
      "MetCon",
      "Strongman",
    ]);
  });
  it("detects an existing name", () => {
    assert.equal(hasExerciseNamed(list, " bench press "), true);
    assert.equal(hasExerciseNamed(list, "Squat"), false);
  });
});

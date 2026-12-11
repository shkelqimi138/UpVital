// Unit tests for logging workouts: the session form, the live-workout draft and how sessions read
// on screen. Run with `npm test` (mobile) via tsx — no React Native / Expo imports here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Session, SessionDraft, SessionSummary } from "../api/training-sessions";
import { elapsedSeconds, newClientId, newLiveDraft, parseLiveDraft, restSecondsLeft } from "./live-draft";
import {
  addSet,
  completedSetCount,
  convertSessionFormUnit,
  exerciseRowFor,
  formFromDraft,
  formFromSession,
  isSessionFormDirty,
  nextUpAfter,
  oneTapInput,
  removeSet,
  repeatFormFromSession,
  sessionInputFromForm,
} from "./session-form";
import {
  formatClock,
  formatDuration,
  formatSessionDay,
  formatVolume,
  sessionSummaryLine,
} from "./session-format";

const draft: SessionDraft = {
  templateId: "t1",
  kind: "strength",
  name: "Monday Session",
  activity: null,
  durationSeconds: null,
  exercises: [
    {
      exerciseId: "e1",
      name: "Bench Press",
      category: "Chest",
      notes: null,
      sets: [
        { reps: 12, weightKg: 61.23, completed: true },
        { reps: 12, weightKg: 61.23, completed: true },
      ],
    },
    {
      exerciseId: "e2",
      name: "Push-Up",
      category: "Chest",
      notes: null,
      sets: [{ reps: 15, weightKg: null, completed: true }],
    },
  ],
};

const session: Session = {
  id: "s1",
  kind: "strength",
  name: "Monday Session",
  activity: null,
  templateId: "t1",
  startedAt: "2026-12-01T17:00:00.000Z",
  durationSeconds: 3690,
  notes: "Felt strong",
  source: "live",
  healthWorkoutId: null,
  health: null,
  exercises: [
    {
      exerciseId: "e1",
      name: "Bench Press",
      category: "Chest",
      notes: "Pause reps",
      sets: [
        { reps: 12, weightKg: 61.23, completed: true },
        { reps: 10, weightKg: 61.23, completed: false },
      ],
    },
  ],
};

describe("session form", () => {
  it("takes an independent one-tap snapshot of the resolved plan and exact weights", () => {
    const plan = structuredClone(draft);
    const input = oneTapInput(plan);
    plan.exercises[0].sets[0].weightKg = 90;
    plan.exercises.pop();
    assert.equal(input.source, "one_tap");
    assert.equal(input.exercises.length, 2);
    assert.deepEqual(input.exercises[0].sets[0], { reps: 12, weightKg: 61.23, completed: true });
  });
  it("starts a live workout with nothing ticked and finishes with the clock's length", () => {
    const form = formFromDraft(draft, "lb", false);
    assert.equal(completedSetCount(form), 0);
    assert.equal(form.exercises[0].sets[0].weight, "135");
    const none = sessionInputFromForm(form, "lb", { durationSeconds: 1800 });
    assert.ok(!none.ok && none.error.includes("Tick"));

    form.exercises[0].sets[0].completed = true;
    const out = sessionInputFromForm(form, "lb", { durationSeconds: 1800.4 });
    assert.ok(out.ok);
    assert.equal(out.value.durationSeconds, 1800);
    // Push-ups had no ticked set → skipped, left out. The unticked bench set stays (not done).
    assert.equal(out.value.exercises.length, 1);
    assert.deepEqual(out.value.exercises[0].sets, [
      { reps: 12, weightKg: 61.23, completed: true }, // untouched lb weight sent back exactly
      { reps: 12, weightKg: 61.23, completed: false },
    ]);
  });

  it("keeps a saved session's length, notes and exercise notes when nothing changed", () => {
    const form = formFromSession(session, "kg");
    assert.equal(form.minutes, "62");
    const out = sessionInputFromForm(form, "kg");
    assert.ok(out.ok);
    assert.equal(out.value.durationSeconds, 3690); // not rounded to 62:00
    assert.equal(out.value.notes, "Felt strong");
    assert.equal(out.value.exercises[0].notes, "Pause reps");
    assert.equal(out.value.exercises[0].sets[1].completed, false);
    assert.equal(isSessionFormDirty(formFromSession(session, "kg"), form), false);

    const edited = { ...form, minutes: "70" };
    assert.equal(isSessionFormDirty(edited, form), true);
    const outEdited = sessionInputFromForm(edited, "kg");
    assert.ok(outEdited.ok);
    assert.equal(outEdited.value.durationSeconds, 4200);
  });

  it("logs a timed workout only with a length", () => {
    const timed: SessionDraft = {
      ...draft,
      kind: "timed",
      name: "Kickboxing",
      exercises: [],
      durationSeconds: null,
    };
    const form = formFromDraft(timed, "kg", true);
    assert.equal(form.minutes, "");
    const missing = sessionInputFromForm(form, "kg");
    assert.ok(!missing.ok && missing.error.includes("minutes"));
    assert.equal(sessionInputFromForm({ ...form, minutes: "0" }, "kg").ok, false);
    const out = sessionInputFromForm({ ...form, minutes: "60" }, "kg");
    assert.ok(out.ok);
    assert.equal(out.value.durationSeconds, 3600);
    assert.deepEqual(out.value.exercises, []);
    const live = sessionInputFromForm(form, "kg", { durationSeconds: 0 });
    assert.ok(live.ok);
    assert.equal(live.value.durationSeconds, 1); // the server needs at least 1 s
  });

  it("validates reps and weight with readable messages", () => {
    const form = formFromDraft(draft, "kg", true);
    form.exercises[0].sets[1].reps = "8.5";
    const r = sessionInputFromForm(form, "kg");
    assert.ok(!r.ok && r.error.startsWith("Bench Press, set 2"));
    form.exercises[0].sets[1].reps = "8";
    form.exercises[0].sets[1].weight = "1001";
    assert.equal(sessionInputFromForm(form, "kg").ok, false);
    form.exercises[0].sets[1].weight = "62,5";
    const ok = sessionInputFromForm(form, "kg");
    assert.ok(ok.ok);
    assert.equal(ok.value.exercises[0].sets[1].weightKg, 62.5);
    assert.equal(sessionInputFromForm({ ...form, name: " " }, "kg").ok, false);
  });

  it("adds and removes sets, keeping at least one", () => {
    const row = formFromDraft(draft, "kg", true).exercises[1];
    const more = addSet(row);
    assert.equal(more.sets.length, 2);
    assert.equal(more.sets[1].reps, "15");
    assert.equal(more.sets[1].completed, false);
    assert.notEqual(more.sets[1].key, more.sets[0].key);
    assert.equal(removeSet(row, row.sets[0].key), row); // the only set stays
    assert.equal(removeSet(more, more.sets[0].key).sets.length, 1);
    const added = exerciseRowFor({ id: "e9", name: "Squat", category: "Legs" });
    assert.equal(added.sets.length, 3);
    assert.equal(
      added.sets.every((s) => !s.completed),
      true,
    );
  });

  it("names what's next for the rest alert", () => {
    const form = formFromDraft(draft, "kg", false);
    const [bench, pushUp] = form.exercises;
    assert.equal(nextUpAfter(form, bench.sets[0].key), "Bench Press"); // set 2 still to do
    bench.sets[1].completed = true;
    assert.equal(nextUpAfter(form, bench.sets[0].key), "Push-Up");
    pushUp.sets[0].completed = true;
    bench.sets[0].completed = true;
    assert.equal(nextUpAfter(form, pushUp.sets[0].key), null);
    assert.equal(nextUpAfter(form, "nope"), null);
  });

  it("repeats a session with nothing ticked and no notes", () => {
    const form = repeatFormFromSession(session, "kg");
    assert.equal(form.notes, "");
    assert.equal(completedSetCount(form), 0);
    assert.equal(form.exercises[0].sets[1].reps, "10");
  });

  it("converts weights when the unit changes, keeping untouched ones exact", () => {
    const kg = formFromDraft(draft, "kg", false);
    kg.exercises[1].sets[0].weight = "20";
    const lb = convertSessionFormUnit(kg, "kg", "lb");
    assert.equal(lb.exercises[0].sets[0].weight, "135");
    assert.equal(lb.exercises[1].sets[0].weight, "44.1");
    lb.exercises[0].sets[0].completed = true;
    const out = sessionInputFromForm(lb, "lb", { durationSeconds: 60 });
    assert.ok(out.ok);
    assert.equal(out.value.exercises[0].sets[0].weightKg, 61.23);
  });
});

describe("live draft", () => {
  it("makes UUIDs the server accepts", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (let i = 0; i < 50; i++) assert.match(newClientId(), uuid);
    assert.match(
      newClientId(() => 0.9999),
      uuid,
    );
    assert.notEqual(newClientId(), newClientId());
  });

  it("round-trips through storage and rejects anything unreadable", () => {
    const d = newLiveDraft(formFromDraft(draft, "kg", false), "kg", new Date("2026-12-02T10:00:00Z"));
    const back = parseLiveDraft(JSON.stringify(d));
    assert.deepEqual(back, d);
    assert.equal(parseLiveDraft(null), null);
    assert.equal(parseLiveDraft("{not json"), null);
    assert.equal(parseLiveDraft(JSON.stringify({ ...d, version: 2 })), null);
    assert.equal(parseLiveDraft(JSON.stringify({ ...d, unit: "st" })), null);
    assert.equal(parseLiveDraft(JSON.stringify({ ...d, form: { ...d.form, exercises: [{}] } })), null);
  });

  it("times the workout and the rest from stored timestamps", () => {
    const start = { startedAt: "2026-12-02T10:00:00.000Z" };
    const t0 = Date.parse(start.startedAt);
    assert.equal(elapsedSeconds(start, t0 + 95_900), 95);
    assert.equal(elapsedSeconds(start, t0 - 5000), 0); // phone clock moved back
    assert.equal(elapsedSeconds(start, t0 + 2 * 86_400_000), 86_400);
    assert.equal(restSecondsLeft({ restEndsAt: null }, t0), 0);
    assert.equal(restSecondsLeft({ restEndsAt: t0 + 89_100 }, t0), 90);
    assert.equal(restSecondsLeft({ restEndsAt: t0 - 1 }, t0), 0);
  });
});

describe("session format", () => {
  it("formats lengths and the clock", () => {
    assert.equal(formatDuration(20), "1 min");
    assert.equal(formatDuration(45 * 60), "45 min");
    assert.equal(formatDuration(3600), "1 h");
    assert.equal(formatDuration(3690), "1 h 2 min");
    assert.equal(formatClock(45), "0:45");
    assert.equal(formatClock(723), "12:03");
    assert.equal(formatClock(3723), "1:02:03");
  });

  it("summarizes a session for History", () => {
    const s: SessionSummary = {
      id: "s1",
      kind: "strength",
      name: "Monday Session",
      activity: null,
      templateId: "t1",
      startedAt: "2026-12-01T17:00:00.000Z",
      durationSeconds: 2700,
      source: "live",
      exerciseCount: 5,
      setCount: 15,
      volumeKg: 2400,
    };
    assert.equal(sessionSummaryLine(s, "kg"), "45 min · 5 exercises · 2,400 kg");
    assert.equal(
      sessionSummaryLine({ ...s, durationSeconds: null, exerciseCount: 1, volumeKg: 0 }, "kg"),
      "1 exercise",
    );
    assert.equal(formatVolume(2400, "lb"), "5,291 lb");
    assert.equal(
      sessionSummaryLine({ ...s, kind: "timed", activity: "Kickboxing", durationSeconds: 3600 }, "kg"),
      "Kickboxing · 1 h",
    );
  });

  it("names the day in the phone's time zone", () => {
    const now = new Date(2026, 11, 2, 18, 0); // Wed 2 Dec 2026, local
    assert.equal(formatSessionDay(new Date(2026, 11, 2, 7, 30).toISOString(), now), "Today");
    assert.equal(formatSessionDay(new Date(2026, 11, 1, 23, 59).toISOString(), now), "Yesterday");
    assert.equal(formatSessionDay(new Date(2026, 10, 24, 12).toISOString(), now), "Tue 24 Nov");
    assert.equal(formatSessionDay(new Date(2025, 11, 2, 12).toISOString(), now), "2 Dec 2025");
  });
});

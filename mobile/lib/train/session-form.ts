// Form state for a workout being logged or edited — a live session, a manual log or one from your
// history — and its conversion to the API. Same weight rules as the template form: typed in the
// user's unit (kg or lb), stored as kg, and a weight the user didn't touch is sent back exactly as
// stored. Limits mirror the server's (backend/src/lib/training.ts). Pure, so it's unit-tested.
import type { SessionKind } from "../api/templates";
import type { HealthWorkoutSuggestion } from "../api/today";
import type { Session, SessionDraft, SessionInput, SetEntry } from "../api/training-sessions";
import { fromDisplayWeight, toDisplayWeight, type WeightUnit } from "../units";
import { newRowKey, parseDecimal } from "./template-form";

export const SESSION_LIMITS = {
  name: 60,
  notes: 1000,
  exercises: 30,
  sets: 20,
  maxReps: 1000,
  maxWeightKg: 1000,
  maxMinutes: 1440,
  maxSeconds: 86_400,
} as const;

export type SetRow = {
  key: string;
  reps: string;
  /** Weight as typed, in the user's unit; "" = bodyweight. */
  weight: string;
  /** The stored kg and how it was first shown, so an untouched weight is saved unchanged. */
  storedKg: number | null;
  storedShown: string;
  completed: boolean;
};

export type SessionExerciseRow = {
  key: string;
  exerciseId: string;
  name: string;
  category: string;
  /** Not edited here; sent back unchanged. */
  notes: string | null;
  sets: SetRow[];
};

export type SessionForm = {
  kind: SessionKind;
  name: string;
  activity: string | null;
  templateId: string | null;
  /** A timed session's length in whole minutes (manual log / edit; a live session is timed by the clock). */
  minutes: string;
  /** The stored length, so an untouched "minutes" doesn't round 61:30 to 62:00. */
  storedSeconds: number | null;
  notes: string;
  exercises: SessionExerciseRow[];
};

function weightShown(kg: number | null, unit: WeightUnit): string {
  return kg === null ? "" : String(toDisplayWeight(kg, unit));
}

export function setRow(set: SetEntry, unit: WeightUnit): SetRow {
  const shown = weightShown(set.weightKg, unit);
  return {
    key: newRowKey(),
    reps: String(set.reps),
    weight: shown,
    storedKg: set.weightKg,
    storedShown: shown,
    completed: set.completed,
  };
}

function minutesOf(seconds: number | null): string {
  return seconds === null ? "" : String(Math.max(1, Math.round(seconds / 60)));
}

type ExerciseSource = {
  exerciseId: string;
  name: string;
  category: string;
  notes: string | null;
  sets: SetEntry[];
};

function rowsFrom(exercises: ExerciseSource[], unit: WeightUnit, completed?: boolean): SessionExerciseRow[] {
  return exercises.map((e) => ({
    key: newRowKey(),
    exerciseId: e.exerciseId,
    name: e.name,
    category: e.category,
    notes: e.notes,
    sets: e.sets.map((s) => setRow(completed === undefined ? s : { ...s, completed }, unit)),
  }));
}

/**
 * A template turned into a workout (the server's prefill: the plan's sets and reps with your last
 * weights). `completed` is false for a live session — you tick sets off as you do them — and true
 * for a manual log of a workout already done.
 */
export function formFromDraft(draft: SessionDraft, unit: WeightUnit, completed: boolean): SessionForm {
  return {
    kind: draft.kind,
    name: draft.name,
    activity: draft.activity,
    templateId: draft.templateId,
    minutes: minutesOf(draft.durationSeconds),
    storedSeconds: draft.durationSeconds,
    notes: "",
    exercises: rowsFrom(draft.exercises, unit, completed),
  };
}

/** Freeze the last synced plan and its exact kg values when the user taps Log. */
export function oneTapInput(draft: SessionDraft): SessionInput {
  return {
    kind: draft.kind,
    name: draft.name,
    activity: draft.activity,
    templateId: draft.templateId,
    durationSeconds: draft.durationSeconds,
    source: "one_tap",
    exercises: draft.exercises.map(({ exerciseId, notes, sets }) => ({
      exerciseId,
      notes,
      sets: sets.map((set) => ({ ...set, completed: true })),
    })),
  };
}

/** Builds the one-tap session for a timed Health workout without a template. */
export function timedHealthWorkoutInput(workout: HealthWorkoutSuggestion, label: string): SessionInput {
  return {
    kind: "timed",
    name: label,
    activity: label,
    source: "one_tap",
    startedAt: workout.startedAt,
    durationSeconds: workout.durationSeconds,
    healthWorkoutId: workout.workoutId,
    exercises: [],
  };
}

/** A saved session, to view and edit it. */
export function formFromSession(session: Session, unit: WeightUnit): SessionForm {
  return {
    kind: session.kind,
    name: session.name,
    activity: session.activity,
    templateId: session.templateId,
    minutes: minutesOf(session.durationSeconds),
    storedSeconds: session.durationSeconds,
    notes: session.notes ?? "",
    exercises: rowsFrom(session.exercises, unit),
  };
}

/** A saved session done again: same exercises, sets and weights, nothing ticked yet, no notes. */
export function repeatFormFromSession(session: Session, unit: WeightUnit): SessionForm {
  return {
    ...formFromSession(session, unit),
    notes: "",
    exercises: rowsFrom(session.exercises, unit, false),
  };
}

/** An exercise added during a workout: 3 sets of 10, no weight yet. */
export function exerciseRowFor(
  exercise: { id: string; name: string; category: string },
  completed = false,
): SessionExerciseRow {
  return {
    key: newRowKey(),
    exerciseId: exercise.id,
    name: exercise.name,
    category: exercise.category,
    notes: null,
    sets: [0, 1, 2].map(() => ({
      key: newRowKey(),
      reps: "10",
      weight: "",
      storedKg: null,
      storedShown: "",
      completed,
    })),
  };
}

/** One more set, copying the last one's reps and weight (not ticked). No-op at the limit. */
export function addSet(row: SessionExerciseRow): SessionExerciseRow {
  if (row.sets.length >= SESSION_LIMITS.sets) return row;
  const last = row.sets[row.sets.length - 1];
  const next: SetRow = last
    ? { ...last, key: newRowKey(), completed: false }
    : { key: newRowKey(), reps: "10", weight: "", storedKg: null, storedShown: "", completed: false };
  return { ...row, sets: [...row.sets, next] };
}

/** Removes a set; an exercise keeps at least one (remove the exercise instead). */
export function removeSet(row: SessionExerciseRow, setKey: string): SessionExerciseRow {
  if (row.sets.length <= 1) return row;
  return { ...row, sets: row.sets.filter((s) => s.key !== setKey) };
}

/** What comes after ticking `setKey`, for the rest alert: the same exercise if it has another
 *  unticked set, otherwise the next exercise that does. Null when everything is ticked. */
export function nextUpAfter(form: SessionForm, setKey: string): string | null {
  const at = form.exercises.findIndex((e) => e.sets.some((s) => s.key === setKey));
  if (at < 0) return null;
  const order = [...form.exercises.slice(at), ...form.exercises.slice(0, at)];
  const next = order.find((e) => e.sets.some((s) => !s.completed && s.key !== setKey));
  return next?.name ?? null;
}

export function completedSetCount(form: SessionForm): number {
  return form.exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0);
}

export type SessionFields = Pick<
  SessionInput,
  "kind" | "name" | "activity" | "templateId" | "durationSeconds" | "notes" | "exercises"
>;

export type SessionFormResult = { ok: true; value: SessionFields } | { ok: false; error: string };

function parseWhole(text: string): number {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

/**
 * Validates the form and builds the fields the API takes. `live` is for finishing a live session:
 * its length is the clock's (`durationSeconds`), and an exercise with no ticked set was skipped,
 * so it's left out — but at least one set must be ticked.
 */
export function sessionInputFromForm(
  form: SessionForm,
  unit: WeightUnit,
  live?: { durationSeconds: number },
): SessionFormResult {
  const name = form.name.trim();
  if (!name) return { ok: false, error: "Give the workout a name." };
  if (name.length > SESSION_LIMITS.name) {
    return { ok: false, error: `Keep the name under ${SESSION_LIMITS.name} characters.` };
  }
  const notes = form.notes.trim();
  if (notes.length > SESSION_LIMITS.notes) {
    return { ok: false, error: `Keep the notes under ${SESSION_LIMITS.notes} characters.` };
  }

  let durationSeconds: number | null = form.storedSeconds;
  if (live) {
    durationSeconds = Math.min(Math.max(Math.round(live.durationSeconds), 1), SESSION_LIMITS.maxSeconds);
  } else if (form.minutes !== minutesOf(form.storedSeconds)) {
    if (form.minutes.trim() === "") {
      durationSeconds = null;
    } else {
      const minutes = parseWhole(form.minutes);
      if (!(minutes >= 1 && minutes <= SESSION_LIMITS.maxMinutes)) {
        return {
          ok: false,
          error: `Length must be a whole number of minutes, 1–${SESSION_LIMITS.maxMinutes}.`,
        };
      }
      durationSeconds = minutes * 60;
    }
  }

  const common = {
    kind: form.kind,
    name,
    activity: form.activity,
    templateId: form.templateId,
    notes: notes || null,
  };

  if (form.kind === "timed") {
    if (durationSeconds === null) return { ok: false, error: "How long was it? Enter the minutes." };
    return { ok: true, value: { ...common, durationSeconds, exercises: [] } };
  }

  const rows = live ? form.exercises.filter((e) => e.sets.some((s) => s.completed)) : form.exercises;
  if (rows.length === 0) {
    return {
      ok: false,
      error: live
        ? "Tick at least one set before finishing — or discard the workout."
        : "Add at least one exercise.",
    };
  }
  if (rows.length > SESSION_LIMITS.exercises) {
    return { ok: false, error: `A workout can have up to ${SESSION_LIMITS.exercises} exercises.` };
  }
  const maxShown = toDisplayWeight(SESSION_LIMITS.maxWeightKg, unit);
  const exercises: SessionInput["exercises"] = [];
  for (const row of rows) {
    if (row.sets.length < 1 || row.sets.length > SESSION_LIMITS.sets) {
      return { ok: false, error: `${row.name}: 1–${SESSION_LIMITS.sets} sets.` };
    }
    const sets: SetEntry[] = [];
    for (const [i, set] of row.sets.entries()) {
      const where = `${row.name}, set ${i + 1}`;
      const reps = parseWhole(set.reps);
      if (!(reps >= 0 && reps <= SESSION_LIMITS.maxReps)) {
        return { ok: false, error: `${where}: reps must be a whole number 0–${SESSION_LIMITS.maxReps}.` };
      }
      let weightKg: number | null = null;
      if (set.weight.trim() !== "") {
        if (set.weight === set.storedShown) {
          weightKg = set.storedKg;
        } else {
          const shown = parseDecimal(set.weight);
          if (!(shown >= 0 && shown <= maxShown)) {
            return { ok: false, error: `${where}: weight must be a number up to ${maxShown} ${unit}.` };
          }
          weightKg = Math.min(fromDisplayWeight(shown, unit), SESSION_LIMITS.maxWeightKg);
        }
      }
      sets.push({ reps, weightKg, completed: set.completed });
    }
    exercises.push({ exerciseId: row.exerciseId, notes: row.notes, sets });
  }
  return { ok: true, value: { ...common, durationSeconds, exercises } };
}

/** Re-expresses the form's weights in another unit without losing what was typed (see
 *  convertFormUnit in template-form.ts — same rules). */
export function convertSessionFormUnit(form: SessionForm, from: WeightUnit, to: WeightUnit): SessionForm {
  if (from === to) return form;
  return {
    ...form,
    exercises: form.exercises.map((row) => ({
      ...row,
      sets: row.sets.map((set) => {
        const storedShown = weightShown(set.storedKg, to);
        let weight = set.weight;
        if (set.weight === set.storedShown) {
          weight = storedShown;
        } else if (set.weight.trim() !== "") {
          const typed = parseDecimal(set.weight);
          if (!Number.isNaN(typed)) weight = String(toDisplayWeight(fromDisplayWeight(typed, from), to));
        }
        return { ...set, weight, storedShown };
      }),
    })),
  };
}

/** True when the form differs from what was loaded. */
export function isSessionFormDirty(form: SessionForm, baseline: SessionForm): boolean {
  const strip = (f: SessionForm) => ({
    ...f,
    exercises: f.exercises.map(({ key: _key, sets, ...rest }) => ({
      ...rest,
      sets: sets.map(({ key: _k, storedKg: _kg, storedShown: _s, ...set }) => set),
    })),
  });
  return JSON.stringify(strip(form)) !== JSON.stringify(strip(baseline));
}

// The template editor's form state and its conversion to/from the API. Weights are typed in the
// user's unit (kg or lb) and stored as kg; a weight the user didn't touch is sent back exactly as
// stored, so opening and saving a template can't nudge it through a kg → lb → kg round trip.
// Limits mirror the server's (backend/src/lib/training/training.ts) so mistakes show before saving.
// Pure, so it's unit-tested.
import type { SessionKind, Template, TemplateInput } from "../api/templates";
import { fromDisplayWeight, toDisplayWeight, type WeightUnit } from "../units";

export const TEMPLATE_LIMITS = {
  name: 60,
  activity: 40,
  exercises: 30,
  maxSets: 20,
  maxReps: 1000,
  maxWeightKg: 1000,
  maxMinutes: 1440,
} as const;

export type ExerciseRow = {
  /** Stable list key (a row can be moved). */
  key: string;
  exerciseId: string;
  name: string;
  category: string;
  sets: string;
  reps: string;
  /** Weight as typed, in the user's unit; "" = no weight (bodyweight / decide in the gym). */
  weight: string;
  /** The stored kg and how it was first shown, so an untouched weight is saved unchanged. */
  storedKg: number | null;
  storedShown: string;
};

export type TemplateForm = {
  name: string;
  kind: SessionKind;
  activity: string;
  /** Default length for a timed template, in minutes ("" = ask when logging). */
  minutes: string;
  /** Not edited here, but sent back unchanged — the server would otherwise clear it (a copied
   *  starter's "Bench, chest work, triceps"). */
  description: string | null;
  weekdays: number[];
  exercises: ExerciseRow[];
};

let keySeq = 0;
export function newRowKey(): string {
  keySeq += 1;
  return `row-${Date.now().toString(36)}-${keySeq}`;
}

export function emptyTemplateForm(): TemplateForm {
  return {
    name: "",
    kind: "strength",
    activity: "",
    minutes: "",
    description: null,
    weekdays: [],
    exercises: [],
  };
}

export function rowForExercise(
  exercise: { id: string; name: string; category: string },
  defaults: { sets?: number; reps?: number } = {},
): ExerciseRow {
  return {
    key: newRowKey(),
    exerciseId: exercise.id,
    name: exercise.name,
    category: exercise.category,
    sets: String(defaults.sets ?? 3),
    reps: String(defaults.reps ?? 10),
    weight: "",
    storedKg: null,
    storedShown: "",
  };
}

export function formFromTemplate(template: Template, unit: WeightUnit): TemplateForm {
  return {
    name: template.name,
    kind: template.kind,
    activity: template.activity ?? "",
    minutes: template.defaultDurationMinutes ? String(template.defaultDurationMinutes) : "",
    description: template.description,
    weekdays: [...template.weekdays],
    exercises: template.exercises.map((e) => {
      const shown = e.weightKg === null ? "" : String(toDisplayWeight(e.weightKg, unit));
      return {
        key: newRowKey(),
        exerciseId: e.exerciseId,
        name: e.name,
        category: e.category,
        sets: String(e.sets),
        reps: String(e.reps),
        weight: shown,
        storedKg: e.weightKg,
        storedShown: shown,
      };
    }),
  };
}

/** Accepts "62.5" and "62,5" (decimal comma). NaN when it isn't a number. */
export function parseDecimal(text: string): number {
  const t = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

export function parseWhole(text: string): number {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

export type FormResult = { ok: true; value: TemplateInput } | { ok: false; error: string };

export function templateInputFromForm(form: TemplateForm, unit: WeightUnit): FormResult {
  const name = form.name.trim();
  if (!name) return { ok: false, error: "Give the template a name." };
  if (name.length > TEMPLATE_LIMITS.name) {
    return { ok: false, error: `Keep the name under ${TEMPLATE_LIMITS.name} characters.` };
  }
  const activity = form.activity.trim();
  if (activity.length > TEMPLATE_LIMITS.activity) {
    return { ok: false, error: `Keep the activity under ${TEMPLATE_LIMITS.activity} characters.` };
  }

  if (form.kind === "timed") {
    let minutes: number | null = null;
    if (form.minutes.trim() !== "") {
      minutes = parseWhole(form.minutes);
      if (!(minutes >= 1 && minutes <= TEMPLATE_LIMITS.maxMinutes)) {
        return {
          ok: false,
          error: `Length must be a whole number of minutes, 1–${TEMPLATE_LIMITS.maxMinutes}.`,
        };
      }
    }
    return {
      ok: true,
      value: {
        name,
        kind: "timed",
        activity: activity || null,
        description: form.description,
        defaultDurationMinutes: minutes,
        weekdays: form.weekdays,
        exercises: [],
      },
    };
  }

  if (form.exercises.length === 0) return { ok: false, error: "Add at least one exercise." };
  if (form.exercises.length > TEMPLATE_LIMITS.exercises) {
    return { ok: false, error: `A template can have up to ${TEMPLATE_LIMITS.exercises} exercises.` };
  }
  const maxShown = toDisplayWeight(TEMPLATE_LIMITS.maxWeightKg, unit);
  const exercises: TemplateInput["exercises"] = [];
  for (const row of form.exercises) {
    const sets = parseWhole(row.sets);
    if (!(sets >= 1 && sets <= TEMPLATE_LIMITS.maxSets)) {
      return { ok: false, error: `${row.name}: sets must be 1–${TEMPLATE_LIMITS.maxSets}.` };
    }
    const reps = parseWhole(row.reps);
    if (!(reps >= 0 && reps <= TEMPLATE_LIMITS.maxReps)) {
      return { ok: false, error: `${row.name}: reps must be a whole number 0–${TEMPLATE_LIMITS.maxReps}.` };
    }
    let weightKg: number | null = null;
    if (row.weight.trim() !== "") {
      if (row.weight === row.storedShown) {
        weightKg = row.storedKg;
      } else {
        const shown = parseDecimal(row.weight);
        if (!(shown >= 0 && shown <= maxShown)) {
          return { ok: false, error: `${row.name}: weight must be a number up to ${maxShown} ${unit}.` };
        }
        weightKg = Math.min(fromDisplayWeight(shown, unit), TEMPLATE_LIMITS.maxWeightKg);
      }
    }
    exercises.push({ exerciseId: row.exerciseId, sets, reps, weightKg });
  }
  return {
    ok: true,
    value: {
      name,
      kind: "strength",
      activity: activity || null,
      description: form.description,
      defaultDurationMinutes: null,
      weekdays: form.weekdays,
      exercises,
    },
  };
}

/**
 * Re-expresses the form's weights in another unit (the Units preference changed while editing),
 * without reloading — so nothing the user typed is lost. An untouched weight is re-derived from
 * the stored kg (and stays "untouched"); a typed one is converted; anything unparseable is kept.
 */
export function convertFormUnit(form: TemplateForm, from: WeightUnit, to: WeightUnit): TemplateForm {
  if (from === to) return form;
  return {
    ...form,
    exercises: form.exercises.map((row) => {
      const storedShown = row.storedKg === null ? "" : String(toDisplayWeight(row.storedKg, to));
      let weight = row.weight;
      if (row.weight === row.storedShown) {
        weight = storedShown;
      } else if (row.weight.trim() !== "") {
        const typed = parseDecimal(row.weight);
        if (!Number.isNaN(typed)) weight = String(toDisplayWeight(fromDisplayWeight(typed, from), to));
      }
      return { ...row, weight, storedShown };
    }),
  };
}

/** True when the form differs from what was loaded (or from a blank form for a new template). */
export function isFormDirty(form: TemplateForm, baseline: TemplateForm): boolean {
  const strip = (f: TemplateForm) => ({
    ...f,
    weekdays: [...f.weekdays].sort((a, b) => a - b),
    exercises: f.exercises.map(({ key: _key, storedKg: _kg, storedShown: _shown, ...rest }) => rest),
  });
  return JSON.stringify(strip(form)) !== JSON.stringify(strip(baseline));
}

/** Moves a row up (-1) or down (+1); a move past either end is a no-op. */
export function moveRow<T>(rows: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** One line under a template's name: "6 exercises", "1 exercise", "60 min", "Timed". */
export function templateSummary(t: Pick<Template, "kind" | "exercises" | "defaultDurationMinutes">): string {
  if (t.kind === "timed") return t.defaultDurationMinutes ? `${t.defaultDurationMinutes} min` : "Timed";
  const n = t.exercises.length;
  return `${n} exercise${n === 1 ? "" : "s"}`;
}

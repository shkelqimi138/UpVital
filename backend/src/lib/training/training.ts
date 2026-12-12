// Pure logic for gym tracking: request parsing/validation, estimated 1-rep max, PR detection and the
// "last weights" prefill used by one-tap logging. No DB, no network — unit-tested in training.test.ts.
import { isUuid, isYmd } from "../validate";

export type SessionKind = "strength" | "timed";
export type SessionSource = "manual" | "one_tap" | "live";

export interface SetInput {
  reps: number;
  weightKg: number | null;
  completed: boolean;
}

export interface SessionExerciseInput {
  exerciseId: string;
  notes: string | null;
  sets: SetInput[];
}

export interface SessionInput {
  kind: SessionKind;
  name: string;
  activity: string | null;
  templateId: string | null;
  startedAt: string;
  durationSeconds: number | null;
  notes: string | null;
  source: SessionSource;
  /** Optional id the app generates per logging attempt. Saving the same clientId twice returns the
   *  first session instead of creating a duplicate (double tap, retry after a timeout). */
  clientId: string | null;
  /** Phase 6: the Apple Health workout this session logs. The server then takes the start time and
   *  length from that workout and links it (new sessions only; an edit never changes the link). */
  healthWorkoutId: string | null;
  exercises: SessionExerciseInput[];
}

export interface TemplateExerciseInput {
  exerciseId: string;
  sets: number;
  reps: number;
  weightKg: number | null;
}

export interface TemplateInput {
  name: string;
  kind: SessionKind;
  activity: string | null;
  description: string | null;
  defaultDurationMinutes: number | null;
  weekdays: number[];
  exercises: TemplateExerciseInput[];
}

export interface ExerciseInput {
  name: string;
  category: string;
  muscle: string | null;
  equipment: string | null;
  instructions: string | null;
}

export interface PersonalRecordInput {
  exerciseId: string;
  weightKg: number;
  reps: number;
  achievedOn: string;
  notes: string | null;
  clientId: string | null;
  writeVersion?: number;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

// Limits. The DB has matching CHECK constraints; checking here first turns a bad request into a
// readable 400 instead of a constraint-violation 500.
export const LIMITS = {
  sessionName: 60,
  activity: 40,
  sessionNotes: 1000,
  exerciseNotes: 500,
  exercisesPerSession: 30,
  setsPerExercise: 20,
  maxReps: 1000,
  maxWeightKg: 1000,
  maxDurationSeconds: 86_400,
  templateDescription: 200,
  maxTemplateMinutes: 1440,
  exerciseName: 80,
  exerciseField: 40,
  instructions: 1000,
  prReps: 100,
  prNotes: 500,
  minBodyWeightKg: 20,
  maxBodyWeightKg: 400,
} as const;

const EARLIEST = Date.parse("2000-01-01T00:00:00Z");
const ONE_DAY_MS = 86_400_000;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Optional free text: trimmed; missing/null/blank → null. Returns undefined when invalid. */
function optionalText(v: unknown, max: number): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length === 0) return null;
  return t.length <= max ? t : undefined;
}

/** Required text: trimmed, 1..max chars. Returns undefined when invalid. */
function requiredText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length >= 1 && t.length <= max ? t : undefined;
}

function isIntIn(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

/** A weight in kg: a finite number in [0, max], or null/missing for bodyweight sets. Rounded to
 *  2 decimals (the column is numeric(6,2)). Returns undefined when invalid. */
function optionalWeight(v: unknown): number | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > LIMITS.maxWeightKg) return undefined;
  return Math.round(v * 100) / 100;
}

/** An ISO timestamp between 2000-01-01 and one day from `now` (a little slack for clock skew and
 *  time zones; anything further ahead is a typo). Returns the normalized ISO string or undefined. */
export function parseTimestamp(v: unknown, now: Date = new Date()): string | undefined {
  if (typeof v !== "string" || v.length > 40) return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t) || t < EARLIEST || t > now.getTime() + ONE_DAY_MS) return undefined;
  return new Date(t).toISOString();
}

function parseKind(v: unknown): SessionKind | undefined {
  if (v === undefined) return "strength";
  return v === "strength" || v === "timed" ? v : undefined;
}

function parseSets(v: unknown, where: string): Parsed<SetInput[]> {
  if (!Array.isArray(v) || v.length < 1 || v.length > LIMITS.setsPerExercise) {
    return fail(`${where}: sets must be a list of 1–${LIMITS.setsPerExercise} sets.`);
  }
  const sets: SetInput[] = [];
  for (const [i, raw] of v.entries()) {
    if (!isPlainObject(raw)) return fail(`${where}, set ${i + 1}: expected an object.`);
    if (!isIntIn(raw.reps, 0, LIMITS.maxReps)) {
      return fail(`${where}, set ${i + 1}: reps must be a whole number 0–${LIMITS.maxReps}.`);
    }
    const weightKg = optionalWeight(raw.weightKg);
    if (weightKg === undefined) {
      return fail(`${where}, set ${i + 1}: weightKg must be 0–${LIMITS.maxWeightKg} or null.`);
    }
    if (raw.completed !== undefined && typeof raw.completed !== "boolean") {
      return fail(`${where}, set ${i + 1}: completed must be true or false.`);
    }
    sets.push({ reps: raw.reps, weightKg, completed: raw.completed ?? true });
  }
  return { ok: true, value: sets };
}

/** Validates a POST/PUT /training-sessions body. (PUT first merges the body over the stored session,
 *  so on an edit any field left out keeps its current value — see routes/training-sessions.ts.) */
export function parseSessionInput(body: unknown, now: Date = new Date()): Parsed<SessionInput> {
  if (!isPlainObject(body)) return fail("Expected a JSON object.");

  const kind = parseKind(body.kind);
  if (!kind) return fail("kind must be 'strength' or 'timed'.");
  const name = requiredText(body.name, LIMITS.sessionName);
  if (!name) return fail(`name is required (max ${LIMITS.sessionName} characters).`);
  const activity = optionalText(body.activity, LIMITS.activity);
  if (activity === undefined) return fail(`activity must be text (max ${LIMITS.activity} characters).`);
  const notes = optionalText(body.notes, LIMITS.sessionNotes);
  if (notes === undefined) return fail(`notes must be text (max ${LIMITS.sessionNotes} characters).`);

  let templateId: string | null = null;
  if (body.templateId !== undefined && body.templateId !== null) {
    if (!isUuid(body.templateId)) return fail("templateId must be a template id or null.");
    templateId = body.templateId.toLowerCase();
  }

  let healthWorkoutId: string | null = null;
  if (body.healthWorkoutId !== undefined && body.healthWorkoutId !== null) {
    if (!isUuid(body.healthWorkoutId)) return fail("healthWorkoutId must be a workout id or null.");
    healthWorkoutId = body.healthWorkoutId.toLowerCase();
  }

  // With a Health workout the server takes the start and length from Health (saveSession), so the
  // client's values are ignored here rather than validated: an echoed 3120.4 must not be a 400.
  const startedAt =
    healthWorkoutId !== null
      ? now.toISOString()
      : body.startedAt === undefined
        ? now.toISOString()
        : parseTimestamp(body.startedAt, now);
  if (!startedAt) return fail("startedAt must be an ISO date-time, not in the future.");

  let clientId: string | null = null;
  if (body.clientId !== undefined && body.clientId !== null) {
    if (!isUuid(body.clientId)) return fail("clientId must be a UUID or null.");
    clientId = body.clientId.toLowerCase();
  }

  let source: SessionSource = "manual";
  if (body.source !== undefined) {
    if (body.source !== "manual" && body.source !== "one_tap" && body.source !== "live") {
      return fail("source must be 'manual', 'one_tap' or 'live'.");
    }
    source = body.source;
  }

  let durationSeconds: number | null = null;
  if (healthWorkoutId === null && body.durationSeconds !== undefined && body.durationSeconds !== null) {
    if (!isIntIn(body.durationSeconds, 0, LIMITS.maxDurationSeconds)) {
      return fail(`durationSeconds must be a whole number 0–${LIMITS.maxDurationSeconds}.`);
    }
    durationSeconds = body.durationSeconds;
  }

  if (kind === "timed") {
    // With a Health workout the length comes from Health (saveSession checks it's there).
    if (healthWorkoutId === null && (durationSeconds === null || durationSeconds < 1)) {
      return fail("A timed session needs durationSeconds (at least 1).");
    }
    if (Array.isArray(body.exercises) && body.exercises.length > 0) {
      return fail("A timed session has no exercises.");
    }
    return {
      ok: true,
      value: {
        kind,
        name,
        activity,
        templateId,
        startedAt,
        durationSeconds,
        notes,
        source,
        clientId,
        healthWorkoutId,
        exercises: [],
      },
    };
  }

  if (
    !Array.isArray(body.exercises) ||
    body.exercises.length < 1 ||
    body.exercises.length > LIMITS.exercisesPerSession
  ) {
    return fail(`exercises must be a list of 1–${LIMITS.exercisesPerSession} exercises.`);
  }
  const exercises: SessionExerciseInput[] = [];
  for (const [i, raw] of body.exercises.entries()) {
    const where = `Exercise ${i + 1}`;
    if (!isPlainObject(raw)) return fail(`${where}: expected an object.`);
    if (!isUuid(raw.exerciseId)) return fail(`${where}: exerciseId must be an exercise id.`);
    const exNotes = optionalText(raw.notes, LIMITS.exerciseNotes);
    if (exNotes === undefined) return fail(`${where}: notes max ${LIMITS.exerciseNotes} characters.`);
    const sets = parseSets(raw.sets, where);
    if (!sets.ok) return sets;
    exercises.push({ exerciseId: raw.exerciseId.toLowerCase(), notes: exNotes, sets: sets.value });
  }

  return {
    ok: true,
    value: {
      kind,
      name,
      activity,
      templateId,
      startedAt,
      durationSeconds,
      notes,
      source,
      clientId,
      healthWorkoutId,
      exercises,
    },
  };
}

/** Validates a POST/PUT /templates body. */
export function parseTemplateInput(body: unknown): Parsed<TemplateInput> {
  if (!isPlainObject(body)) return fail("Expected a JSON object.");

  const kind = parseKind(body.kind);
  if (!kind) return fail("kind must be 'strength' or 'timed'.");
  const name = requiredText(body.name, LIMITS.sessionName);
  if (!name) return fail(`name is required (max ${LIMITS.sessionName} characters).`);
  const activity = optionalText(body.activity, LIMITS.activity);
  if (activity === undefined) return fail(`activity must be text (max ${LIMITS.activity} characters).`);
  const description = optionalText(body.description, LIMITS.templateDescription);
  if (description === undefined) {
    return fail(`description must be text (max ${LIMITS.templateDescription} characters).`);
  }

  let defaultDurationMinutes: number | null = null;
  if (body.defaultDurationMinutes !== undefined && body.defaultDurationMinutes !== null) {
    if (!isIntIn(body.defaultDurationMinutes, 1, LIMITS.maxTemplateMinutes)) {
      return fail(`defaultDurationMinutes must be a whole number 1–${LIMITS.maxTemplateMinutes}.`);
    }
    defaultDurationMinutes = body.defaultDurationMinutes;
  }

  let weekdays: number[] = [];
  if (body.weekdays !== undefined && body.weekdays !== null) {
    if (!Array.isArray(body.weekdays) || !body.weekdays.every((d) => isIntIn(d, 1, 7))) {
      return fail("weekdays must be a list of days 1 (Monday) – 7 (Sunday).");
    }
    weekdays = [...new Set(body.weekdays as number[])].sort((a, b) => a - b);
  }

  if (kind === "timed") {
    if (Array.isArray(body.exercises) && body.exercises.length > 0) {
      return fail("A timed template has no exercises.");
    }
    return {
      ok: true,
      value: { name, kind, activity, description, defaultDurationMinutes, weekdays, exercises: [] },
    };
  }

  if (
    !Array.isArray(body.exercises) ||
    body.exercises.length < 1 ||
    body.exercises.length > LIMITS.exercisesPerSession
  ) {
    return fail(`exercises must be a list of 1–${LIMITS.exercisesPerSession} exercises.`);
  }
  const exercises: TemplateExerciseInput[] = [];
  for (const [i, raw] of body.exercises.entries()) {
    const where = `Exercise ${i + 1}`;
    if (!isPlainObject(raw)) return fail(`${where}: expected an object.`);
    if (!isUuid(raw.exerciseId)) return fail(`${where}: exerciseId must be an exercise id.`);
    if (!isIntIn(raw.sets, 1, LIMITS.setsPerExercise)) {
      return fail(`${where}: sets must be a whole number 1–${LIMITS.setsPerExercise}.`);
    }
    if (!isIntIn(raw.reps, 0, LIMITS.maxReps)) {
      return fail(`${where}: reps must be a whole number 0–${LIMITS.maxReps}.`);
    }
    const weightKg = optionalWeight(raw.weightKg);
    if (weightKg === undefined) return fail(`${where}: weightKg must be 0–${LIMITS.maxWeightKg} or null.`);
    exercises.push({ exerciseId: raw.exerciseId.toLowerCase(), sets: raw.sets, reps: raw.reps, weightKg });
  }

  return {
    ok: true,
    value: { name, kind, activity, description, defaultDurationMinutes, weekdays, exercises },
  };
}

/** Validates a POST /exercises body (all fields) or, with `partial`, a PATCH body (only the fields
 *  present; at least one). In partial mode absent fields are left out of the result. */
export function parseExerciseInput(body: unknown, partial: true): Parsed<Partial<ExerciseInput>>;
export function parseExerciseInput(body: unknown, partial?: false): Parsed<ExerciseInput>;
export function parseExerciseInput(body: unknown, partial = false): Parsed<Partial<ExerciseInput>> {
  if (!isPlainObject(body)) return fail("Expected a JSON object.");
  const out: Partial<ExerciseInput> = {};

  if (!partial || "name" in body) {
    const name = requiredText(body.name, LIMITS.exerciseName);
    if (!name) return fail(`name is required (max ${LIMITS.exerciseName} characters).`);
    out.name = name;
  }
  if (!partial || "category" in body) {
    const category = requiredText(body.category, LIMITS.exerciseField);
    if (!category) return fail(`category is required (max ${LIMITS.exerciseField} characters).`);
    out.category = category;
  }
  for (const key of ["muscle", "equipment"] as const) {
    if (!partial || key in body) {
      const v = optionalText(body[key], LIMITS.exerciseField);
      if (v === undefined) return fail(`${key} must be text (max ${LIMITS.exerciseField} characters).`);
      out[key] = v;
    }
  }
  if (!partial || "instructions" in body) {
    const v = optionalText(body.instructions, LIMITS.instructions);
    if (v === undefined) return fail(`instructions must be text (max ${LIMITS.instructions} characters).`);
    out.instructions = v;
  }
  if (partial && Object.keys(out).length === 0) return fail("No recognized fields provided.");
  return { ok: true, value: out };
}

/** Validates a POST /personal-records body (a PR entered by hand). */
export function parsePersonalRecordInput(body: unknown, now: Date = new Date()): Parsed<PersonalRecordInput> {
  if (!isPlainObject(body)) return fail("Expected a JSON object.");
  if (!isUuid(body.exerciseId)) return fail("exerciseId must be an exercise id.");
  const weightKg = optionalWeight(body.weightKg);
  if (weightKg === undefined || weightKg === null || weightKg <= 0) {
    return fail(`weightKg must be more than 0 and at most ${LIMITS.maxWeightKg}.`);
  }
  const reps = body.reps === undefined ? 1 : body.reps;
  if (!isIntIn(reps, 1, LIMITS.prReps)) return fail(`reps must be a whole number 1–${LIMITS.prReps}.`);
  if (
    !isYmd(body.achievedOn) ||
    Date.parse(body.achievedOn) < EARLIEST ||
    Date.parse(body.achievedOn) > now.getTime() + ONE_DAY_MS
  ) {
    return fail("achievedOn must be a date (YYYY-MM-DD), not in the future.");
  }
  const notes = optionalText(body.notes, LIMITS.prNotes);
  if (notes === undefined) return fail(`notes must be text (max ${LIMITS.prNotes} characters).`);
  const version = parseWriteVersion(body.writeVersion);
  if (!version.ok) return version;
  const clientId = body.clientId;
  if (clientId !== undefined && !isUuid(clientId)) return fail("clientId must be a UUID.");
  if ((clientId === undefined) !== (version.value === undefined)) {
    return fail("clientId and writeVersion must be sent together.");
  }
  return {
    ok: true,
    value: {
      exerciseId: body.exerciseId.toLowerCase(),
      weightKg,
      reps,
      achievedOn: body.achievedOn,
      notes,
      clientId: clientId?.toLowerCase() ?? null,
      writeVersion: version.value,
    },
  };
}

/** Validates a POST /weight body (body weight entered by hand). `clientId` is optional: the app's id
 *  for this save, so a retry of it returns the first entry instead of adding a copy. */
export function parseBodyWeightInput(
  body: unknown,
  now: Date = new Date(),
): Parsed<{ weightKg: number; date: string; clientId: string | null }> {
  if (!isPlainObject(body)) return fail("Expected a JSON object.");
  const w = body.weightKg;
  if (
    typeof w !== "number" ||
    !Number.isFinite(w) ||
    w < LIMITS.minBodyWeightKg ||
    w > LIMITS.maxBodyWeightKg
  ) {
    return fail(`weightKg must be ${LIMITS.minBodyWeightKg}–${LIMITS.maxBodyWeightKg}.`);
  }
  const date = body.date === undefined ? now.toISOString() : parseTimestamp(body.date, now);
  if (!date) return fail("date must be an ISO date-time, not in the future.");
  const clientId = body.clientId;
  if (clientId !== undefined && !isUuid(clientId)) return fail("clientId must be a UUID.");
  return {
    ok: true,
    value: { weightKg: Math.round(w * 100) / 100, date, clientId: clientId?.toLowerCase() ?? null },
  };
}

/**
 * Estimated one-rep max (Epley): weight × (1 + reps / 30). A single rep is the weight itself
 * (GymTracker applied the formula to 1-rep sets too, which overstated true singles by 3%).
 * Returns 0 for a set that can't make a PR: no/zero weight or no reps.
 * ⚠️ Mirrored in SQL by E1RM_SQL below — keep the two identical.
 */
export function estimateOneRepMax(weightKg: number | null, reps: number): number {
  if (weightKg === null || !(weightKg > 0) || !(reps >= 1)) return 0;
  if (reps === 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

/** SQL form of estimateOneRepMax for a weight column and a reps column (callers filter to
 *  weight > 0 and reps >= 1 first). */
export function E1RM_SQL(weight: string, reps: string): string {
  return `(case when ${reps} = 1 then ${weight} else ${weight} * (1 + ${reps} / 30.0) end)`;
}

export interface BestSet {
  weightKg: number;
  reps: number;
  estimatedOneRepMax: number;
}

/** The set that counts for PRs: the highest estimated 1RM among completed, weighted sets
 *  (a tie goes to the heavier weight). Null when no set qualifies. */
export function bestSet(sets: SetInput[]): BestSet | null {
  let best: BestSet | null = null;
  for (const s of sets) {
    if (!s.completed) continue;
    const e = estimateOneRepMax(s.weightKg, s.reps);
    if (e <= 0) continue;
    if (
      !best ||
      e > best.estimatedOneRepMax ||
      (e === best.estimatedOneRepMax && s.weightKg! > best.weightKg)
    ) {
      best = { weightKg: s.weightKg!, reps: s.reps, estimatedOneRepMax: e };
    }
  }
  return best;
}

export interface NewPr extends BestSet {
  exerciseId: string;
  previousEstimatedOneRepMax: number;
}

/**
 * Which exercises in a just-saved session beat the user's previous best estimated 1RM.
 * `previousBest` maps exerciseId → best e1RM from everything else (other sessions + PRs entered by
 * hand). An exercise with no previous best is NOT reported: the first time you log something is a
 * baseline, not a PR — otherwise a new user would get a "PR!" for every exercise.
 */
export function detectNewPrs(exercises: SessionExerciseInput[], previousBest: Map<string, number>): NewPr[] {
  const bestPerExercise = new Map<string, BestSet>();
  for (const ex of exercises) {
    const b = bestSet(ex.sets);
    if (!b) continue;
    const cur = bestPerExercise.get(ex.exerciseId);
    if (!cur || b.estimatedOneRepMax > cur.estimatedOneRepMax) bestPerExercise.set(ex.exerciseId, b);
  }
  const prs: NewPr[] = [];
  for (const [exerciseId, b] of bestPerExercise) {
    const prev = previousBest.get(exerciseId);
    // 0.001 kg slack so float noise from the SQL side can't fake a PR on an identical set.
    if (prev !== undefined && b.estimatedOneRepMax > prev + 0.001) {
      prs.push({ exerciseId, ...b, previousEstimatedOneRepMax: prev });
    }
  }
  return prs;
}

export interface TemplateExerciseRow {
  exerciseId: string;
  sets: number;
  reps: number;
  weightKg: number | null;
}

export interface LastSet {
  reps: number;
  weightKg: number | null;
}

/**
 * Builds the sets for logging a template "as done", the one-tap flow. Per exercise:
 *  - number of sets and reps come from the template (the plan: "bench 3×12");
 *  - the weight for set N is what you lifted in completed set N the last time you did this
 *    exercise (any session, not just this template), else your last completed set's weight from
 *    then, else the template's default weight, else none (bodyweight). `lastSets` must hold only
 *    COMPLETED sets (lastSetsFor guarantees it): a failed 105 kg attempt must not be re-logged as
 *    done — it would also show up as a PR that was never lifted.
 * So once you've logged real weights, one tap repeats them; the template stays the plan.
 */
export function buildPrefill(
  templateExercises: TemplateExerciseRow[],
  lastSets: Map<string, LastSet[]>,
): SessionExerciseInput[] {
  return templateExercises.map((te) => {
    const last = lastSets.get(te.exerciseId) ?? [];
    const sets: SetInput[] = [];
    for (let i = 0; i < te.sets; i++) {
      const fromLast = last[i] ?? last[last.length - 1];
      const weightKg = fromLast && fromLast.weightKg !== null ? fromLast.weightKg : te.weightKg;
      sets.push({ reps: te.reps, weightKg, completed: true });
    }
    return { exerciseId: te.exerciseId, notes: null, sets };
  });
}

/** A template as buildDraft needs it: the plan plus each exercise's display name and category. */
export interface DraftTemplate {
  id: string;
  kind: SessionKind;
  name: string;
  activity: string | null;
  defaultDurationMinutes: number | null;
  exercises: (TemplateExerciseRow & { name: string; category: string })[];
}

/** The session a template turns into (for Log, Start and Today): the plan with your last weights. */
export function buildDraft(template: DraftTemplate, lastSets: Map<string, LastSet[]>) {
  return {
    templateId: template.id,
    kind: template.kind,
    name: template.name,
    activity: template.activity,
    durationSeconds: template.defaultDurationMinutes ? template.defaultDurationMinutes * 60 : null,
    exercises: buildPrefill(template.exercises, lastSets).map((exercise, i) => ({
      ...exercise,
      name: template.exercises[i].name,
      category: template.exercises[i].category,
    })),
  };
}

/** The optional `writeVersion` on a new session: absent, or a non-negative whole number. */
export function parseWriteVersion(value: unknown): Parsed<number | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return { ok: false, error: "Invalid workout write version." };
  }
  return { ok: true, value };
}

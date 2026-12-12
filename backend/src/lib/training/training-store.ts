// Database access for gym tracking (exercises, templates, training sessions, PRs). Routes stay thin:
// they parse input with training.ts and call these. Every query is scoped to the user —
// built-in rows (user_id null) are readable by everyone, user rows only by their owner.
import type { PoolClient } from "pg";
import { pool } from "../../db";
import { healthSessionSeconds } from "../health-match";
import {
  E1RM_SQL,
  LIMITS,
  buildDraft,
  detectNewPrs,
  type LastSet,
  type NewPr,
  type PersonalRecordInput,
  type SessionExerciseInput,
  type SessionInput,
  type TemplateInput,
} from "./training";

type Db = Pick<PoolClient, "query">;

/** Serialize gym writes with data deletion, even for accounts without a profile row yet. */
export async function lockWorkoutWrites(client: PoolClient, userId: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(hashtextextended('workout:' || $1::text, 0))`, [userId]);
}

export async function workoutWriteVersion(db: Db, userId: string): Promise<number> {
  const result = await db.query(`select workout_write_version from profiles where id = $1`, [userId]);
  return result.rows[0]?.workout_write_version ?? 0;
}

/** Runs `fn` in a transaction on its own connection; rolls back on any error. */
export async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Thrown inside a transaction to abort it with a 4xx; the route turns it into the response. */
export class RequestError extends Error {
  constructor(
    public status: 400 | 404 | 409,
    message: string,
    /** Machine-readable reason for the app, sent as `{ code }` next to the message. */
    public code?: string,
  ) {
    super(message);
  }
}

/** Phase 6 error codes: the Health workout isn't the user's / is already logged as a session. */
export const HEALTH_WORKOUT_NOT_FOUND = "health_workout_not_found";
export const HEALTH_WORKOUT_LINKED = "health_workout_linked";

/** A save prepared before "Delete my data": the app drops it instead of showing an error. */
export const WORKOUT_DATA_DELETED = "workout_data_deleted";

/** Call with the user's workout write lock held, so a wipe cannot race this check. */
async function assertWorkoutWriteVersion(db: Db, userId: string, expectedVersion?: number): Promise<void> {
  if (expectedVersion !== undefined && (await workoutWriteVersion(db, userId)) !== expectedVersion) {
    throw new RequestError(409, "Workout data was deleted.", WORKOUT_DATA_DELETED);
  }
}

// ---------------------------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------------------------

export interface UsableExercise {
  name: string;
  archived: boolean;
}

/** id → {name, archived} for the ids the user may use: built-ins + their own, archived ones
 *  included (reads and edits of old sessions still need them). Ids missing from the map are
 *  unknown or someone else's. */
export async function usableExercises(
  db: Db,
  userId: string,
  ids: string[],
): Promise<Map<string, UsableExercise>> {
  if (ids.length === 0) return new Map();
  const r = await db.query(
    `select id, name, archived from exercises
     where id = any($1::uuid[]) and (user_id is null or user_id = $2)`,
    [[...new Set(ids)], userId],
  );
  return new Map(r.rows.map((row) => [row.id as string, { name: row.name, archived: row.archived }]));
}

/**
 * Checks every id is an exercise the user may put in NEW content. An archived (deleted) custom
 * exercise is only allowed when it's in `allowArchived` — the exercises already in the session or
 * template being edited, or in the template a session is logged from — so old content keeps
 * working but a deleted exercise can't creep back into new templates or sessions.
 */
async function assertExercisesUsable(
  db: Db,
  userId: string,
  ids: string[],
  allowArchived: Set<string> = new Set(),
): Promise<Map<string, UsableExercise>> {
  const found = await usableExercises(db, userId, ids);
  for (const id of ids) {
    const ex = found.get(id);
    if (!ex || (ex.archived && !allowArchived.has(id))) throw new RequestError(400, "Unknown exercise.");
  }
  return found;
}

async function exerciseIdsOf(db: Db, sql: string, id: string): Promise<Set<string>> {
  const r = await db.query(sql, [id]);
  return new Set(r.rows.map((row) => row.exercise_id as string));
}

// ---------------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------------

export interface TemplateExerciseOut {
  exerciseId: string;
  name: string;
  category: string;
  sets: number;
  reps: number;
  weightKg: number | null;
}

export interface TemplateOut {
  id: string;
  name: string;
  kind: "strength" | "timed";
  activity: string | null;
  description: string | null;
  defaultDurationMinutes: number | null;
  weekdays: number[];
  starter: boolean;
  exercises: TemplateExerciseOut[];
}

const TEMPLATE_COLUMNS = `t.id, t.name, t.kind, t.activity, t.description, t.default_duration_minutes,
  t.weekdays, t.user_id is null as starter`;

async function attachTemplateExercises(db: Db, rows: Record<string, unknown>[]): Promise<TemplateOut[]> {
  const ids = rows.map((r) => r.id as string);
  const ex =
    ids.length === 0
      ? { rows: [] }
      : await db.query(
          `select te.template_id, te.exercise_id, e.name, e.category, te.sets, te.reps,
                  te.weight_kg::float as weight_kg
           from template_exercises te join exercises e on e.id = te.exercise_id
           where te.template_id = any($1::uuid[])
           order by te.template_id, te.position`,
          [ids],
        );
  const byTemplate = new Map<string, TemplateExerciseOut[]>();
  for (const r of ex.rows) {
    const list = byTemplate.get(r.template_id) ?? [];
    list.push({
      exerciseId: r.exercise_id,
      name: r.name,
      category: r.category,
      sets: r.sets,
      reps: r.reps,
      weightKg: r.weight_kg,
    });
    byTemplate.set(r.template_id, list);
  }
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    kind: r.kind as "strength" | "timed",
    activity: (r.activity as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    defaultDurationMinutes: (r.default_duration_minutes as number | null) ?? null,
    weekdays: (r.weekdays as number[]) ?? [],
    starter: r.starter as boolean,
    exercises: byTemplate.get(r.id as string) ?? [],
  }));
}

/** The user's own templates and the built-in starters. */
export async function listTemplates(
  userId: string,
): Promise<{ mine: TemplateOut[]; starters: TemplateOut[] }> {
  const r = await pool.query(
    `select ${TEMPLATE_COLUMNS} from workout_templates t
     where t.user_id is null or t.user_id = $1
     order by t.position, t.created_at`,
    [userId],
  );
  const all = await attachTemplateExercises(pool, r.rows);
  return { mine: all.filter((t) => !t.starter), starters: all.filter((t) => t.starter) };
}

/** The user's templates scheduled for a weekday, in the same order as the Train library. */
export async function listScheduledTemplates(userId: string, weekday: number): Promise<TemplateOut[]> {
  const result = await pool.query(
    `select ${TEMPLATE_COLUMNS} from workout_templates t
     where t.user_id = $1 and $2::smallint = any(t.weekdays)
     order by t.position, t.created_at`,
    [userId, weekday],
  );
  return attachTemplateExercises(pool, result.rows);
}

/** One template the user may read (own or starter), or null. */
export async function findTemplate(db: Db, userId: string, id: string): Promise<TemplateOut | null> {
  const r = await db.query(
    `select ${TEMPLATE_COLUMNS} from workout_templates t
     where t.id = $1 and (t.user_id is null or t.user_id = $2)`,
    [id, userId],
  );
  if (r.rows.length === 0) return null;
  return (await attachTemplateExercises(db, r.rows))[0];
}

async function insertTemplateExercises(
  client: Db,
  templateId: string,
  exercises: TemplateInput["exercises"],
): Promise<void> {
  if (exercises.length === 0) return;
  await client.query(
    `insert into template_exercises (template_id, exercise_id, position, sets, reps, weight_kg)
     select $1, x.exercise_id, x.position, x.sets, x.reps, x.weight_kg
     from unnest($2::uuid[], $3::int[], $4::smallint[], $5::smallint[], $6::numeric[])
       as x(exercise_id, position, sets, reps, weight_kg)`,
    [
      templateId,
      exercises.map((e) => e.exerciseId),
      exercises.map((_, i) => i),
      exercises.map((e) => e.sets),
      exercises.map((e) => e.reps),
      exercises.map((e) => e.weightKg),
    ],
  );
}

export async function createTemplate(userId: string, input: TemplateInput): Promise<string> {
  return inTransaction(async (client) => {
    await assertExercisesUsable(
      client,
      userId,
      input.exercises.map((e) => e.exerciseId),
    );
    return createTemplateIn(client, userId, input);
  });
}

/** Replaces one of the user's own templates. Starters can't be edited (copy them first). */
export async function updateTemplate(userId: string, id: string, input: TemplateInput): Promise<void> {
  await inTransaction(async (client) => {
    const own = await client.query(
      `select 1 from workout_templates where id = $1 and user_id = $2 for update`,
      [id, userId],
    );
    if (own.rows.length === 0) throw new RequestError(404, "Template not found.");
    await assertExercisesUsable(
      client,
      userId,
      input.exercises.map((e) => e.exerciseId),
      await exerciseIdsOf(client, `select exercise_id from template_exercises where template_id = $1`, id),
    );
    const r = await client.query(
      `update workout_templates
       set name = $3, kind = $4, activity = $5, description = $6, default_duration_minutes = $7,
           weekdays = $8::smallint[], updated_at = now()
       where id = $1 and user_id = $2
       returning id`,
      [
        id,
        userId,
        input.name,
        input.kind,
        input.activity,
        input.description,
        input.defaultDurationMinutes,
        input.weekdays,
      ],
    );
    if (r.rows.length === 0) throw new RequestError(404, "Template not found.");
    await client.query(`delete from template_exercises where template_id = $1`, [id]);
    await insertTemplateExercises(client, id, input.exercises);
  });
}

/** Copies a starter (or one of the user's own templates) into the user's list. */
export async function copyTemplate(userId: string, id: string): Promise<string> {
  return inTransaction(async (client) => {
    const src = await findTemplate(client, userId, id);
    if (!src) throw new RequestError(404, "Template not found.");
    const name = src.starter ? src.name : `${src.name} (copy)`.slice(0, 60);
    return createTemplateIn(client, userId, {
      name,
      kind: src.kind,
      activity: src.activity,
      description: src.description,
      defaultDurationMinutes: src.defaultDurationMinutes,
      // A copy starts unscheduled, so the same plan doesn't get suggested twice on one day.
      weekdays: [],
      exercises: src.exercises.map((e) => ({
        exerciseId: e.exerciseId,
        sets: e.sets,
        reps: e.reps,
        weightKg: e.weightKg,
      })),
    });
  });
}

async function createTemplateIn(client: PoolClient, userId: string, input: TemplateInput): Promise<string> {
  const r = await client.query(
    `insert into workout_templates
       (user_id, name, kind, activity, description, default_duration_minutes, weekdays, position)
     values ($1, $2, $3, $4, $5, $6, $7::smallint[],
             (select coalesce(max(position) + 1, 0) from workout_templates where user_id = $1))
     returning id`,
    [
      userId,
      input.name,
      input.kind,
      input.activity,
      input.description,
      input.defaultDurationMinutes,
      input.weekdays,
    ],
  );
  const newId = r.rows[0].id as string;
  await insertTemplateExercises(client, newId, input.exercises);
  return newId;
}

// ---------------------------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------------------------

/**
 * For each exercise, the COMPLETED sets from the most recent session the user completed at least one
 * set of it in (any session, not just one template), in set order. Failed/skipped sets are left out
 * so one-tap never re-logs a weight that wasn't lifted. `excludeSessionId` leaves out one session.
 */
export async function lastSetsFor(
  db: Db,
  userId: string,
  exerciseIds: string[],
  excludeSessionId: string | null = null,
): Promise<Map<string, LastSet[]>> {
  const out = new Map<string, LastSet[]>();
  if (exerciseIds.length === 0) return out;
  const r = await db.query(
    `with latest as (
       select distinct on (se.exercise_id) se.exercise_id, se.id
       from session_exercises se
       join training_sessions s on s.id = se.session_id
       where s.user_id = $1 and se.exercise_id = any($2::uuid[]) and ($3::uuid is null or s.id <> $3)
         and exists (select 1 from session_sets x where x.session_exercise_id = se.id and x.completed)
       order by se.exercise_id, s.started_at desc, s.created_at desc, se.position desc
     )
     select l.exercise_id, ss.reps, ss.weight_kg::float as weight_kg
     from latest l join session_sets ss on ss.session_exercise_id = l.id and ss.completed
     order by l.exercise_id, ss.set_number`,
    [userId, [...new Set(exerciseIds)], excludeSessionId],
  );
  for (const row of r.rows) {
    const list = out.get(row.exercise_id) ?? [];
    list.push({ reps: row.reps, weightKg: row.weight_kg });
    out.set(row.exercise_id, list);
  }
  return out;
}

/** Resolve a batch of templates with a single last-weights lookup for the visible plan. */
export async function templateDrafts(userId: string, templates: TemplateOut[]) {
  const last = await lastSetsFor(
    pool,
    userId,
    templates.flatMap((t) => t.exercises.map((e) => e.exerciseId)),
  );
  return templates.map((template) => buildDraft(template, last));
}

export interface SaveResult {
  id: string;
  /** PRs this save set — for a duplicate, the ones the first save set, so a retry still shows them. */
  newPrs: (NewPr & { exerciseName: string })[];
  /** True when `clientId` matched a session already saved: nothing was written, `id` is that one. */
  duplicate: boolean;
}

/**
 * Saves a new session (existingId null) or replaces one of the user's sessions, all in one
 * transaction, and works out the PRs it set inside that same transaction — so a failure anywhere
 * rolls everything back (the app can safely retry) and a committed save always returns 2xx.
 *
 * PRs compare against the user's best BEFORE this save: for an edit that still includes the
 * session's old sets, so re-saving the session that holds a PR doesn't announce it again.
 */
export async function saveSession(
  userId: string,
  input: SessionInput,
  existingId: string | null,
  expectedVersion?: number,
): Promise<SaveResult> {
  return inTransaction(async (client) => {
    await lockWorkoutWrites(client, userId);
    await assertWorkoutWriteVersion(client, userId, expectedVersion);
    // Archived exercises stay usable only where they already were (see assertExercisesUsable).
    const allowArchived = new Set<string>();
    if (existingId !== null) {
      const own = await client.query(
        `select 1 from training_sessions where id = $1 and user_id = $2 for update`,
        [existingId, userId],
      );
      if (own.rows.length === 0) throw new RequestError(404, "Session not found.");
      const ids = await exerciseIdsOf(
        client,
        `select exercise_id from session_exercises where session_id = $1`,
        existingId,
      );
      ids.forEach((x) => allowArchived.add(x));
    }
    if (input.templateId) {
      const t = await client.query(
        `select 1 from workout_templates where id = $1 and (user_id is null or user_id = $2)`,
        [input.templateId, userId],
      );
      if (t.rows.length === 0) throw new RequestError(400, "Unknown template.");
      const ids = await exerciseIdsOf(
        client,
        `select exercise_id from template_exercises where template_id = $1`,
        input.templateId,
      );
      ids.forEach((x) => allowArchived.add(x));
    }
    const exerciseIds = input.exercises.map((e) => e.exerciseId);
    const names = await assertExercisesUsable(client, userId, exerciseIds, allowArchived);

    // Phase 6: logging an Apple Health workout. Time and length come from the workout.
    let startedAt = input.startedAt;
    let durationSeconds = input.durationSeconds;
    const healthWorkoutId = existingId === null ? input.healthWorkoutId : null;
    if (healthWorkoutId !== null) {
      // Lock order matches account deletion (user row, then their rows): without the key-share lock
      // first, a delete holding the user row and waiting on this workout would deadlock with the
      // session insert below, which needs the user row for its foreign key.
      await client.query(`select 1 from auth.users where id = $1 for key share`, [userId]);
      // FOR UPDATE: two saves for the same workout queue here; the second then sees the link.
      const w = await client.query<{ start_date: Date; end_date: Date; duration_seconds: number | null }>(
        `select start_date, end_date, duration_seconds::float as duration_seconds
         from workouts where id = $1 and user_id = $2 for update`,
        [healthWorkoutId, userId],
      );
      if (!w.rows[0]) {
        throw new RequestError(404, "That Apple Health workout wasn't found.", HEALTH_WORKOUT_NOT_FOUND);
      }
      // A retry of a save that already went through returns that session, not "already logged".
      // Checked after the lock, so a retry racing its own first attempt waits and then finds it.
      if (input.clientId !== null) {
        const done = await client.query(
          `select id from training_sessions where user_id = $1 and client_id = $2`,
          [userId, input.clientId],
        );
        if (done.rows[0]) {
          const firstId: string = done.rows[0].id;
          return { id: firstId, newPrs: await prsOfSavedSession(client, userId, firstId), duplicate: true };
        }
      }
      const linked = await client.query(`select 1 from training_sessions where health_workout_id = $1`, [
        healthWorkoutId,
      ]);
      if (linked.rows.length > 0) {
        throw new RequestError(409, "This workout is already logged.", HEALTH_WORKOUT_LINKED);
      }
      const { start_date, end_date, duration_seconds } = w.rows[0];
      startedAt = start_date.toISOString();
      durationSeconds =
        healthSessionSeconds(duration_seconds, start_date, end_date, LIMITS.maxDurationSeconds) ??
        (input.kind === "timed" ? input.durationSeconds : null);
      if (input.kind === "timed" && (durationSeconds === null || durationSeconds < 1)) {
        throw new RequestError(400, "This workout has no length in Apple Health.");
      }
    }

    const values = [
      userId,
      input.kind,
      input.name,
      input.activity,
      input.templateId,
      startedAt,
      durationSeconds,
      input.notes,
      input.source,
    ];
    let id: string;
    if (existingId === null) {
      // ON CONFLICT on (user_id, client_id): a repeat of the same clientId (double tap, retry)
      // inserts nothing; return the session the first attempt saved. A concurrent first attempt
      // makes this wait for it to commit, so the follow-up select sees it.
      const r = await client.query(
        `insert into training_sessions
           (user_id, kind, name, activity, template_id, started_at, duration_seconds, notes, source, client_id,
            health_workout_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (user_id, client_id) do nothing
         returning id`,
        [...values, input.clientId, healthWorkoutId],
      );
      if (r.rows.length === 0) {
        const existing = await client.query(
          `select id from training_sessions where user_id = $1 and client_id = $2`,
          [userId, input.clientId],
        );
        const firstId: string = existing.rows[0].id;
        return { id: firstId, newPrs: await prsOfSavedSession(client, userId, firstId), duplicate: true };
      }
      id = r.rows[0].id;
    } else {
      id = existingId;
    }

    // The user's best per exercise before this save touches any sets (see the doc comment).
    const before =
      exerciseIds.length === 0
        ? new Map<string, BestRecord>()
        : await bestByExercise(client, userId, "UTC", exerciseIds, null);

    if (existingId !== null) {
      // health_workout_id (the matched Apple Health workout) and client_id are left untouched.
      await client.query(
        `update training_sessions
         set kind = $2, name = $3, activity = $4, template_id = $5, started_at = $6,
             duration_seconds = $7, notes = $8, source = $9, updated_at = now()
         where id = $10 and user_id = $1`,
        [...values, existingId],
      );
      await client.query(`delete from session_exercises where session_id = $1`, [id]);
    }

    if (input.exercises.length > 0) {
      const ex = await client.query(
        `insert into session_exercises (session_id, exercise_id, position, notes)
         select $1, x.exercise_id, x.position, x.notes
         from unnest($2::uuid[], $3::int[], $4::text[]) as x(exercise_id, position, notes)
         returning id, position`,
        [id, exerciseIds, input.exercises.map((_, i) => i), input.exercises.map((e) => e.notes)],
      );
      const idByPosition = new Map<number, string>(ex.rows.map((r) => [r.position, r.id]));
      const seIds: string[] = [];
      const setNumbers: number[] = [];
      const reps: number[] = [];
      const weights: (number | null)[] = [];
      const completed: boolean[] = [];
      input.exercises.forEach((e, i) => {
        e.sets.forEach((st, j) => {
          seIds.push(idByPosition.get(i)!);
          setNumbers.push(j + 1);
          reps.push(st.reps);
          weights.push(st.weightKg);
          completed.push(st.completed);
        });
      });
      await client.query(
        `insert into session_sets (session_exercise_id, set_number, reps, weight_kg, completed)
         select * from unnest($1::uuid[], $2::smallint[], $3::smallint[], $4::numeric[], $5::boolean[])`,
        [seIds, setNumbers, reps, weights, completed],
      );
    }

    const prev = new Map([...before].map(([exId, b]) => [exId, b.estimatedOneRepMax]));
    const newPrs = detectNewPrs(input.exercises, prev).map((p) => ({
      ...p,
      exerciseName: names.get(p.exerciseId)?.name ?? "",
    }));
    return { id, newPrs, duplicate: false };
  });
}

/**
 * The PRs a saved session set: its sets as stored against the user's best from everything else.
 * For a repeated save (same clientId — the app retries after a timeout that did go through), so it
 * gets the first save's answer, "New PR!" included.
 */
async function prsOfSavedSession(db: Db, userId: string, sessionId: string): Promise<SaveResult["newPrs"]> {
  const r = await db.query(
    `select se.exercise_id, e.name, ss.reps, ss.weight_kg::float as weight_kg, ss.completed
     from session_sets ss
     join session_exercises se on se.id = ss.session_exercise_id
     join exercises e on e.id = se.exercise_id
     where se.session_id = $1
     order by se.position, ss.set_number`,
    [sessionId],
  );
  const names = new Map<string, string>(r.rows.map((row) => [row.exercise_id, row.name]));
  if (names.size === 0) return [];
  const exercises: SessionExerciseInput[] = [...names.keys()].map((exerciseId) => ({
    exerciseId,
    notes: null,
    sets: r.rows
      .filter((row) => row.exercise_id === exerciseId)
      .map((row) => ({ reps: row.reps, weightKg: row.weight_kg, completed: row.completed })),
  }));
  const others = await bestByExercise(db, userId, "UTC", [...names.keys()], sessionId);
  const prev = new Map([...others].map(([exId, b]) => [exId, b.estimatedOneRepMax]));
  return detectNewPrs(exercises, prev).map((p) => ({ ...p, exerciseName: names.get(p.exerciseId) ?? "" }));
}

/** The session an earlier save with this clientId created, with that save's answer, or null. Lets a
 *  retry succeed even if what it referred to (its template) is gone since the first save. */
export async function findSavedSession(userId: string, clientId: string): Promise<SaveResult | null> {
  return inTransaction(async (client) => {
    await lockWorkoutWrites(client, userId);
    const r = await client.query(`select id from training_sessions where user_id = $1 and client_id = $2`, [
      userId,
      clientId,
    ]);
    if (!r.rows[0]) return null;
    const id: string = r.rows[0].id;
    return { id, newPrs: await prsOfSavedSession(client, userId, id), duplicate: true };
  });
}

export async function deleteSession(userId: string, id: string): Promise<boolean> {
  const r = await pool.query(`delete from training_sessions where id = $1 and user_id = $2`, [id, userId]);
  return (r.rowCount ?? 0) > 0;
}

const SUMMARY_SQL = `
  select s.id, s.kind, s.name, s.activity, s.template_id, s.started_at, s.duration_seconds, s.source,
         count(distinct se.id)::int as exercise_count,
         count(ss.id)::int as set_count,
         coalesce(sum(case when ss.completed then ss.reps * coalesce(ss.weight_kg, 0) end), 0)::float
           as volume_kg
  from training_sessions s
  left join session_exercises se on se.session_id = s.id
  left join session_sets ss on ss.session_exercise_id = se.id`;

export interface SessionSummary {
  id: string;
  kind: "strength" | "timed";
  name: string;
  activity: string | null;
  templateId: string | null;
  startedAt: string;
  durationSeconds: number | null;
  source: string;
  exerciseCount: number;
  setCount: number;
  volumeKg: number;
}

function toSummary(r: Record<string, unknown>): SessionSummary {
  return {
    id: r.id as string,
    kind: r.kind as "strength" | "timed",
    name: r.name as string,
    activity: (r.activity as string | null) ?? null,
    templateId: (r.template_id as string | null) ?? null,
    startedAt: (r.started_at as Date).toISOString(),
    durationSeconds: (r.duration_seconds as number | null) ?? null,
    source: r.source as string,
    exerciseCount: r.exercise_count as number,
    setCount: r.set_count as number,
    volumeKg: r.volume_kg as number,
  };
}

/** A history page cursor: the last item you have (its startedAt AND id — sessions can share a
 *  startedAt, so the id breaks the tie exactly like the sort order does). */
export interface SessionCursor {
  startedAt: string;
  id: string;
}

/** History, newest first. Pass `before` (the oldest item you have) to get the next page. */
export async function listSessions(
  userId: string,
  before: SessionCursor | null,
  limit: number,
): Promise<SessionSummary[]> {
  const r = await pool.query(
    `${SUMMARY_SQL}
     where s.user_id = $1 and ($2::timestamptz is null or (s.started_at, s.id) < ($2::timestamptz, $3::uuid))
     group by s.id
     order by s.started_at desc, s.id desc
     limit $4`,
    [userId, before?.startedAt ?? null, before?.id ?? null, limit],
  );
  return r.rows.map(toSummary);
}

export async function loadSession(userId: string, id: string) {
  const s = await pool.query(
    `select s.id, s.kind, s.name, s.activity, s.template_id, s.started_at, s.duration_seconds, s.notes,
            s.source, s.health_workout_id, w.id as linked_workout,
            w.calories::float as health_calories, w.avg_heart_rate::float as health_avg_hr,
            w.max_heart_rate::float as health_max_hr
     from training_sessions s
     left join workouts w on w.id = s.health_workout_id and w.user_id = s.user_id
     where s.id = $1 and s.user_id = $2`,
    [id, userId],
  );
  if (s.rows.length === 0) return null;
  const [ex, sets] = await Promise.all([
    pool.query(
      `select se.id, se.exercise_id, e.name, e.category, se.notes
       from session_exercises se join exercises e on e.id = se.exercise_id
       where se.session_id = $1 order by se.position`,
      [id],
    ),
    pool.query(
      `select ss.session_exercise_id, ss.reps, ss.weight_kg::float as weight_kg, ss.completed
       from session_sets ss join session_exercises se on se.id = ss.session_exercise_id
       where se.session_id = $1 order by se.position, ss.set_number`,
      [id],
    ),
  ]);
  const row = s.rows[0];
  return {
    id: row.id as string,
    kind: row.kind as "strength" | "timed",
    name: row.name as string,
    activity: row.activity as string | null,
    templateId: row.template_id as string | null,
    startedAt: (row.started_at as Date).toISOString(),
    durationSeconds: row.duration_seconds as number | null,
    notes: row.notes as string | null,
    source: row.source as string,
    healthWorkoutId: row.health_workout_id as string | null,
    // Phase 6: what the Watch recorded for a session logged from an Apple Health workout.
    health: row.linked_workout
      ? {
          calories: (row.health_calories as number | null) ?? null,
          avgHeartRate: (row.health_avg_hr as number | null) ?? null,
          maxHeartRate: (row.health_max_hr as number | null) ?? null,
        }
      : null,
    exercises: ex.rows.map((e) => ({
      exerciseId: e.exercise_id as string,
      name: e.name as string,
      category: e.category as string,
      notes: e.notes as string | null,
      sets: sets.rows
        .filter((st) => st.session_exercise_id === e.id)
        .map((st) => ({
          reps: st.reps as number,
          weightKg: st.weight_kg as number | null,
          completed: st.completed,
        })),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Personal records
// ---------------------------------------------------------------------------------------------

export interface BestRecord {
  exerciseId: string;
  exerciseName: string;
  category: string;
  weightKg: number;
  reps: number;
  estimatedOneRepMax: number;
  achievedOn: string;
  sessionId: string | null;
  recordId: string | null;
  heaviestKg: number;
}

/**
 * The best lift per exercise (highest estimated 1RM; a tie goes to the heavier, then the earlier
 * lift) across logged sets and PRs entered by hand, plus the heaviest weight ever lifted.
 * `exerciseIds` null = every exercise. `excludeSessionId` leaves out one session (PR detection).
 * `tz` sets the calendar day reported for a session's lift.
 */
export async function bestByExercise(
  db: Db,
  userId: string,
  tz: string,
  exerciseIds: string[] | null,
  excludeSessionId: string | null,
): Promise<Map<string, BestRecord>> {
  const r = await db.query(
    `with candidates as (
       select se.exercise_id, ss.weight_kg::float as weight_kg, ss.reps::int as reps,
              (s.started_at at time zone $2)::date as achieved_on, s.id as session_id,
              null::uuid as record_id
       from session_sets ss
       join session_exercises se on se.id = ss.session_exercise_id
       join training_sessions s on s.id = se.session_id
       where s.user_id = $1 and ss.completed and ss.weight_kg > 0 and ss.reps >= 1
         and ($3::uuid[] is null or se.exercise_id = any($3::uuid[]))
         and ($4::uuid is null or s.id <> $4)
       union all
       select pr.exercise_id, pr.weight_kg::float, pr.reps::int, pr.achieved_on, null::uuid, pr.id
       from personal_records pr
       where pr.user_id = $1 and ($3::uuid[] is null or pr.exercise_id = any($3::uuid[]))
     ), scored as (
       select c.*, ${E1RM_SQL("c.weight_kg", "c.reps")}::float as e1rm,
              max(c.weight_kg) over (partition by c.exercise_id) as heaviest_kg
       from candidates c
     )
     select distinct on (sc.exercise_id) sc.exercise_id, e.name as exercise_name, e.category,
            sc.weight_kg, sc.reps, sc.e1rm, sc.achieved_on, sc.session_id, sc.record_id, sc.heaviest_kg
     from scored sc join exercises e on e.id = sc.exercise_id
     order by sc.exercise_id, sc.e1rm desc, sc.weight_kg desc, sc.achieved_on asc`,
    [userId, tz, exerciseIds, excludeSessionId],
  );
  return new Map(
    r.rows.map((row) => [
      row.exercise_id as string,
      {
        exerciseId: row.exercise_id,
        exerciseName: row.exercise_name,
        category: row.category,
        weightKg: row.weight_kg,
        reps: row.reps,
        estimatedOneRepMax: row.e1rm,
        achievedOn: row.achieved_on,
        sessionId: row.session_id,
        recordId: row.record_id,
        heaviestKg: row.heaviest_kg,
      },
    ]),
  );
}

/** Save once per attempt, even if the reply was lost or the exercise was archived after the save. */
export async function savePersonalRecord(userId: string, input: PersonalRecordInput) {
  return inTransaction(async (client) => {
    await lockWorkoutWrites(client, userId);
    await assertWorkoutWriteVersion(client, userId, input.writeVersion);
    if (input.clientId !== null) {
      const existing = await client.query<{ id: string }>(
        `select id from personal_records where user_id = $1 and client_id = $2`,
        [userId, input.clientId],
      );
      if (existing.rows[0]) return { id: existing.rows[0].id, duplicate: true };
    }

    await assertExercisesUsable(client, userId, [input.exerciseId]);
    const result = await client.query<{ id: string }>(
      `insert into personal_records (user_id, exercise_id, weight_kg, reps, achieved_on, notes, client_id)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [userId, input.exerciseId, input.weightKg, input.reps, input.achievedOn, input.notes, input.clientId],
    );
    return { id: result.rows[0].id, duplicate: false };
  });
}

export type ManualRecordCursor = { achievedOn: string; id: string };

/** Manual entries have their own pages, independent of the capped workout chart. */
export async function listManualRecords(
  userId: string,
  exerciseId: string,
  before: ManualRecordCursor | null,
) {
  const limit = 30;
  const result = await pool.query<
    ManualRecordCursor & {
      weightKg: number;
      reps: number;
      estimatedOneRepMax: number;
      notes: string | null;
    }
  >(
    `select id, achieved_on as "achievedOn", weight_kg::float as "weightKg", reps, notes,
            ${E1RM_SQL("weight_kg", "reps")}::float as "estimatedOneRepMax"
     from personal_records
     where user_id = $1 and exercise_id = $2
       and ($3::date is null or (achieved_on, id) < ($3::date, $4::uuid))
     order by achieved_on desc, id desc limit $5`,
    [userId, exerciseId, before?.achievedOn ?? null, before?.id ?? null, limit + 1],
  );
  const entries = result.rows.slice(0, limit);
  const last = entries.at(-1);
  const next = result.rows.length > limit && last ? { achievedOn: last.achievedOn, id: last.id } : null;
  return { entries, next };
}

/** Chart points for one exercise, oldest first: per session, its best estimated 1RM and top
 *  weight; plus each PR entered by hand (with its reps). Capped at the NEWEST 1000 points. */
export async function prHistory(userId: string, tz: string, exerciseId: string) {
  const r = await pool.query(
    `select * from (
       select s.id as session_id, null::uuid as record_id,
              (s.started_at at time zone $3)::date as date, s.started_at as sort_at,
              max(${E1RM_SQL("ss.weight_kg", "ss.reps")})::float as e1rm,
              max(ss.weight_kg)::float as top_weight_kg, null::int as reps
       from session_sets ss
       join session_exercises se on se.id = ss.session_exercise_id
       join training_sessions s on s.id = se.session_id
       where s.user_id = $1 and se.exercise_id = $2 and ss.completed and ss.weight_kg > 0 and ss.reps >= 1
       group by s.id
       union all
       select null::uuid, pr.id, pr.achieved_on, pr.achieved_on::timestamp at time zone 'UTC',
              ${E1RM_SQL("pr.weight_kg", "pr.reps")}::float, pr.weight_kg::float, pr.reps
       from personal_records pr
       where pr.user_id = $1 and pr.exercise_id = $2
     ) h
     order by h.date desc, h.sort_at desc
     limit 1000`,
    [userId, exerciseId, tz],
  );
  // Picked newest-first so the cap drops the oldest points; returned oldest-first for the chart.
  return r.rows.reverse().map((row) => ({
    date: row.date as string,
    estimatedOneRepMax: row.e1rm as number,
    topWeightKg: row.top_weight_kg as number,
    // Only for a PR entered by hand; a session point is the best of several sets.
    reps: row.reps as number | null,
    sessionId: row.session_id as string | null,
    recordId: row.record_id as string | null,
  }));
}

/** Turns a RequestError (or a Postgres unique violation) into a 4xx response. Returns false for
 *  anything else, which the caller rethrows to the global error handler (500). */
export function sendRequestError(
  res: { status: (code: number) => { json: (body: unknown) => unknown } },
  err: unknown,
  conflictMessage = "That already exists.",
): boolean {
  if (err instanceof RequestError) {
    res.status(err.status).json(err.code ? { error: err.message, code: err.code } : { error: err.message });
    return true;
  }
  if ((err as { code?: string } | null)?.code === "23505") {
    res.status(409).json({ error: conflictMessage });
    return true;
  }
  return false;
}

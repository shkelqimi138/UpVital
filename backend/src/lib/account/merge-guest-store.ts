// Moves a guest's (anonymous account's) gym data into the account it has just logged in to, when
// the guest's email or Apple ID already had an account (Phase 4b), or deletes the guest instead.
// Used by POST /account/merge-guest and GET /account/has-data in routes/account.ts. Health data
// never needs moving: guests can't upload it.
import type { PoolClient } from "pg";
import { pool } from "../../db";
import { lockWorkoutWrites, RequestError, workoutWriteVersion } from "../training/training-store";

type Db = Pick<PoolClient, "query">;

export type MergeCounts = {
  exercises: number;
  templates: number;
  sessions: number;
  records: number;
  weights: number;
};

/** The guest's profile before the merge, so the app can ask which values to keep. */
export type GuestProfile = { heightCm: number | null; birthdate: string | null };

/** What the app needs to finish on the phone. Also stored as a receipt for retries. */
export type MergeReceipt = {
  exerciseMap: Record<string, string>;
  guestProfile: GuestProfile;
  /** Stamped on the guest's queued workouts so they upload as the account's current data. */
  accountWriteVersion: number;
  /** Queued workouts pinned to an older guest version were wiped on the server: dropped. */
  guestWriteVersion: number;
};

/** Whether the user saved anything: gym data, manual weigh-ins, or a height or birthdate. */
export async function hasSavedData(db: Db, userId: string): Promise<boolean> {
  const { rows } = await db.query(
    `select exists (select 1 from training_sessions where user_id = $1)
         or exists (select 1 from workout_templates where user_id = $1)
         or exists (select 1 from exercises where user_id = $1)
         or exists (select 1 from personal_records where user_id = $1)
         or exists (select 1 from raw_health_samples where user_id = $1 and data_source = 'manual')
         or exists (select 1 from profiles where id = $1
                      and (height_cm is not null or birthdate is not null))
       as has_data`,
    [userId],
  );
  return rows[0]?.has_data === true;
}

/** The receipt of an earlier merge of this guest into this account, if any. */
export async function findMergeReceipt(guestId: string, accountId: string): Promise<MergeReceipt | null> {
  const { rows } = await pool.query(
    `select exercise_map, guest_profile, account_write_version, guest_write_version
     from guest_merges where guest_id = $1 and account_id = $2`,
    [guestId, accountId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    exerciseMap: row.exercise_map,
    guestProfile: row.guest_profile,
    accountWriteVersion: row.account_write_version,
    guestWriteVersion: row.guest_write_version,
  };
}

// A guest's custom exercise with the same name (any case) as one of the account's active ones.
const SAME_NAME = `
  with same as (
    select g.id as guest_exercise, a.id as account_exercise
    from exercises g
    join exercises a on a.user_id = $2 and not a.archived and lower(a.name) = lower(g.name)
    where g.user_id = $1 and not g.archived
  )`;

export type MergeOutcome =
  | { kind: "gone" }
  | { kind: "kept"; hasData: true }
  | { kind: "discarded" }
  | { kind: "merged"; counts: MergeCounts; receipt: MergeReceipt };

/**
 * One transaction (the caller's): locks both users' workout writes and the guest's auth row,
 * checks it's still a guest, then either deletes it ("discard"; with `onlyIfEmpty`, only when it
 * has no data) or moves its data into the account, stores a receipt and deletes it. Workout saves
 * for the guest wait for the lock and then fail, so nothing can land on the guest after the move.
 */
export async function mergeOrDiscardGuest(
  client: PoolClient,
  guestId: string,
  accountId: string,
  mode: { discard: boolean; onlyIfEmpty: boolean },
): Promise<MergeOutcome> {
  // Same lock as every workout write, taken in a fixed order so two merges can't deadlock.
  for (const id of [guestId, accountId].sort()) await lockWorkoutWrites(client, id);
  const guest = await client.query(`select is_anonymous from auth.users where id = $1 for update`, [guestId]);
  if (!guest.rowCount) return { kind: "gone" };
  // It confirmed an email meanwhile: it's a real account now and must not be touched.
  if (guest.rows[0].is_anonymous !== true) {
    throw new RequestError(409, "Only a guest can be moved into this account.", "not_a_guest");
  }

  if (mode.discard) {
    if (mode.onlyIfEmpty && (await hasSavedData(client, guestId))) return { kind: "kept", hasData: true };
    await client.query(`delete from auth.users where id = $1`, [guestId]);
    return { kind: "discarded" };
  }

  const { counts, receipt } = await moveGuestData(client, guestId, accountId);
  await client.query(
    `insert into guest_merges
       (guest_id, account_id, exercise_map, guest_profile, account_write_version, guest_write_version)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (guest_id) do nothing`,
    [
      guestId,
      accountId,
      JSON.stringify(receipt.exerciseMap),
      JSON.stringify(receipt.guestProfile),
      receipt.accountWriteVersion,
      receipt.guestWriteVersion,
    ],
  );
  // Everything left (profile, push tokens…) cascades from auth.users.
  await client.query(`delete from auth.users where id = $1`, [guestId]);
  return { kind: "merged", counts, receipt };
}

/**
 * Moves custom exercises (merged by name), templates (after the account's own), sessions with
 * their exercises and sets, hand-entered PRs and manual weigh-ins. Rows the account already has
 * (same client_id or weigh-in id) are dropped.
 */
async function moveGuestData(
  client: PoolClient,
  guestId: string,
  accountId: string,
): Promise<{ counts: MergeCounts; receipt: MergeReceipt }> {
  const ids = [guestId, accountId];

  const profile = await client.query(
    `select height_cm, to_char(birthdate, 'YYYY-MM-DD') as birthdate from profiles where id = $1`,
    [guestId],
  );
  const guestProfile: GuestProfile = {
    heightCm: profile.rows[0]?.height_cm ?? null,
    birthdate: profile.rows[0]?.birthdate ?? null,
  };
  const accountWriteVersion = await workoutWriteVersion(client, accountId);
  const guestWriteVersion = await workoutWriteVersion(client, guestId);

  // 1. Same-name exercises: point the guest's templates, sessions and PRs at the account's copy.
  // The app gets the old -> new ids too, to fix workouts still queued on the phone.
  const same = await client.query<{ guest_exercise: string; account_exercise: string }>(
    `${SAME_NAME} select guest_exercise, account_exercise from same`,
    ids,
  );
  const exerciseMap = Object.fromEntries(same.rows.map((r) => [r.guest_exercise, r.account_exercise]));
  for (const table of ["template_exercises", "session_exercises", "personal_records"]) {
    await client.query(
      `${SAME_NAME}
       update ${table} t set exercise_id = same.account_exercise
       from same where t.exercise_id = same.guest_exercise`,
      ids,
    );
  }
  await client.query(`${SAME_NAME} delete from exercises where id in (select guest_exercise from same)`, ids);
  const exercises = await client.query(
    `update exercises set user_id = $2, updated_at = now() where user_id = $1`,
    ids,
  );

  // 2. Templates go after the account's own, in the guest's order.
  const templates = await client.query(
    `update workout_templates
     set user_id = $2, updated_at = now(),
         position = position + coalesce((select max(position) + 1 from workout_templates where user_id = $2), 0)
     where user_id = $1`,
    ids,
  );

  // 3. Sessions (their exercises and sets follow) and hand-entered PRs; skip ones already there.
  for (const table of ["training_sessions", "personal_records"]) {
    await client.query(
      `delete from ${table} g
       where g.user_id = $1 and g.client_id is not null
         and exists (select 1 from ${table} a where a.user_id = $2 and a.client_id = g.client_id)`,
      ids,
    );
  }
  const sessions = await client.query(`update training_sessions set user_id = $2 where user_id = $1`, ids);
  const records = await client.query(`update personal_records set user_id = $2 where user_id = $1`, ids);

  // 4. Manual weigh-ins (the only health samples a guest can have).
  await client.query(
    `delete from raw_health_samples g
     where g.user_id = $1 and g.data_source = 'manual'
       and exists (select 1 from raw_health_samples a
                   where a.user_id = $2 and a.data_source = 'manual' and a.source_uuid = g.source_uuid)`,
    ids,
  );
  const weights = await client.query(
    `update raw_health_samples set user_id = $2 where user_id = $1 and data_source = 'manual'`,
    ids,
  );

  return {
    counts: {
      exercises: exercises.rowCount ?? 0,
      templates: templates.rowCount ?? 0,
      sessions: sessions.rowCount ?? 0,
      records: records.rowCount ?? 0,
      weights: weights.rowCount ?? 0,
    },
    receipt: { exerciseMap, guestProfile, accountWriteVersion, guestWriteVersion },
  };
}

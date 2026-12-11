// Daily removal of anonymous accounts idle for six calendar months. Their app data cascades
// from auth.users. The scheduler in src/index.ts runs this once a day.
import { pool } from "../../db";
import { GUEST_IDLE_MONTHS } from "./guest";
import { inTransaction, lockWorkoutWrites } from "../training/training-store";

const BATCH = 200;

// PostgreSQL clamps month-end dates when adding a calendar interval. Use UTC for a stable
// expiry time regardless of the database timezone. Both selection and deletion use this rule.
const IDLE_GUEST = `
  u.is_anonymous
  and (
    greatest(
      u.created_at,
      u.last_sign_in_at,
      (select max(s.updated_at) from auth.sessions s where s.user_id = u.id),
      (select max(greatest(t.created_at, t.updated_at)) from training_sessions t where t.user_id = u.id)
    ) at time zone 'UTC'
  ) + make_interval(months => $2) <= ($1::timestamptz at time zone 'UTC')`;

const IDLE_GUESTS_SQL = `
  select u.id
  from auth.users u
  where ${IDLE_GUEST}
  order by u.created_at
  limit $3`;

async function deleteIfStillIdle(id: string, now: Date): Promise<boolean> {
  return inTransaction(async (client) => {
    await lockWorkoutWrites(client, id);
    const { rowCount } = await client.query(
      `select 1 from auth.users where id = $1 and is_anonymous for update nowait`,
      [id],
    );
    if (!rowCount) return false;

    // A refresh can update a session without touching its user row. Skip busy rows so cleanup
    // cannot race a refresh or deadlock with an auth transaction holding the session first.
    await client.query(`select 1 from auth.sessions where user_id = $1 for update nowait`, [id]);

    const result = await client.query(`delete from auth.users u where u.id = $3 and ${IDLE_GUEST}`, [
      now,
      GUEST_IDLE_MONTHS,
      id,
    ]);
    return result.rowCount === 1;
  });
}

export async function deleteIdleGuests(now = new Date()): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(IDLE_GUESTS_SQL, [now, GUEST_IDLE_MONTHS, BATCH]);
  let deleted = 0;
  for (const { id } of rows) {
    try {
      if (await deleteIfStillIdle(id, now)) deleted++;
    } catch (error) {
      // An active auth transaction is already using this account. Consider it on the next run.
      if ((error as { code?: string }).code !== "55P03") {
        console.error("[guests] could not delete an idle guest:", error);
      }
    }
  }
  if (deleted)
    console.log(`[guests] deleted ${deleted} guest account(s) idle for ${GUEST_IDLE_MONTHS}+ months`);
  // Merge receipts (routes/account.ts) only matter for a retry right after a merge.
  await pool
    .query(`delete from guest_merges where created_at < now() - interval '30 days'`)
    .catch((error) => console.error("[guests] could not clear old merge receipts:", error));
  return deleted;
}

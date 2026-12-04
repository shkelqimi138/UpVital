// Database access for body weight logged by hand (POST /weight in routes/weight.ts). Takes the
// database as an argument, so weight-store.test.ts runs it without Postgres.
import type { PoolClient } from "pg";

export type Db = Pick<PoolClient, "query">;

export type LogWeightResult = { status: 201 | 200; id: string } | { status: 409 };

/**
 * Logs a weight by hand. The app's clientId goes in source_uuid, so a retry of a save that already
 * went through (its answer lost to a timeout) hits the unique key: that returns the first entry
 * with 200 instead of adding a copy. 409 if a manual entry of another kind has that id.
 */
export async function logManualWeight(
  db: Db,
  userId: string,
  input: { weightKg: number; date: string; clientId: string | null },
): Promise<LogWeightResult> {
  const inserted = await db.query(
    `insert into raw_health_samples (user_id, data_source, sample_type, value, unit, start_date, end_date, source_uuid)
     values ($1, 'manual', 'weight', $2, 'kg', $3, $3, coalesce($4, gen_random_uuid()::text))
     on conflict (user_id, data_source, source_uuid) do nothing
     returning id`,
    [userId, input.weightKg, input.date, input.clientId],
  );
  if (inserted.rows.length > 0) return { status: 201, id: inserted.rows[0].id };
  const existing = await db.query(
    `select id from raw_health_samples
     where user_id = $1 and data_source = 'manual' and sample_type = 'weight' and source_uuid = $2`,
    [userId, input.clientId],
  );
  if (existing.rows.length === 0) return { status: 409 };
  return { status: 200, id: existing.rows[0].id };
}

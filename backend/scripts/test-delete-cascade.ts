import "dotenv/config";
import { pool } from "../src/db";
import { supabaseAdmin } from "../src/supabase";

// One-shot test of DELETE /account's core mechanism: creates a disposable user via the
// admin API, inserts a row into every user-data table, deletes the auth user, and verifies
// every row cascaded away. Never touches any real account.
const THROWAWAY_EMAIL = "delete-cascade-test@upvital-throwaway.invalid";

const TABLES = [
  "profiles",
  "raw_health_samples",
  "workouts",
  "daily_metrics",
  "daily_insights",
  "push_tokens",
  "exercises",
  "workout_templates",
  "training_sessions",
  "personal_records",
];

async function countRows(userId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of TABLES) {
    const col = table === "profiles" ? "id" : "user_id";
    const r = await pool.query(`select count(*)::int as n from ${table} where ${col} = $1`, [userId]);
    counts[table] = r.rows[0].n;
  }
  return counts;
}

async function main() {
  // Clean up any leftover from a previous crashed run
  const { data: existing } = await supabaseAdmin.auth.admin.listUsers();
  const leftover = existing.users.find((u) => u.email === THROWAWAY_EMAIL);
  if (leftover) await supabaseAdmin.auth.admin.deleteUser(leftover.id);

  const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
    email: THROWAWAY_EMAIL,
    email_confirm: true,
  });
  if (createError || !created.user) throw createError ?? new Error("createUser returned no user");
  const userId = created.user.id;
  console.log("1. Created throwaway user:", userId);

  await pool.query(`insert into profiles (id, birthdate) values ($1, '1990-01-01')`, [userId]);
  await pool.query(
    `insert into raw_health_samples (user_id, data_source, sample_type, value, unit, start_date, end_date, source_uuid)
     values ($1, 'manual', 'weight', 80, 'kg', now(), now(), gen_random_uuid()::text)`,
    [userId],
  );
  const healthWorkout = await pool.query(
    `insert into workouts (user_id, data_source, workout_type, start_date, end_date, duration_seconds, source_uuid)
     values ($1, 'healthkit', 'Running', now(), now(), 1800, gen_random_uuid()::text)
     returning id`,
    [userId],
  );
  await pool.query(`insert into daily_metrics (user_id, date, daily_score) values ($1, current_date, 75)`, [
    userId,
  ]);
  await pool.query(
    `insert into daily_insights (user_id, date, content) values ($1, current_date, 'test insight')`,
    [userId],
  );
  await pool.query(
    `insert into push_tokens (user_id, token) values ($1, 'ExponentPushToken[cascade-test]')`,
    [userId],
  );

  // Gym tracking: a custom exercise used by a template, a session (with a set) and a manual PR,
  // so the delete also proves the exercise can cascade away while those rows still point at it.
  // The session also links to the template and to the Apple Health workout, so the two
  // ON DELETE SET NULL paths run inside the same cascade.
  const ex = await pool.query(
    `insert into exercises (user_id, name, category) values ($1, 'Cascade Curl', 'Arms') returning id`,
    [userId],
  );
  const exerciseId = ex.rows[0].id;
  const tpl = await pool.query(
    `insert into workout_templates (user_id, name) values ($1, 'Cascade Template') returning id`,
    [userId],
  );
  await pool.query(`insert into template_exercises (template_id, exercise_id, position) values ($1, $2, 0)`, [
    tpl.rows[0].id,
    exerciseId,
  ]);
  const sess = await pool.query(
    `insert into training_sessions (user_id, kind, name, started_at, template_id, health_workout_id)
     values ($1, 'strength', 'Cascade', now(), $2, $3)
     returning id`,
    [userId, tpl.rows[0].id, healthWorkout.rows[0].id],
  );
  const se = await pool.query(
    `insert into session_exercises (session_id, exercise_id, position) values ($1, $2, 0) returning id`,
    [sess.rows[0].id, exerciseId],
  );
  await pool.query(
    `insert into session_sets (session_exercise_id, set_number, reps, weight_kg) values ($1, 1, 10, 20)`,
    [se.rows[0].id],
  );
  await pool.query(
    `insert into personal_records (user_id, exercise_id, weight_kg, achieved_on) values ($1, $2, 25, current_date)`,
    [userId, exerciseId],
  );

  const before = await countRows(userId);
  console.log("2. Rows inserted:", before);
  const allPresent = Object.values(before).every((n) => n === 1);
  if (!allPresent) throw new Error("Setup failed — expected 1 row in every table");

  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (deleteError) throw deleteError;
  console.log("3. Deleted auth user");

  const after = await countRows(userId);
  console.log("4. Rows remaining after delete:", after);
  const allGone = Object.values(after).every((n) => n === 0);

  console.log(
    allGone ? "\nPASS: every table cascaded to zero rows." : "\nFAIL: some rows survived the delete!",
  );
  process.exit(allGone ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// API route for exporting all of a user's data as JSON (GET /export)
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";

const router = Router();

router.get("/export", requireAuth, async (req, res) => {
  const userId = req.userId;
  const [
    profile,
    dailyMetrics,
    rawSamples,
    workouts,
    insights,
    trainingSessions,
    personalRecords,
    templates,
    customExercises,
    guestMerges,
  ] = await Promise.all([
    // Every profile field, so "Export my data" really is all of it (GDPR access / portability).
    pool.query(
      `select display_name, birthdate, timezone, height_cm, weight_goal_kg::float, weight_goal_target_date,
              step_goal, sleep_goal_hours::float, active_calorie_goal, notifications_enabled,
              ai_consent, ai_consent_updated_at, insight_hour, health_profile_answers, created_at
       from profiles where id = $1`,
      [userId],
    ),
    pool.query(
      `select date, recovery_score::float, sleep_score::float, stress_score::float, daily_score::float, biological_age::float
       from daily_metrics where user_id = $1 order by date`,
      [userId],
    ),
    pool.query(
      `select data_source, sample_type, value::float, unit, start_date, end_date, weight_hidden
       from raw_health_samples where user_id = $1 order by start_date`,
      [userId],
    ),
    pool.query(
      `select id, workout_type, start_date, end_date, duration_seconds::float, calories::float,
              avg_heart_rate::float, max_heart_rate::float, raw_data, session_prompt_dismissed_at
       from workouts where user_id = $1 order by start_date`,
      [userId],
    ),
    pool.query(`select date, content from daily_insights where user_id = $1 order by date`, [userId]),
    // Gym tracking: each logged session with its exercises and sets.
    pool.query(
      `select s.kind, s.name, s.activity, s.started_at, s.duration_seconds, s.notes, s.source,
              s.health_workout_id,
              coalesce((
                select json_agg(json_build_object(
                         'exercise', e.name, 'notes', se.notes,
                         'sets', (select coalesce(json_agg(json_build_object(
                                    'reps', ss.reps, 'weightKg', ss.weight_kg, 'completed', ss.completed)
                                    order by ss.set_number), '[]'::json)
                                  from session_sets ss where ss.session_exercise_id = se.id))
                       order by se.position)
                from session_exercises se join exercises e on e.id = se.exercise_id
                where se.session_id = s.id), '[]'::json) as exercises
       from training_sessions s where s.user_id = $1 order by s.started_at`,
      [userId],
    ),
    pool.query(
      `select e.name as exercise, pr.weight_kg::float, pr.reps, pr.achieved_on, pr.notes
       from personal_records pr join exercises e on e.id = pr.exercise_id
       where pr.user_id = $1 order by pr.achieved_on`,
      [userId],
    ),
    pool.query(
      `select t.name, t.kind, t.activity, t.description, t.default_duration_minutes, t.weekdays,
              coalesce((
                select json_agg(json_build_object(
                         'exercise', e.name, 'sets', te.sets, 'reps', te.reps, 'weightKg', te.weight_kg)
                       order by te.position)
                from template_exercises te join exercises e on e.id = te.exercise_id
                where te.template_id = t.id), '[]'::json) as exercises
       from workout_templates t where t.user_id = $1 order by t.position`,
      [userId],
    ),
    pool.query(
      `select name, category, muscle, equipment, instructions, archived, created_at
       from exercises where user_id = $1 order by name`,
      [userId],
    ),
    // Records of guests moved into this account (kept ~30 days so an interrupted move can finish).
    pool.query(
      `select guest_id, exercise_map, guest_profile, created_at
       from guest_merges where account_id = $1 order by created_at`,
      [userId],
    ),
  ]);

  res.setHeader("Content-Disposition", 'attachment; filename="upvital-export.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    profile: profile.rows[0] ?? null,
    dailyMetrics: dailyMetrics.rows,
    rawHealthSamples: rawSamples.rows,
    workouts: workouts.rows,
    dailyInsights: insights.rows,
    trainingSessions: trainingSessions.rows,
    personalRecords: personalRecords.rows,
    workoutTemplates: templates.rows,
    customExercises: customExercises.rows,
    guestMerges: guestMerges.rows,
  });
});

export default router;

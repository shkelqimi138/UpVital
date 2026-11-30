// API route for the Today screen (GET /today): the templates planned for today's weekday, what's
// already logged today, how many sessions this week, and the last session. Days and weeks are the
// user's local calendar (profile timezone); weeks start on Monday.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { getUserTimezone } from "../lib/timezone";
import { listSessions } from "../lib/training-store";

const router = Router();

router.get("/today", requireAuth, async (req, res) => {
  const userId = req.userId!;
  const tz = await getUserTimezone(userId);
  const day = await pool.query(
    `select (now() at time zone $1)::date as today,
            extract(isodow from now() at time zone $1)::int as weekday,
            date_trunc('week', now() at time zone $1)::date as week_start`,
    [tz],
  );
  const { today, weekday, week_start: weekStart } = day.rows[0];

  const [suggested, todays, week, last] = await Promise.all([
    pool.query(
      `select id, name, kind, activity, default_duration_minutes
       from workout_templates
       where user_id = $1 and $2::smallint = any(weekdays)
       order by position, created_at`,
      [userId, weekday],
    ),
    pool.query(
      `select id, name, kind, activity, template_id, started_at, duration_seconds
       from training_sessions
       where user_id = $1 and (started_at at time zone $2)::date = $3::date
       order by started_at`,
      [userId, tz, today],
    ),
    pool.query(
      `select count(*)::int as n from training_sessions
       where user_id = $1 and (started_at at time zone $2)::date >= $3::date`,
      [userId, tz, weekStart],
    ),
    listSessions(userId, null, 1),
  ]);

  res.json({
    date: today,
    weekday,
    suggested: suggested.rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      activity: r.activity,
      defaultDurationMinutes: r.default_duration_minutes,
    })),
    doneToday: todays.rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      activity: r.activity,
      // Lets the app tick off a suggested template even after it's been renamed.
      templateId: r.template_id,
      startedAt: (r.started_at as Date).toISOString(),
      durationSeconds: r.duration_seconds,
    })),
    sessionsThisWeek: week.rows[0].n,
    lastSession: last[0] ?? null,
  });
});

export default router;

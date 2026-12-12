// API route for the Today screen (GET /today): the templates planned for today's weekday, what's
// already logged today, how many sessions this week, the last session, and recent Apple Health
// workouts to log (Phase 6, `fromHealth`). Days and weeks are the user's local calendar (profile
// timezone); weeks start on Monday.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { getUserTimezone } from "../lib/timezone";
import { listScheduledTemplates, listSessions, templateDrafts } from "../lib/training/training-store";
import {
  buildFromHealth,
  type CandidateWorkout,
  type FromHealthItem,
  type ScheduledTemplate,
} from "../lib/health-match";

const router = Router();

/** Days back (today included) that a Health workout can still be offered on Today. */
const FROM_HEALTH_DAYS = 3;

/** Phase 6: recent Apple Health strength / timed workouts not yet logged, dismissed or covered by a
 *  logged session, each with the template planned for its weekday (rules in lib/health-match.ts). */
async function fromHealth(userId: string, tz: string, today: string): Promise<FromHealthItem[]> {
  const [workouts, sessions] = await Promise.all([
    pool.query(
      `select w.id, w.workout_type, w.start_date, w.end_date,
              w.duration_seconds::float as duration_seconds, w.calories::float as calories,
              w.avg_heart_rate::float as avg_heart_rate,
              extract(isodow from w.start_date at time zone $2)::int as weekday
       from workouts w
       where w.user_id = $1 and w.session_prompt_dismissed_at is null
         -- A plain time bound first (a little wider than the window) keeps this to recent rows;
         -- the local-date test below is the exact window.
         and w.start_date >= now() - make_interval(days => $4::int + 1)
         and (w.start_date at time zone $2)::date between $3::date - $4::int + 1 and $3::date
         and not exists (select 1 from training_sessions s where s.health_workout_id = w.id)
       order by w.start_date desc
       limit 1000`,
      [userId, tz, today, FROM_HEALTH_DAYS],
    ),
    pool.query(
      `select started_at, duration_seconds from training_sessions
       where user_id = $1 and started_at >= now() - make_interval(days => $2::int + 2)`,
      [userId, FROM_HEALTH_DAYS],
    ),
  ]);
  if (workouts.rows.length === 0) return [];
  const candidates: CandidateWorkout[] = workouts.rows.map((r) => ({
    id: r.id,
    workoutType: r.workout_type,
    startDate: r.start_date,
    endDate: r.end_date,
    durationSeconds: r.duration_seconds,
    calories: r.calories,
    avgHeartRate: r.avg_heart_rate,
    weekday: r.weekday,
  }));
  const weekdays = [...new Set(candidates.map((c) => c.weekday))];
  const templatesByWeekday = new Map<number, ScheduledTemplate[]>(
    await Promise.all(
      weekdays.map(
        async (day) =>
          [
            day,
            (await listScheduledTemplates(userId, day)).map(({ id, name, kind, activity }) => ({
              id,
              name,
              kind,
              activity,
            })),
          ] as const,
      ),
    ),
  );
  return buildFromHealth(
    candidates,
    sessions.rows.map((r) => ({ startedAt: r.started_at, durationSeconds: r.duration_seconds })),
    templatesByWeekday,
  );
}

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

  const [suggested, todays, week, last, healthItems] = await Promise.all([
    listScheduledTemplates(userId, weekday).then(async (templates) => {
      const drafts = await templateDrafts(userId, templates);
      return templates.map(({ id, name, kind, activity, defaultDurationMinutes }, i) => ({
        id,
        name,
        kind,
        activity,
        defaultDurationMinutes,
        draft: drafts[i],
      }));
    }),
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
    // Guests can't connect Apple Health, so they have nothing to offer.
    req.isGuest ? Promise.resolve([]) : fromHealth(userId, tz, today),
  ]);

  res.json({
    date: today,
    weekday,
    suggested,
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
    fromHealth: healthItems,
  });
});

export default router;

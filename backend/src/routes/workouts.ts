import { Router } from "express";
import { pool } from "../db";
import { requireAccount } from "../middleware/auth";
import { isUuid, isYmd } from "../lib/validate";
import { HEALTH_WORKOUT_NOT_FOUND } from "../lib/training/training-store";
import { getUserTimezone } from "../lib/timezone";

const router = Router();

// Single list endpoint carries everything a detail screen needs (including the
// full HealthKit raw_data payload) — avoids a separate per-workout round trip.
// ?date=YYYY-MM-DD scopes to workouts starting that day (used by the Dashboard's
// Activities section); omit for the full history (used by the Workouts tab).
router.get("/workouts", requireAccount, async (req, res) => {
  const { date } = req.query;
  if (typeof date === "string" && !isYmd(date)) {
    res.status(400).json({ error: "date must be YYYY-MM-DD." });
    return;
  }
  const hasDate = typeof date === "string";
  // Scope "that day" to the user's local calendar day (see lib/timezone) so a late-evening
  // workout lands on the day they'd expect, matching the Dashboard's scores.
  const tz = hasDate ? await getUserTimezone(req.userId!) : "UTC";
  const dateFilter = hasDate ? "and (start_date at time zone $3)::date = $2::date" : "";
  const params = hasDate ? [req.userId, date, tz] : [req.userId];

  const result = await pool.query(
    `select id, workout_type, start_date, end_date,
            duration_seconds::float as duration_seconds,
            calories::float as calories,
            avg_heart_rate::float as avg_heart_rate,
            max_heart_rate::float as max_heart_rate,
            raw_data
     from workouts
     where user_id = $1 ${dateFilter}
     order by start_date desc`,
    params,
  );
  res.json({ workouts: result.rows });
});

// Phase 6: Dismiss on Today's "Log this workout?" card. Hides that Health workout from the card for
// good; the workout itself stays. Idempotent.
router.post("/workouts/:id/dismiss", requireAccount, async (req, res) => {
  const notFound = { error: "That Apple Health workout wasn't found.", code: HEALTH_WORKOUT_NOT_FOUND };
  if (!isUuid(req.params.id)) {
    res.status(404).json(notFound);
    return;
  }
  const result = await pool.query(
    `update workouts set session_prompt_dismissed_at = coalesce(session_prompt_dismissed_at, now())
     where id = $1 and user_id = $2`,
    [req.params.id, req.userId],
  );
  if (!result.rowCount) {
    res.status(404).json(notFound);
    return;
  }
  res.sendStatus(204);
});

export default router;

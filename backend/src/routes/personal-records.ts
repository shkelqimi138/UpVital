// API routes for PRs. PRs from logged sessions are computed from the sets (never stored), so they
// follow edits and deletes; PRs entered by hand live in personal_records.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { getUserTimezone } from "../lib/timezone";
import { parsePersonalRecordInput } from "../lib/training";
import { bestByExercise, prHistory, usableExercises } from "../lib/training-store";

const router = Router();

// Best lift per exercise (highest estimated 1-rep max) plus the heaviest weight ever lifted.
router.get("/personal-records", requireAuth, async (req, res) => {
  const tz = await getUserTimezone(req.userId!);
  const best = await bestByExercise(pool, req.userId!, tz, null, null);
  const records = [...best.values()].sort((a, b) => a.exerciseName.localeCompare(b.exerciseName));
  res.json({ records });
});

// Chart data for one exercise, oldest first (archived exercises too — it's their history).
router.get("/personal-records/:exerciseId/history", requireAuth, async (req, res) => {
  // Postgres returns ids lowercase; normalize so an uppercase UUID in the URL still matches.
  const exerciseId = req.params.exerciseId.toLowerCase();
  const found = isUuid(exerciseId) ? await usableExercises(pool, req.userId!, [exerciseId]) : null;
  const exercise = found?.get(exerciseId);
  if (!exercise) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }
  const tz = await getUserTimezone(req.userId!);
  res.json({
    exercise: { id: exerciseId, name: exercise.name },
    points: await prHistory(req.userId!, tz, exerciseId),
  });
});

// A PR entered by hand (e.g. tested outside a logged session).
router.post("/personal-records", requireAuth, async (req, res) => {
  const parsed = parsePersonalRecordInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const v = parsed.value;
  // New content: a deleted (archived) custom exercise doesn't take new PRs.
  const exercise = (await usableExercises(pool, req.userId!, [v.exerciseId])).get(v.exerciseId);
  if (!exercise || exercise.archived) {
    res.status(400).json({ error: "Unknown exercise." });
    return;
  }
  const result = await pool.query(
    `insert into personal_records (user_id, exercise_id, weight_kg, reps, achieved_on, notes)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [req.userId, v.exerciseId, v.weightKg, v.reps, v.achievedOn, v.notes],
  );
  res.status(201).json({ id: result.rows[0].id });
});

// Deletes a PR entered by hand. (A PR from a session goes away by editing/deleting that session.)
router.delete("/personal-records/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const result = isUuid(id)
    ? await pool.query(`delete from personal_records where id = $1 and user_id = $2`, [id, req.userId])
    : { rowCount: 0 };
  if ((result.rowCount ?? 0) === 0) {
    res.status(404).json({ error: "Record not found." });
    return;
  }
  res.json({ ok: true });
});

export default router;

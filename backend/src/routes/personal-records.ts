// API routes for PRs. PRs from logged sessions are computed from the sets (never stored), so they
// follow edits and deletes; PRs entered by hand live in personal_records.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid, isYmd } from "../lib/validate";
import { getUserTimezone } from "../lib/timezone";
import { parsePersonalRecordInput } from "../lib/training/training";
import {
  bestByExercise,
  listManualRecords,
  prHistory,
  savePersonalRecord,
  sendRequestError,
  usableExercises,
  type ManualRecordCursor,
} from "../lib/training/training-store";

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

// Manual entries, newest first. The date and id of the last entry identify the next page.
router.get("/personal-records/:exerciseId/manual", requireAuth, async (req, res) => {
  const exerciseId = req.params.exerciseId.toLowerCase();
  if (!isUuid(exerciseId)) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }
  const { before, beforeId } = req.query;
  let cursor: ManualRecordCursor | null = null;
  if (before !== undefined || beforeId !== undefined) {
    if (!isYmd(before) || !isUuid(beforeId)) {
      res.status(400).json({ error: "Paging needs both before (YYYY-MM-DD) and beforeId (record id)." });
      return;
    }
    cursor = { achievedOn: before, id: beforeId.toLowerCase() };
  }
  res.json(await listManualRecords(req.userId!, exerciseId, cursor));
});

// A PR entered by hand (e.g. tested outside a logged session).
router.post("/personal-records", requireAuth, async (req, res) => {
  const parsed = parsePersonalRecordInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const saved = await savePersonalRecord(req.userId!, parsed.value);
    res.status(saved.duplicate ? 200 : 201).json({ id: saved.id });
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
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

// API routes for logged training sessions (strength or timed): history, one session, save, edit,
// delete. Saving returns any new PRs so the app can celebrate them.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseSessionInput, parseTimestamp, parseWriteVersion } from "../lib/training/training";
import {
  deleteSession,
  listSessions,
  loadSession,
  saveSession,
  sendRequestError,
  workoutWriteVersion,
  type SessionCursor,
} from "../lib/training/training-store";

const router = Router();

const NOT_FOUND = { error: "Session not found." };

// ?limit=1–100 (default 30). Next page: ?before=<startedAt>&beforeId=<id> of the oldest session you
// have — both, because sessions can share a startedAt and the id breaks the tie.
router.get("/training-sessions", requireAuth, async (req, res) => {
  const { before, beforeId, limit } = req.query;
  let cursor: SessionCursor | null = null;
  if (before !== undefined || beforeId !== undefined) {
    // Far-future slack: a page cursor is always a past startedAt, but don't reject a harmless one.
    const startedAt = parseTimestamp(before, new Date(Date.now() + 365 * 86_400_000));
    if (!startedAt || !isUuid(beforeId)) {
      res.status(400).json({ error: "Paging needs both before (ISO date-time) and beforeId (session id)." });
      return;
    }
    cursor = { startedAt, id: beforeId.toLowerCase() };
  }
  let n = 30;
  if (limit !== undefined) {
    n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      res.status(400).json({ error: "limit must be 1–100." });
      return;
    }
  }
  res.json({ sessions: await listSessions(req.userId!, cursor, n) });
});

router.get("/training-sessions/write-version", requireAuth, async (req, res) => {
  res.json({ version: await workoutWriteVersion(pool, req.userId!) });
});

router.get("/training-sessions/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const session = await loadSession(req.userId!, req.params.id);
  if (!session) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  res.json({ session });
});

// Body may carry an optional clientId (UUID the app makes per logging attempt): repeating it returns
// the session already saved (200, duplicate: true) instead of logging the workout twice.
router.post("/training-sessions", requireAuth, async (req, res) => {
  const parsed = parseSessionInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const version = parseWriteVersion(req.body.writeVersion);
  if (!version.ok) {
    res.status(400).json({ error: version.error });
    return;
  }
  try {
    const saved = await saveSession(req.userId!, parsed.value, null, version.value);
    res.status(saved.duplicate ? 200 : 201).json(saved);
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

// Edits a session. Fields left out of the body keep their current value — startedAt, source,
// templateId, exercises (with their sets) and the rest — so an edit can't silently move a session
// to "now" or drop its template link. Send a field to change it (null clears the optional ones).
router.put("/training-sessions/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
    res.status(400).json({ error: "Expected a JSON object." });
    return;
  }
  const existing = await loadSession(req.userId!, req.params.id);
  if (!existing) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const merged = {
    kind: existing.kind,
    name: existing.name,
    activity: existing.activity,
    templateId: existing.templateId,
    startedAt: existing.startedAt,
    durationSeconds: existing.durationSeconds,
    notes: existing.notes,
    source: existing.source,
    exercises: existing.exercises.map((e) => ({ exerciseId: e.exerciseId, notes: e.notes, sets: e.sets })),
    ...req.body,
    clientId: null, // only meaningful when creating
    healthWorkoutId: null, // the Health link is set when creating and never changed by an edit
  };
  const parsed = parseSessionInput(merged);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const saved = await saveSession(req.userId!, parsed.value, req.params.id);
    res.json(saved);
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

router.delete("/training-sessions/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id) || !(await deleteSession(req.userId!, req.params.id))) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  res.json({ ok: true });
});

export default router;

// API routes for logged training sessions (strength or timed): history, one session, save, edit,
// delete. Saving returns any new PRs so the app can celebrate them.
import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseSessionInput, parseTimestamp } from "../lib/training";
import {
  deleteSession,
  listSessions,
  loadSession,
  newPrsForSession,
  saveSession,
  sendRequestError,
} from "../lib/training-store";

const router = Router();

const NOT_FOUND = { error: "Session not found." };

// ?limit=1–100 (default 30); ?before=<ISO> pages back (pass the oldest startedAt you have).
router.get("/training-sessions", requireAuth, async (req, res) => {
  const { before, limit } = req.query;
  let beforeIso: string | null = null;
  if (before !== undefined) {
    // Far-future slack: a page cursor is always a past startedAt, but don't reject a harmless one.
    beforeIso = parseTimestamp(before, new Date(Date.now() + 365 * 86_400_000)) ?? null;
    if (!beforeIso) {
      res.status(400).json({ error: "before must be an ISO date-time." });
      return;
    }
  }
  let n = 30;
  if (limit !== undefined) {
    n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      res.status(400).json({ error: "limit must be 1–100." });
      return;
    }
  }
  res.json({ sessions: await listSessions(req.userId!, beforeIso, n) });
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

router.post("/training-sessions", requireAuth, async (req, res) => {
  const parsed = parseSessionInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const id = await saveSession(req.userId!, parsed.value, null);
    const newPrs = await newPrsForSession(req.userId!, id, parsed.value);
    res.status(201).json({ id, newPrs });
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

// Replaces the whole session (exercises and sets included).
router.put("/training-sessions/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const parsed = parseSessionInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const id = await saveSession(req.userId!, parsed.value, req.params.id);
    const newPrs = await newPrsForSession(req.userId!, id, parsed.value);
    res.json({ id, newPrs });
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

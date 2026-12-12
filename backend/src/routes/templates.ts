// API routes for workout templates ("Monday Session"), including one-tap logging: POST
// /templates/:id/log saves the template as a finished session using your last weights.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseSessionInput, parseTemplateInput } from "../lib/training/training";
import {
  copyTemplate,
  createTemplate,
  findSavedSession,
  findTemplate,
  listTemplates,
  saveSession,
  sendRequestError,
  templateDrafts,
  updateTemplate,
} from "../lib/training/training-store";

const router = Router();

const NOT_FOUND = { error: "Template not found." };

router.get("/templates", requireAuth, async (req, res) => {
  const userId = req.userId!;
  const { mine, starters } = await listTemplates(userId);
  const drafts = await templateDrafts(userId, mine);
  res.json({ mine: mine.map((template, i) => ({ ...template, draft: drafts[i] })), starters });
});

router.post("/templates", requireAuth, async (req, res) => {
  const parsed = parseTemplateInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const id = await createTemplate(req.userId!, parsed.value);
    res.status(201).json({ id });
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

router.put("/templates/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const parsed = parseTemplateInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    await updateTemplate(req.userId!, req.params.id, parsed.value);
    res.json({ ok: true });
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

// Deletes one of the user's own templates. Sessions logged from it stay (their link is cleared).
router.delete("/templates/:id", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const result = await pool.query(`delete from workout_templates where id = $1 and user_id = $2`, [
    req.params.id,
    req.userId,
  ]);
  if ((result.rowCount ?? 0) === 0) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  res.json({ ok: true });
});

// Copies a starter (or your own template) into your list, so you can rename it and give it a day.
router.post("/templates/:id/copy", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  try {
    const id = await copyTemplate(req.userId!, req.params.id);
    res.status(201).json({ id });
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

// The pre-filled draft, NOT saved: for "Start" (live session) and "edit before saving".
router.get("/templates/:id/prefill", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const template = await findTemplate(pool, req.userId!, req.params.id);
  if (!template) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const [draft] = await templateDrafts(req.userId!, [template]);
  res.json({ draft });
});

// One tap: logs the template as done, now (or at body.startedAt), with your last weights.
// Body (all optional): { startedAt?: ISO, durationSeconds?: number, clientId?: UUID }. A timed
// template with no default length needs durationSeconds. Send a clientId per tap: a repeat (double
// tap, retry after a timeout) returns the first session (200, duplicate: true) instead of a second.
router.post("/templates/:id/log", requireAuth, async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  // A retry of a log that already went through answers with that session, even if the template
  // has been deleted since (its reply was lost to a timeout).
  if (isUuid(req.body?.clientId)) {
    const earlier = await findSavedSession(req.userId!, req.body.clientId.toLowerCase());
    if (earlier) {
      res.status(200).json(earlier);
      return;
    }
  }
  const template = await findTemplate(pool, req.userId!, req.params.id);
  if (!template) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const [draft] = await templateDrafts(req.userId!, [template]);
  const body = req.body ?? {};
  const parsed = parseSessionInput({
    kind: draft.kind,
    name: draft.name,
    activity: draft.activity,
    templateId: draft.templateId,
    startedAt: body.startedAt,
    durationSeconds: body.durationSeconds ?? draft.durationSeconds,
    source: "one_tap",
    clientId: body.clientId,
    // Phase 6: logging an Apple Health workout; the server takes its time and length.
    healthWorkoutId: body.healthWorkoutId,
    exercises: draft.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: e.sets })),
  });
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const saved = await saveSession(req.userId!, parsed.value, null);
    res.status(saved.duplicate ? 200 : 201).json(saved);
  } catch (err) {
    if (!sendRequestError(res, err)) throw err;
  }
});

export default router;

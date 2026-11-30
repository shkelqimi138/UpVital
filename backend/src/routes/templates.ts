// API routes for workout templates ("Monday Session"), including one-tap logging: POST
// /templates/:id/log saves the template as a finished session using your last weights.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { buildPrefill, parseSessionInput, parseTemplateInput } from "../lib/training";
import {
  copyTemplate,
  createTemplate,
  findTemplate,
  lastSetsFor,
  listTemplates,
  saveSession,
  sendRequestError,
  updateTemplate,
  type TemplateOut,
} from "../lib/training-store";

const router = Router();

const NOT_FOUND = { error: "Template not found." };

router.get("/templates", requireAuth, async (req, res) => {
  res.json(await listTemplates(req.userId!));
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

/** The session a template turns into: the plan's sets/reps with your last weights. */
async function draftFrom(userId: string, template: TemplateOut) {
  const last = await lastSetsFor(
    pool,
    userId,
    template.exercises.map((e) => e.exerciseId),
  );
  const exercises = buildPrefill(template.exercises, last);
  return {
    templateId: template.id,
    kind: template.kind,
    name: template.name,
    activity: template.activity,
    durationSeconds: template.defaultDurationMinutes ? template.defaultDurationMinutes * 60 : null,
    exercises: exercises.map((e, i) => ({
      ...e,
      name: template.exercises[i].name,
      category: template.exercises[i].category,
    })),
  };
}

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
  res.json({ draft: await draftFrom(req.userId!, template) });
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
  const template = await findTemplate(pool, req.userId!, req.params.id);
  if (!template) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  const draft = await draftFrom(req.userId!, template);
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

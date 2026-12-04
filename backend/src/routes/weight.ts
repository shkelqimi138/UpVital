// API routes for body weight: GET /weight lists entries from Apple Health AND entries logged by hand
// (data_source 'manual'); POST /weight logs one by hand; DELETE /weight/:id removes a manual one.
// Manual logging came back with the gym tracker (2026-11-30) so free users without Apple Health can
// track their weight; Apple Health entries can't be deleted here. A POST may carry the app's
// clientId, so retrying the same save doesn't log the weight twice.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseBodyWeightInput } from "../lib/training";
import { logManualWeight } from "../lib/weight-store";

const router = Router();

/** Longest ?days the chart can ask for: 100 years, so "All" covers every date a POST accepts (from
 *  2000). Mirrored by RANGE_DAYS.all in mobile lib/train/body-weight.ts. */
const MAX_HISTORY_DAYS = 36500;

// Default: the 20 most recent entries (what Profile shows). ?days=1–36500 instead returns every
// entry from the last N days, for the weight chart. Newest first either way.
router.get("/weight", requireAuth, async (req, res) => {
  const { days } = req.query;
  let filter = "limit 20";
  const params: unknown[] = [req.userId];
  if (days !== undefined) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > MAX_HISTORY_DAYS) {
      res.status(400).json({ error: `days must be 1–${MAX_HISTORY_DAYS}.` });
      return;
    }
    params.push(n);
    filter = "";
  }
  const result = await pool.query(
    `select id, value::float as value, unit, start_date as date, data_source
     from raw_health_samples
     where user_id = $1 and sample_type = 'weight'
       ${days !== undefined ? "and start_date >= now() - make_interval(days => $2)" : ""}
     order by start_date desc
     ${filter}`,
    params,
  );
  res.json({ entries: result.rows });
});

router.post("/weight", requireAuth, async (req, res) => {
  const parsed = parseBodyWeightInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const result = await logManualWeight(pool, req.userId!, parsed.value);
  if (result.status === 409) {
    res.status(409).json({ error: "That clientId is already used by another entry." });
    return;
  }
  res.status(result.status).json({ id: result.id });
});

router.delete("/weight/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const result = isUuid(id)
    ? await pool.query(
        `delete from raw_health_samples
         where id = $1 and user_id = $2 and data_source = 'manual' and sample_type = 'weight'`,
        [id, req.userId],
      )
    : { rowCount: 0 };
  if ((result.rowCount ?? 0) === 0) {
    res.status(404).json({ error: "Entry not found." });
    return;
  }
  res.json({ ok: true });
});

export default router;

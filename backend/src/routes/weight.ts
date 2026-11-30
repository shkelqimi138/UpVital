// API routes for body weight: GET /weight lists entries from Apple Health AND entries logged by hand
// (data_source 'manual'); POST /weight logs one by hand; DELETE /weight/:id removes a manual one.
// Manual logging came back with the gym tracker (2026-11-30) so free users without Apple Health can
// track their weight; Apple Health entries can't be deleted here.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseBodyWeightInput } from "../lib/training";

const router = Router();

// Default: the 20 most recent entries (what Profile shows). ?days=1–3650 instead returns every
// entry from the last N days, for the weight chart. Newest first either way.
router.get("/weight", requireAuth, async (req, res) => {
  const { days } = req.query;
  let filter = "limit 20";
  const params: unknown[] = [req.userId];
  if (days !== undefined) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      res.status(400).json({ error: "days must be 1–3650." });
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
  const result = await pool.query(
    `insert into raw_health_samples (user_id, data_source, sample_type, value, unit, start_date, end_date, source_uuid)
     values ($1, 'manual', 'weight', $2, 'kg', $3, $3, gen_random_uuid()::text)
     returning id`,
    [req.userId, parsed.value.weightKg, parsed.value.date],
  );
  res.status(201).json({ id: result.rows[0].id });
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

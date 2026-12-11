// API routes for body weight: GET /weight lists entries from Apple Health AND entries logged by hand
// (data_source 'manual'); POST /weight logs one by hand; DELETE /weight/:id removes a manual one.
// Manual logging came back with the gym tracker (2026-11-30) so free users without Apple Health can
// track their weight. A Health conflict choice hides the unchosen row without deleting the source
// sample. A POST may carry the app's clientId, so retrying the same save doesn't log it twice.
import { Router } from "express";
import { pool } from "../db";
import { canHideWeight } from "../lib/health-weight";
import { requireAccount, requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseBodyWeightInput } from "../lib/training/training";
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
     where user_id = $1 and sample_type = 'weight' and not weight_hidden
       ${days !== undefined ? "and start_date >= now() - make_interval(days => $2)" : ""}
     order by start_date desc
     ${filter}`,
    params,
  );
  res.json({ entries: result.rows });
});

router.post("/weight/health-choice", requireAccount, async (req, res) => {
  const { keepId, hideId, timeZone } = req.body ?? {};
  if (!isUuid(keepId) || !isUuid(hideId) || keepId === hideId || typeof timeZone !== "string") {
    res.status(400).json({ error: "Choose which weigh-in to keep." });
    return;
  }
  let day: Intl.DateTimeFormat;
  try {
    day = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });
  } catch {
    res.status(400).json({ error: "The weigh-in timezone is invalid." });
    return;
  }

  const client = await pool.connect();
  // Set when the rollback itself fails: the connection may still be inside the transaction, so
  // it's destroyed instead of going back to the pool for the next request.
  let rollbackFailed: Error | undefined;
  try {
    await client.query("begin");
    // Lock both rows in a consistent order so overlapping choices cannot hide both entries.
    const result = await client.query<{
      id: string;
      data_source: string;
      value: number;
      unit: string;
      start_date: Date;
      weight_hidden: boolean;
    }>(
      `select id, data_source, value::float, unit, start_date, weight_hidden
       from raw_health_samples
       where user_id = $1 and id in ($2, $3) and sample_type = 'weight'
         and data_source in ('manual', 'healthkit') and value > 0 and unit in ('kg', 'lb')
       order by id for update`,
      [req.userId, keepId, hideId],
    );
    const keep = result.rows.find((entry) => entry.id === keepId.toLowerCase());
    const hide = result.rows.find((entry) => entry.id === hideId.toLowerCase());
    if (
      !keep ||
      !hide ||
      keep.weight_hidden ||
      !Number.isFinite(keep.value) ||
      !Number.isFinite(hide.value) ||
      keep.data_source === hide.data_source ||
      day.format(keep.start_date) !== day.format(hide.start_date) ||
      !canHideWeight(hide, [keep])
    ) {
      await client.query("rollback");
      res.status(409).json({ error: "Those weigh-ins changed. Review the latest entries." });
      return;
    }
    if (!hide.weight_hidden) {
      // Read again after acquiring the locks so a Health upload committed while we waited
      // can invalidate the choice. Bound the indexed scan first, then use the same local-day
      // test as the selected pair, including across midnight and clock changes.
      const opposite = await client.query<{ value: number; unit: string; start_date: Date }>(
        `select value::float, unit, start_date from raw_health_samples
         where user_id = $1 and sample_type = 'weight' and data_source = $2
           and not weight_hidden and value > 0 and unit in ('kg', 'lb')
           and start_date between $3::timestamptz - interval '48 hours'
                              and $3::timestamptz + interval '48 hours'`,
        [req.userId, keep.data_source, hide.start_date],
      );
      const localDay = day.format(hide.start_date);
      if (
        !canHideWeight(
          hide,
          opposite.rows.filter((entry) => day.format(entry.start_date) === localDay),
        )
      ) {
        await client.query("rollback");
        res.status(409).json({ error: "Those weigh-ins changed. Review the latest entries." });
        return;
      }
      await client.query("update raw_health_samples set weight_hidden = true where id = $1", [hideId]);
    }
    await client.query("commit");
    res.sendStatus(204);
  } catch (err) {
    // A failed rollback must not hide the original error.
    await client.query("rollback").catch((rollbackErr: Error) => {
      rollbackFailed = rollbackErr;
    });
    throw err;
  } finally {
    client.release(rollbackFailed);
  }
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

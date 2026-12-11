// API routes for the exercise library: built-in exercises plus the user's custom ones.
import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
import { isUuid } from "../lib/validate";
import { parseExerciseInput } from "../lib/training/training";
import { sendRequestError } from "../lib/training/training-store";

const router = Router();

const DUPLICATE = "You already have a custom exercise with that name.";

function toExercise(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    name: r.name as string,
    category: r.category as string,
    muscle: (r.muscle as string | null) ?? null,
    equipment: (r.equipment as string | null) ?? null,
    instructions: (r.instructions as string | null) ?? null,
    custom: r.custom as boolean,
  };
}

router.get("/exercises", requireAuth, async (req, res) => {
  const result = await pool.query(
    `select id, name, category, muscle, equipment, instructions, user_id is not null as custom
     from exercises
     where (user_id is null or user_id = $1) and not archived
     order by category, name`,
    [req.userId],
  );
  res.json({ exercises: result.rows.map(toExercise) });
});

router.post("/exercises", requireAuth, async (req, res) => {
  const parsed = parseExerciseInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const v = parsed.value;
  try {
    const result = await pool.query(
      `insert into exercises (user_id, name, category, muscle, equipment, instructions)
       values ($1, $2, $3, $4, $5, $6)
       returning id, name, category, muscle, equipment, instructions, true as custom`,
      [req.userId, v.name, v.category, v.muscle, v.equipment, v.instructions],
    );
    res.status(201).json({ exercise: toExercise(result.rows[0]) });
  } catch (err) {
    if (!sendRequestError(res, err, DUPLICATE)) throw err;
  }
});

// Edits one of the user's own exercises (built-ins can't be edited). Renaming also renames it in
// past sessions — they reference the exercise, they don't copy its name.
router.patch("/exercises/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }
  const parsed = parseExerciseInput(req.body, true);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const fields = Object.entries(parsed.value);
  const sets = fields.map(([key], i) => `${COLUMN[key as keyof typeof COLUMN]} = $${i + 3}`);
  try {
    const result = await pool.query(
      `update exercises set ${sets.join(", ")}, updated_at = now()
       where id = $1 and user_id = $2 and not archived
       returning id, name, category, muscle, equipment, instructions, true as custom`,
      [id, req.userId, ...fields.map(([, value]) => value)],
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: "Exercise not found." });
      return;
    }
    res.json({ exercise: toExercise(result.rows[0]) });
  } catch (err) {
    if (!sendRequestError(res, err, DUPLICATE)) throw err;
  }
});

// Fixed column names for PATCH — only these keys can come out of parseExerciseInput.
const COLUMN = {
  name: "name",
  category: "category",
  muscle: "muscle",
  equipment: "equipment",
  instructions: "instructions",
} as const;

// "Deleting" a custom exercise archives it: it leaves the library and pickers, but past sessions,
// templates and PRs that use it keep working and keep its name.
router.delete("/exercises/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }
  const result = await pool.query(
    `update exercises set archived = true, updated_at = now()
     where id = $1 and user_id = $2 and not archived`,
    [id, req.userId],
  );
  if ((result.rowCount ?? 0) === 0) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }
  res.json({ ok: true });
});

export default router;

// Progress charts and PRs entered by hand (Train → Progress and the exercise screen). Pure, so it's
// unit-tested. Weights arrive in kg and are shown in the user's unit.
import type { PersonalRecordInput, ProgressPoint } from "../api/personal-records";
import { fromDisplayWeight, toDisplayWeight, type WeightUnit } from "../units";
import { localSessionDate } from "./session-format";
import { parseDecimal } from "./template-form";

/** Mirrors the server's checks on a PR entered by hand (backend/src/lib/training/training.ts LIMITS). */
export const PR_LIMITS = { maxWeightKg: 1000, maxReps: 100, notes: 500, earliest: "2000-01-01" } as const;

export type ProgressRange = "3m" | "1y" | "all";

export const PROGRESS_RANGES: { value: ProgressRange; label: string }[] = [
  { value: "3m", label: "3 months" },
  { value: "1y", label: "1 year" },
  { value: "all", label: "All" },
];

/** The span a range covers, for sentences: "the last 3 months", "the last year", "your whole history". */
export function rangePeriod(range: ProgressRange): string {
  if (range === "3m") return "the last 3 months";
  if (range === "1y") return "the last year";
  return "your whole history";
}

/** The first day a range shows (YYYY-MM-DD), or null for all. Month-end days clamp: 31 May − 3 months
 *  is 28/29 Feb. */
export function rangeStart(range: ProgressRange, today: string): string | null {
  if (range === "all") return null;
  const [y, m, d] = today.split("-").map(Number);
  const months = range === "3m" ? 3 : 12;
  const first = new Date(y, m - 1 - months, 1);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return localSessionDate(new Date(first.getFullYear(), first.getMonth(), Math.min(d, lastDay)));
}

export function pointsInRange(points: ProgressPoint[], range: ProgressRange, today: string): ProgressPoint[] {
  const start = rangeStart(range, today);
  return start === null ? points : points.filter((p) => p.date >= start);
}

export const DAY_MS = 86_400_000;

/** One chart day, placed by its calendar-day number. `e1rm` is the day's best logged set; `byHand` is the day's
 *  best PR entered by hand (a ring, not joined, so a 1-rep test doesn't read as a dip). */
export type ChartPoint = { day: number; date: string; e1rm: number | null; byHand: number | null };

/** One point per day, in display units, for the chart. */
export function chartPoints(points: ProgressPoint[], unit: WeightUnit): ChartPoint[] {
  const days = new Map<string, { logged: number | null; byHand: number | null }>();
  const higher = (a: number | null, b: number) => (a === null ? b : Math.max(a, b));
  for (const p of points) {
    const day = days.get(p.date) ?? { logged: null, byHand: null };
    if (p.recordId !== null) day.byHand = higher(day.byHand, p.estimatedOneRepMax);
    else day.logged = higher(day.logged, p.estimatedOneRepMax);
    days.set(p.date, day);
  }
  const shown = (kg: number | null) => (kg === null ? null : toDisplayWeight(kg, unit));
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, d]) => ({
      day: Date.parse(`${date}T00:00:00Z`) / DAY_MS,
      date,
      e1rm: shown(d.logged),
      byHand: shown(d.byHand),
    }));
}

/** The day's best value, logged or by hand. */
export function dayBest(p: ChartPoint): number {
  return Math.max(p.e1rm ?? 0, p.byHand ?? 0);
}

/** First and last values of the trend: logged days when there are two, else every day's best. */
export function trendEnds(points: ChartPoint[]): [number, number] | null {
  const logged = points.flatMap((p) => (p.e1rm === null ? [] : [p.e1rm]));
  const values = logged.length >= 2 ? logged : points.map(dayBest);
  return values.length < 2 ? null : [values[0], values[values.length - 1]];
}

/** How much the estimated 1RM moved over the points shown, in display units (null under 2 days). */
export function progressChange(points: ChartPoint[]): number | null {
  const ends = trendEnds(points);
  return ends === null ? null : Math.round((ends[1] - ends[0]) * 10) / 10;
}

/** "Tue 2 Dec" style label for a YYYY-MM-DD day (noon local time, so no timezone shift). */
export function dayFromYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export type PrForm = { weight: string; reps: string; date: string; notes: string };

export function emptyPrForm(today: string): PrForm {
  return { weight: "", reps: "1", date: today, notes: "" };
}

export type PrFormResult = { ok: true; value: PersonalRecordInput } | { ok: false; error: string };

export type PersonalRecordAttempt = {
  userId: string;
  input: PersonalRecordInput;
  clientId: string;
  writeVersion?: number;
};

/** An unchanged retry must use both the original id and the write version from before its first POST. */
export function preparePersonalRecordAttempt(
  previous: PersonalRecordAttempt | null,
  userId: string,
  input: PersonalRecordInput,
  newId: () => string,
): PersonalRecordAttempt {
  const saved = previous?.input;
  if (
    previous?.userId === userId &&
    saved?.exerciseId === input.exerciseId &&
    saved.weightKg === input.weightKg &&
    saved.reps === input.reps &&
    saved.achievedOn === input.achievedOn &&
    saved.notes === input.notes
  ) {
    return previous;
  }
  return { userId, input, clientId: newId() };
}

/** Validates the "Add PR" form the way the server will, with messages in the user's unit. */
export function prInputFromForm(
  exerciseId: string,
  form: PrForm,
  unit: WeightUnit,
  today: string,
): PrFormResult {
  const maxShown = toDisplayWeight(PR_LIMITS.maxWeightKg, unit);
  const shown = parseDecimal(form.weight);
  if (!(shown > 0 && shown <= maxShown)) {
    return { ok: false, error: `Weight must be more than 0 and at most ${maxShown} ${unit}.` };
  }
  const reps = form.reps.trim();
  if (!/^\d+$/.test(reps) || Number(reps) < 1 || Number(reps) > PR_LIMITS.maxReps) {
    return { ok: false, error: `Reps must be a whole number 1–${PR_LIMITS.maxReps}.` };
  }
  const date = form.date.trim();
  if (!isRealYmd(date) || date < PR_LIMITS.earliest || date > today) {
    return { ok: false, error: "Enter the date as YYYY-MM-DD, not in the future." };
  }
  const notes = form.notes.trim();
  if (notes.length > PR_LIMITS.notes) {
    return { ok: false, error: `Keep the notes under ${PR_LIMITS.notes} characters.` };
  }
  return {
    ok: true,
    value: {
      exerciseId,
      weightKg: Math.min(fromDisplayWeight(shown, unit), PR_LIMITS.maxWeightKg),
      reps: Number(reps),
      achievedOn: date,
      notes: notes || null,
    },
  };
}

function isRealYmd(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  return localSessionDate(dayFromYmd(text)) === text;
}

// Body weight over time (Train → Progress → Body weight): one point per day, the change over a
// range, and the "Log weight" form. Pure, so it's unit-tested. Stored in kg, shown in the user's unit.
import type { WeightEntry } from "../api/weight";
import { fromDisplayWeight, toDisplayWeight, type WeightUnit } from "../units";
import { DAY_MS, dayFromYmd, rangePeriod, rangeStart, type ProgressRange } from "./progress";
import { localSessionDate } from "./session-format";
import { parseDecimal } from "./template-form";

/** Mirrors the server's checks (backend/src/lib/training/training.ts LIMITS.minBodyWeightKg / maxBodyWeightKg,
 *  and EARLIEST for the date). */
export const WEIGHT_LIMITS = { minKg: 20, maxKg: 400, earliest: "2000-01-01" } as const;

/** The server's earliest accepted moment (midnight UTC on the earliest day). */
const EARLIEST_MS = Date.parse(`${WEIGHT_LIMITS.earliest}T00:00:00Z`);

/** Days to ask the server for, per range, then trimmed to the exact start day. The server counts
 *  back from this moment, so each is 2 days over the range's longest span: late tonight, from
 *  midnight on the first day, plus an hour from a clock change, still fits. All is the server's
 *  maximum (backend routes/weight.ts MAX_HISTORY_DAYS), so it covers every date the form accepts. */
export const RANGE_DAYS: Record<ProgressRange, number> = { "3m": 94, "1y": 368, all: 36500 };

/** An entry's weight in kg (older Apple Health entries may be in lb). */
export function entryKg(e: WeightEntry): number {
  return e.unit === "lb" ? fromDisplayWeight(e.value, "lb") : e.value;
}

export type WeightDay = { date: string; kg: number };

/** One value per local day (that day's latest entry), oldest first. */
export function weightDays(entries: WeightEntry[]): WeightDay[] {
  const latest = new Map<string, { at: number; kg: number }>();
  for (const e of entries) {
    const at = Date.parse(e.date);
    if (Number.isNaN(at)) continue;
    const day = localSessionDate(new Date(at));
    const seen = latest.get(day);
    if (!seen || at > seen.at) latest.set(day, { at, kg: entryKg(e) });
  }
  return [...latest.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, v]) => ({ date, kg: v.kg }));
}

export function weightDaysInRange(days: WeightDay[], range: ProgressRange, today: string): WeightDay[] {
  const start = rangeStart(range, today);
  return start === null ? days : days.filter((d) => d.date >= start);
}

export type WeightChartPoint = { day: number; date: string; line: number; ring: null };

/** The days shown, for the chart, in display units. Each sits on its calendar-day number (as in
 *  progress.ts chartPoints), so a gap between weigh-ins shows as a gap. */
export function weightChartPoints(days: WeightDay[], unit: WeightUnit): WeightChartPoint[] {
  return days.map((d) => ({
    day: Date.parse(`${d.date}T00:00:00Z`) / DAY_MS,
    date: d.date,
    line: toDisplayWeight(d.kg, unit),
    ring: null,
  }));
}

/** Change from the first to the last day shown, in display units (null under 2 days). Worked out
 *  in kg and converted once, so lb doesn't drift from rounding each end first. */
export function weightChange(days: WeightDay[], unit: WeightUnit): number | null {
  if (days.length < 2) return null;
  return toDisplayWeight(days[days.length - 1].kg - days[0].kg, unit);
}

/** "down 2.4 kg", "up 1 kg" or "unchanged". */
export function changeWords(change: number, unit: WeightUnit): string {
  if (change > 0) return `up ${change} ${unit}`;
  if (change < 0) return `down ${-change} ${unit}`;
  return "unchanged";
}

/** What the Train → Progress "Body weight" row knows: the latest weight and the 3-month change
 *  (display units). null until it has loaded once. */
export type WeightSummary = { latestKg: number | null; change: number | null } | null;

/** The line under "Body weight" on Train → Progress. */
export function weightSummaryLine(summary: WeightSummary, unit: WeightUnit): string {
  if (summary === null) return "Track your weight over time";
  if (summary.latestKg === null) return "Log your weight to track it over time";
  if (summary.change === null) return "Log it again to see a trend";
  const words = `${changeWords(summary.change, unit)} over ${rangePeriod("3m")}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type WeightForm = { weight: string; date: string };

export type WeightInput = { weightKg: number; date: string };

export type WeightFormResult = { ok: true; value: WeightInput } | { ok: false; error: string };

/** Validates "Log weight" the way the server will. Today's entry gets the current time; an
 *  earlier day gets noon that day, so it lands on the right local day. */
export function weightInputFromForm(form: WeightForm, unit: WeightUnit, now: Date): WeightFormResult {
  // Whole numbers in the unit typed (45–881 lb), checked in that unit so what's accepted is what
  // the message says. Both ends sit inside the server's kg limits.
  const min = Math.ceil(toDisplayWeight(WEIGHT_LIMITS.minKg, unit));
  const max = Math.floor(toDisplayWeight(WEIGHT_LIMITS.maxKg, unit));
  const shown = parseDecimal(form.weight);
  if (!Number.isFinite(shown) || shown < min || shown > max) {
    return { ok: false, error: `Weight must be ${min}–${max} ${unit}.` };
  }
  const kg = fromDisplayWeight(shown, unit);
  const today = localSessionDate(now);
  const date = form.date.trim();
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && localSessionDate(dayFromYmd(date)) === date;
  if (!real || date < WEIGHT_LIMITS.earliest || date > today) {
    return { ok: false, error: "Enter the date as YYYY-MM-DD, not in the future." };
  }
  // East of UTC+12, noon on the earliest day is still the day before in UTC, which the server
  // refuses; its earliest moment falls on the same local day there, so send that instead.
  const at = date === today ? now : new Date(Math.max(dayFromYmd(date).getTime(), EARLIEST_MS));
  return { ok: true, value: { weightKg: kg, date: at.toISOString() } };
}

/** One save of the "Log weight" form, with the id the server uses to spot a retry of it. */
export type WeightAttempt = { input: WeightInput; clientId: string };

/** Saving the same weight for the same day again (after a timeout or an error) reuses the first
 *  attempt, its id and its time, so the server returns that entry instead of adding a copy.
 *  Anything else is a new attempt. */
export function prepareWeightAttempt(
  previous: WeightAttempt | null,
  input: WeightInput,
  newId: () => string,
): WeightAttempt {
  const day = (iso: string) => localSessionDate(new Date(iso));
  if (
    previous &&
    previous.input.weightKg === input.weightKg &&
    day(previous.input.date) === day(input.date)
  ) {
    return previous;
  }
  return { input, clientId: newId() };
}

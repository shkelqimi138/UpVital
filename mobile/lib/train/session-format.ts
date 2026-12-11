// How workouts read on screen: lengths, the live clock, volume and the one-line summary in History.
// Pure, so it's unit-tested.
import { formatClockTime } from "../format-time";
import type { SessionSummary } from "../api/training-sessions";
import { toDisplayWeight, type WeightUnit } from "../units";

/** A workout's length: "45 min", "1 h", "1 h 5 min" (at least 1 min). */
export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** A running clock: "0:45", "12:03", "1:02:03". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** A whole number with thousands separators: 12400 → "12,400". */
function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Total lifted, in the user's unit: "2,400 kg". */
export function formatVolume(kg: number, unit: WeightUnit): string {
  return `${grouped(toDisplayWeight(kg, unit))} ${unit}`;
}

/** A weight with its unit, or "Bodyweight": "62.5 kg". */
export function formatWeight(kg: number | null, unit: WeightUnit): string {
  return kg === null || kg === 0 ? "Bodyweight" : `${toDisplayWeight(kg, unit)} ${unit}`;
}

/** The line under a workout in History: "45 min · 5 exercises · 2,400 kg" or "Kickboxing · 1 h". */
export function sessionSummaryLine(s: SessionSummary, unit: WeightUnit): string {
  if (s.kind === "timed") {
    return [s.activity, s.durationSeconds ? formatDuration(s.durationSeconds) : null]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    s.durationSeconds ? formatDuration(s.durationSeconds) : null,
    `${s.exerciseCount} exercise${s.exerciseCount === 1 ? "" : "s"}`,
    s.volumeKg > 0 ? formatVolume(s.volumeKg, unit) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A YYYY-MM-DD date in the phone's time zone, for comparing pending saves with Today. */
export function localSessionDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The day a workout was, in the phone's time zone: "Today", "Yesterday", "Tue 2 Dec", or with
 *  the year when it isn't this year: "2 Dec 2025". */
export function formatSessionDay(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (d.getFullYear() !== now.getFullYear()) {
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The time of day as the phone shows times: "18:04" or "6:04 PM". */
export function formatTimeOfDay(iso: string): string {
  return formatClockTime(new Date(iso));
}

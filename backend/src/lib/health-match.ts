// Phase 6: which recent Apple Health workouts to offer on Today as "Log as Chest + Triceps?", and
// which template to suggest for each. Pure, so health-match.test.ts covers the rules; the queries
// are in routes/today.ts. Spec: claude-memory/phase6-spec.md.

export type HealthWorkoutKind = "strength" | "timed";

/** Lowercase letters only, so "Kick Boxing", "kickboxing" and "HKWorkoutActivityTypeKickboxing"
 *  compare equal. "HIIT" counts as high-intensity interval training. */
export function activityKey(value: string | null | undefined): string {
  const key = (value ?? "")
    .replace(/^hkworkoutactivitytype/i, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return key === "hiit" ? "highintensityintervaltraining" : key;
}

const STRENGTH = new Set(
  ["traditionalStrengthTraining", "functionalStrengthTraining", "coreTraining", "crossTraining"].map(
    activityKey,
  ),
);
const TIMED = new Set(
  [
    "kickboxing",
    "boxing",
    "martialArts",
    "highIntensityIntervalTraining",
    "yoga",
    "pilates",
    "climbing",
    "dance",
    "cardioDance",
    "socialDance",
  ].map(activityKey),
);

/** "strength" or "timed" for the types Today offers; null for everything else (running, walking…). */
export function workoutKind(workoutType: string | null | undefined): HealthWorkoutKind | null {
  const key = activityKey(workoutType);
  if (STRENGTH.has(key)) return "strength";
  if (TIMED.has(key)) return "timed";
  return null;
}

/** How far around a Health workout a logged session still counts as the same workout. */
export const OVERLAP_MARGIN_MS = 15 * 60 * 1000;
/** A session logged without a length is treated as this long. */
export const DEFAULT_SESSION_MS = 60 * 60 * 1000;
/** Longest session the app stores (LIMITS.maxDurationSeconds in lib/training/training.ts). */
export const MAX_SESSION_SECONDS = 86400;
/** The most cards Today shows. */
export const MAX_SUGGESTIONS = 5;

export interface LoggedSession {
  startedAt: Date;
  durationSeconds: number | null;
}

/** Whether a session the user logged covers the same time as the Health workout (± the margin). */
export function overlapsLoggedSession(start: Date, end: Date, sessions: readonly LoggedSession[]): boolean {
  const from = start.getTime() - OVERLAP_MARGIN_MS;
  const to = Math.max(end.getTime(), start.getTime()) + OVERLAP_MARGIN_MS;
  return sessions.some((s) => {
    const sStart = s.startedAt.getTime();
    // Only a missing length counts as an hour; a length of 0 is a moment.
    const sEnd =
      sStart + (s.durationSeconds === null ? DEFAULT_SESSION_MS : Math.max(0, s.durationSeconds) * 1000);
    return sStart <= to && sEnd >= from;
  });
}

export interface ScheduledTemplate {
  id: string;
  name: string;
  kind: HealthWorkoutKind;
  activity: string | null;
}

/** The template planned that weekday for this workout. `templates` must already be in library
 *  order. Strength → the first strength template; timed → the first timed template with the same
 *  activity. */
export function suggestTemplate(
  kind: HealthWorkoutKind,
  workoutType: string,
  templates: readonly ScheduledTemplate[],
): ScheduledTemplate | null {
  if (kind === "strength") return templates.find((t) => t.kind === "strength") ?? null;
  const key = activityKey(workoutType);
  return templates.find((t) => t.kind === "timed" && activityKey(t.activity) === key) ?? null;
}

export interface CandidateWorkout {
  id: string;
  workoutType: string;
  startDate: Date;
  endDate: Date;
  durationSeconds: number | null;
  calories: number | null;
  avgHeartRate: number | null;
  /** ISO weekday (1 = Monday) of the start in the user's timezone. */
  weekday: number;
}

export interface FromHealthItem {
  workoutId: string;
  workoutType: string;
  kind: HealthWorkoutKind;
  startedAt: string;
  durationSeconds: number | null;
  calories: number | null;
  avgHeartRate: number | null;
  suggested: { templateId: string; name: string; kind: HealthWorkoutKind } | null;
}

/**
 * Today's `fromHealth` list. `workouts` are already limited to the window and to ones that aren't
 * dismissed or linked; this keeps the offered types, drops ones a logged session already covers,
 * and picks each one's template. Newest first, at most MAX_SUGGESTIONS.
 */
export function buildFromHealth(
  workouts: readonly CandidateWorkout[],
  sessions: readonly LoggedSession[],
  templatesByWeekday: ReadonlyMap<number, readonly ScheduledTemplate[]>,
): FromHealthItem[] {
  const items: FromHealthItem[] = [];
  const newestFirst = [...workouts].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
  for (const w of newestFirst) {
    const kind = workoutKind(w.workoutType);
    if (!kind) continue;
    // A timed session needs a length; without one from Health there's nothing to log.
    if (kind === "timed" && healthSessionSeconds(w.durationSeconds, w.startDate, w.endDate) === null)
      continue;
    if (overlapsLoggedSession(w.startDate, w.endDate, sessions)) continue;
    const t = suggestTemplate(kind, w.workoutType, templatesByWeekday.get(w.weekday) ?? []);
    items.push({
      workoutId: w.id,
      workoutType: w.workoutType,
      kind,
      startedAt: w.startDate.toISOString(),
      durationSeconds: w.durationSeconds,
      calories: w.calories,
      avgHeartRate: w.avgHeartRate,
      suggested: t ? { templateId: t.id, name: t.name, kind: t.kind } : null,
    });
    if (items.length === MAX_SUGGESTIONS) break;
  }
  return items;
}

/** The session length to save for a linked Health workout: its recorded duration, else end − start,
 *  rounded and capped at a day. Null when Health has no usable length. */
export function healthSessionSeconds(
  durationSeconds: number | null,
  startDate: Date,
  endDate: Date,
  maxSeconds: number = MAX_SESSION_SECONDS,
): number | null {
  const recorded = durationSeconds !== null && Number.isFinite(durationSeconds) ? durationSeconds : null;
  const raw = recorded !== null && recorded > 0 ? recorded : (endDate.getTime() - startDate.getTime()) / 1000;
  if (!Number.isFinite(raw)) return null;
  // Round first, so 0.8 s counts as 1 s, then apply the minimum and the cap.
  const seconds = Math.round(raw);
  if (seconds < 1) return null;
  return Math.min(seconds, maxSeconds);
}

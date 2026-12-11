// Client API wrapper for Today, including Apple Health workouts and planned and logged sessions.
import { apiGet } from "./client";
import type { SessionKind } from "./templates";
import type { SessionDraft, SessionSummary } from "./training-sessions";

export type HealthWorkoutSuggestion = {
  workoutId: string;
  workoutType: string;
  kind: SessionKind;
  startedAt: string;
  durationSeconds: number | null;
  calories: number | null;
  avgHeartRate: number | null;
  suggested: { templateId: string; name: string; kind: SessionKind } | null;
};

export type TodayOverview = {
  date: string;
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
  suggested: {
    id: string;
    name: string;
    kind: SessionKind;
    activity: string | null;
    defaultDurationMinutes: number | null;
    draft?: SessionDraft;
  }[];
  doneToday: {
    id: string;
    name: string;
    kind: SessionKind;
    activity: string | null;
    templateId: string | null;
    startedAt: string;
    durationSeconds: number | null;
  }[];
  sessionsThisWeek: number;
  lastSession: SessionSummary | null;
  fromHealth: HealthWorkoutSuggestion[];
};

export async function getToday(): Promise<TodayOverview> {
  return apiGet<TodayOverview>("/today");
}

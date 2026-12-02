// Client API wrapper for the Today screen: today's planned templates, what's logged today,
// sessions this week and the last session (days/weeks in the user's timezone, weeks from Monday).
import { apiGet } from "./client";
import type { SessionKind } from "./templates";
import type { SessionDraft, SessionSummary } from "./training-sessions";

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
};

export async function getToday(): Promise<TodayOverview> {
  return apiGet<TodayOverview>("/today");
}

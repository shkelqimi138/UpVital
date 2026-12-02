// Client API wrapper for logged training sessions (strength or timed) and one-tap logging.
// Weights are kg on the wire; screens convert with lib/units.
import { ApiError, apiGet, apiSend } from "./client";
import type { SessionKind } from "./templates";

export type SessionSource = "manual" | "one_tap" | "live";

export type SetEntry = { reps: number; weightKg: number | null; completed: boolean };

export type SessionExercise = {
  exerciseId: string;
  name: string;
  category: string;
  notes: string | null;
  sets: SetEntry[];
};

export type Session = {
  id: string;
  kind: SessionKind;
  name: string;
  activity: string | null;
  templateId: string | null;
  startedAt: string;
  durationSeconds: number | null;
  notes: string | null;
  source: SessionSource;
  healthWorkoutId: string | null;
  exercises: SessionExercise[];
};

export type SessionSummary = {
  id: string;
  kind: SessionKind;
  name: string;
  activity: string | null;
  templateId: string | null;
  startedAt: string;
  durationSeconds: number | null;
  source: SessionSource;
  exerciseCount: number;
  setCount: number;
  volumeKg: number;
};

export type SessionInput = {
  kind: SessionKind;
  name: string;
  activity?: string | null;
  templateId?: string | null;
  startedAt?: string;
  durationSeconds?: number | null;
  notes?: string | null;
  source?: SessionSource;
  /** A UUID made per logging attempt; repeating it returns the first save (no duplicates). */
  clientId?: string | null;
  /** Server version acquired before the first upload, so a wipe can invalidate it. */
  writeVersion?: number;
  exercises: { exerciseId: string; notes?: string | null; sets: SetEntry[] }[];
};

export type NewPr = {
  exerciseId: string;
  exerciseName: string;
  weightKg: number;
  reps: number;
  estimatedOneRepMax: number;
  previousEstimatedOneRepMax: number;
};

export type SaveResult = { id: string; newPrs: NewPr[]; duplicate: boolean };

/** History, newest first. Pass the oldest session you have as `before` for the next page. */
export async function getSessions(
  before?: { startedAt: string; id: string },
  limit = 30,
): Promise<SessionSummary[]> {
  const query = before
    ? `?limit=${limit}&before=${encodeURIComponent(before.startedAt)}&beforeId=${before.id}`
    : `?limit=${limit}`;
  const body = await apiGet<{ sessions: SessionSummary[] }>(`/training-sessions${query}`);
  return body.sessions;
}

export async function getSession(id: string): Promise<Session> {
  const body = await apiGet<{ session: Session }>(`/training-sessions/${id}`);
  return body.session;
}

export async function createSession(input: SessionInput, userId?: string): Promise<SaveResult> {
  return apiSend<SaveResult>("POST", "/training-sessions", input, { userId });
}

export async function getWorkoutWriteVersion(userId: string): Promise<number> {
  const response = await apiGet<{ version: number }>("/training-sessions/write-version", {
    cache: false,
    retry: false,
    userId,
  });
  if (!Number.isSafeInteger(response.version) || response.version < 0) {
    throw new Error("The server did not provide a workout write version.");
  }
  return response.version;
}

/** The server's answer to a session that names a template that's gone — deleted, maybe on another
 *  device (backend/src/lib/training-store.ts, saveSession). */
const UNKNOWN_TEMPLATE = "Unknown template.";

/**
 * Saves a workout you did (Finish, a manual log). If its template was deleted since you started,
 * the workout is saved without the link to it — rather than failing on every try, which would
 * leave Discard as the only way out.
 */
export async function saveWorkout(input: SessionInput, userId?: string): Promise<SaveResult> {
  try {
    return await createSession(input, userId);
  } catch (err) {
    const templateGone = err instanceof ApiError && err.status === 400 && err.message === UNKNOWN_TEMPLATE;
    if (!input.templateId || !templateGone) throw err;
    return createSession({ ...input, templateId: null }, userId);
  }
}

/** Edits a session; fields left out keep their current value. */
export async function updateSession(id: string, changes: Partial<SessionInput>): Promise<SaveResult> {
  return apiSend<SaveResult>("PUT", `/training-sessions/${id}`, changes);
}

export async function deleteSession(id: string): Promise<void> {
  await apiSend("DELETE", `/training-sessions/${id}`);
}

/** The session a template turns into (plan's sets/reps + your last completed weights), unsaved. */
export type SessionDraft = {
  templateId: string;
  kind: SessionKind;
  name: string;
  activity: string | null;
  durationSeconds: number | null;
  exercises: { exerciseId: string; name: string; category: string; notes: string | null; sets: SetEntry[] }[];
};

export async function getTemplatePrefill(templateId: string): Promise<SessionDraft> {
  const body = await apiGet<{ draft: SessionDraft }>(`/templates/${templateId}/prefill`, { cache: false });
  return body.draft;
}

/** One tap: logs the template as done now with your last weights. */
export async function logTemplate(
  templateId: string,
  options: { clientId?: string; startedAt?: string; durationSeconds?: number } = {},
  userId?: string,
): Promise<SaveResult> {
  return apiSend<SaveResult>("POST", `/templates/${templateId}/log`, options, { userId });
}

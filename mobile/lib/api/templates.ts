// Client API wrapper for workout templates ("Monday Session"), the user's own and the built-in
// starters. Weights are kg on the wire; screens convert with lib/units.
import { ApiError, apiGet, apiSend } from "./client";
import type { SaveResult, SessionDraft } from "./training-sessions";

export type SessionKind = "strength" | "timed";

export type TemplateExercise = {
  exerciseId: string;
  name: string;
  category: string;
  sets: number;
  reps: number;
  weightKg: number | null;
};

export type Template = {
  id: string;
  name: string;
  kind: SessionKind;
  activity: string | null;
  description: string | null;
  defaultDurationMinutes: number | null;
  /** ISO weekdays: 1 = Monday … 7 = Sunday. */
  weekdays: number[];
  /** True for a built-in starter (read-only; copy it to edit). */
  starter: boolean;
  exercises: TemplateExercise[];
  /** Last synced session payload for logging without a connection. */
  draft?: SessionDraft;
};

export type TemplateInput = {
  name: string;
  kind: SessionKind;
  activity?: string | null;
  description?: string | null;
  defaultDurationMinutes?: number | null;
  weekdays?: number[];
  exercises: { exerciseId: string; sets: number; reps: number; weightKg: number | null }[];
};

/** Your templates and the starters. `fresh` reads the server only — no offline-cache fallback. */
export async function getTemplates(
  options: { fresh?: boolean } = {},
): Promise<{ mine: Template[]; starters: Template[] }> {
  return apiGet<{ mine: Template[]; starters: Template[] }>(
    "/templates",
    options.fresh ? { cache: false } : {},
  );
}

/** Logs a template with the last weights, using the Health workout's timing when linked. */
export async function logTemplate(
  templateId: string,
  options: { clientId?: string; startedAt?: string; durationSeconds?: number; healthWorkoutId?: string } = {},
  userId?: string,
): Promise<SaveResult> {
  return apiSend<SaveResult>("POST", `/templates/${templateId}/log`, options, { userId });
}

// A create or copy that times out (or drops, or gets a 5xx) may still have been saved. These let a
// retry find that template and use it, instead of adding a second one. Both read the server
// directly: the offline cache predates the attempt, so it could never show the saved template.

/** Ids of your templates right now. Take them before a create/copy, for findSavedTemplate. */
export async function currentTemplateIds(): Promise<Set<string>> {
  const { mine } = await getTemplates({ fresh: true });
  return new Set(mine.map((t) => t.id));
}

/** A template named `name` that isn't in `knownIds` — the one an unclear create/copy saved after
 *  all — or null. Throws if the list can't be read (then it's still unknown). */
export async function findSavedTemplate(name: string, knownIds: Set<string>): Promise<string | null> {
  const { mine } = await getTemplates({ fresh: true });
  return mine.find((t) => t.name === name && !knownIds.has(t.id))?.id ?? null;
}

/** False only when the server clearly turned the request down (4xx, signed out). A timeout,
 *  dropped connection or 5xx may have saved it anyway. */
export function mayHaveSaved(err: unknown): boolean {
  return !(err instanceof ApiError && (err.kind === "client" || err.kind === "auth"));
}

export async function createTemplate(input: TemplateInput): Promise<string> {
  const body = await apiSend<{ id: string }>("POST", "/templates", input);
  return body.id;
}

export async function updateTemplate(id: string, input: TemplateInput): Promise<void> {
  await apiSend("PUT", `/templates/${id}`, input);
}

export async function deleteTemplate(id: string): Promise<void> {
  await apiSend("DELETE", `/templates/${id}`);
}

/** Copies a starter (or one of your templates) into your list; returns the new template's id. */
export async function copyTemplate(id: string): Promise<string> {
  const body = await apiSend<{ id: string }>("POST", `/templates/${id}/copy`);
  return body.id;
}

// Client API wrapper for workout templates ("Monday Session"), the user's own and the built-in
// starters. Weights are kg on the wire; screens convert with lib/units.
import { apiGet, apiSend } from "./client";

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

export async function getTemplates(): Promise<{ mine: Template[]; starters: Template[] }> {
  return apiGet<{ mine: Template[]; starters: Template[] }>("/templates");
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

// Client API wrapper for body weight: entries from Apple Health and ones logged by hand. Used by
// Train → Progress → Body weight and Profile → Personal info. Weights are kg on the wire.
import { apiGet, apiSend } from "./client";

export type WeightEntry = {
  id: string;
  value: number;
  /** "kg"; some older Apple Health entries carry "lb". */
  unit: string;
  /** ISO date-time. */
  date: string;
  /** "manual" when logged by hand (only those can be deleted); otherwise synced from Apple Health. */
  data_source: string;
};

/** The 20 most recent entries, newest first. */
export async function getWeightEntries(): Promise<WeightEntry[]> {
  const body = await apiGet<{ entries: WeightEntry[] }>("/weight");
  return body.entries;
}

/** Every entry from the last `days` days (1–36500), newest first. `cache: false` right after a
 *  save or delete, so a failed reload says so instead of showing the list from before it. */
export async function getWeightHistory(
  days: number,
  options: { cache?: boolean } = {},
): Promise<WeightEntry[]> {
  const body = await apiGet<{ entries: WeightEntry[] }>(`/weight?days=${days}`, { cache: options.cache });
  return body.entries;
}

/** `clientId` is this save's id: sending it again (a retry) returns the first entry, not a copy. */
export async function logWeight(input: {
  weightKg: number;
  date: string;
  clientId: string;
}): Promise<string> {
  const body = await apiSend<{ id: string }>("POST", "/weight", input);
  return body.id;
}

/** Only entries logged by hand can be deleted; Apple Health ones are managed in Health. */
export async function deleteWeight(id: string): Promise<void> {
  await apiSend("DELETE", `/weight/${id}`);
}

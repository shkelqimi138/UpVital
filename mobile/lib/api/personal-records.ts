// Client API wrapper for PRs: your best lift per exercise, one exercise's progress over time, and
// PRs entered by hand. Weights are kg on the wire; screens convert with lib/units.
import { apiGet, apiSend } from "./client";

export type PersonalRecord = {
  exerciseId: string;
  exerciseName: string;
  category: string;
  weightKg: number;
  reps: number;
  estimatedOneRepMax: number;
  /** YYYY-MM-DD, in the user's timezone. */
  achievedOn: string;
  /** Set when the best lift is from a logged workout. */
  sessionId: string | null;
  /** Set when the best lift is a PR entered by hand. */
  recordId: string | null;
  heaviestKg: number;
};

export type ProgressPoint = {
  /** YYYY-MM-DD, in the user's timezone. */
  date: string;
  estimatedOneRepMax: number;
  topWeightKg: number;
  /** Reps of a PR entered by hand; null for a workout (absent from servers before phase 3a). */
  reps?: number | null;
  sessionId: string | null;
  recordId: string | null;
};

export type PersonalRecordInput = {
  exerciseId: string;
  weightKg: number;
  reps: number;
  achievedOn: string;
  notes: string | null;
};

export async function getPersonalRecords(): Promise<PersonalRecord[]> {
  const body = await apiGet<{ records: PersonalRecord[] }>("/personal-records");
  return body.records;
}

/** Oldest first: each logged workout's best set for the exercise, plus PRs entered by hand. */
export async function getExerciseProgress(exerciseId: string): Promise<ProgressPoint[]> {
  const body = await apiGet<{ points: ProgressPoint[] }>(`/personal-records/${exerciseId}/history`);
  return body.points;
}

export async function addPersonalRecord(input: PersonalRecordInput): Promise<string> {
  const body = await apiSend<{ id: string }>("POST", "/personal-records", input);
  return body.id;
}

/** Only PRs entered by hand can be deleted; a workout's PR goes when that workout is edited. */
export async function deletePersonalRecord(id: string): Promise<void> {
  await apiSend("DELETE", `/personal-records/${id}`);
}

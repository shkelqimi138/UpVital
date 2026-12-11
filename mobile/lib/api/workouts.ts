// Client API wrapper for fetching Health workouts and dismissing their Today suggestions.
import { apiGet, apiSend } from "./client";

export type Workout = {
  id: string;
  workout_type: string;
  start_date: string;
  end_date: string;
  duration_seconds: number | null;
  calories: number | null;
  avg_heart_rate: number | null;
  max_heart_rate: number | null;
  raw_data: unknown;
};

export async function getWorkouts(date?: string): Promise<Workout[]> {
  const body = await apiGet<{ workouts: Workout[] }>(date ? `/workouts?date=${date}` : "/workouts");
  return body.workouts;
}

export async function dismissHealthWorkout(id: string, userId?: string): Promise<void> {
  await apiSend("POST", `/workouts/${id}/dismiss`, undefined, { userId });
}

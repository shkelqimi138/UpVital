// Client API wrapper for the exercise library: built-in exercises plus the user's custom ones.
import { apiGet, apiSend } from "./client";

export type Exercise = {
  id: string;
  name: string;
  category: string;
  muscle: string | null;
  equipment: string | null;
  instructions: string | null;
  /** True for the user's own exercises (editable); false for built-ins. */
  custom: boolean;
};

export type ExerciseInput = {
  name: string;
  category: string;
  muscle?: string | null;
  equipment?: string | null;
  instructions?: string | null;
};

export async function getExercises(): Promise<Exercise[]> {
  const body = await apiGet<{ exercises: Exercise[] }>("/exercises");
  return body.exercises;
}

export async function createExercise(input: ExerciseInput): Promise<Exercise> {
  const body = await apiSend<{ exercise: Exercise }>("POST", "/exercises", input);
  return body.exercise;
}

export async function updateExercise(id: string, input: Partial<ExerciseInput>): Promise<Exercise> {
  const body = await apiSend<{ exercise: Exercise }>("PATCH", `/exercises/${id}`, input);
  return body.exercise;
}

/** Removes a custom exercise from the library. Past sessions and templates that use it keep it. */
export async function deleteExercise(id: string): Promise<void> {
  await apiSend("DELETE", `/exercises/${id}`);
}

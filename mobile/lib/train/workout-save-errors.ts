// Decides what the workout outbox does with a failed upload: retry later, wait for sign-in, drop
// it (the account's workout data was deleted after it was queued) or show it as failed.
import { ApiError } from "../api/api-error";
import { friendlyMessage } from "../net-errors";

export const WORKOUT_DATA_DELETED = "workout_data_deleted";
export const HEALTH_WORKOUT_UNAVAILABLE = "This Apple Health workout is no longer available.";
/** What servers before the `code` field send; still matched until every client talks to a new one. */
const WORKOUT_DATA_DELETED_MESSAGE = "Workout data was deleted.";

export type SaveErrorAction =
  | { kind: "retry" | "pause" | "discard" }
  | { kind: "reject"; message: string }
  | { kind: "resolve_health"; message?: string };

export function workoutSaveErrorAction(error: unknown): SaveErrorAction {
  if (!(error instanceof ApiError)) return { kind: "retry" };
  if (error.status === 409 && error.code === "health_workout_linked") {
    return { kind: "resolve_health" };
  }
  if (error.status === 404 && error.code === "health_workout_not_found") {
    return { kind: "resolve_health", message: HEALTH_WORKOUT_UNAVAILABLE };
  }
  if (
    error.status === 409 &&
    (error.code === WORKOUT_DATA_DELETED || error.message === WORKOUT_DATA_DELETED_MESSAGE)
  ) {
    return { kind: "discard" };
  }
  if (error.kind === "auth") return { kind: "pause" };
  if (error.kind === "client" && error.status !== 429) {
    return { kind: "reject", message: friendlyMessage(error) };
  }
  return { kind: "retry" };
}

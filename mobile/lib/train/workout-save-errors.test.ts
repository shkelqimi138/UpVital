// Tests for how failed workout uploads are handled and the account check on deferred writes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, assertSessionOwner } from "../api/api-error";
import {
  HEALTH_WORKOUT_UNAVAILABLE,
  WORKOUT_DATA_DELETED,
  workoutSaveErrorAction,
} from "./workout-save-errors";

test("a queued write is refused under another account's session", () => {
  assert.throws(
    () => assertSessionOwner("user-a", "user-b"),
    (err: unknown) => err instanceof ApiError && err.kind === "auth",
  );
  assert.doesNotThrow(() => assertSessionOwner("user-a", "user-a"));
  // Ordinary calls don't name an owner and use whoever is signed in.
  assert.doesNotThrow(() => assertSessionOwner(undefined, "user-b"));
});

test("the wrong account pauses the queue instead of failing the workout", () => {
  let refusal: unknown;
  try {
    assertSessionOwner("user-a", "user-b");
  } catch (err) {
    refusal = err;
  }
  assert.deepEqual(workoutSaveErrorAction(refusal), { kind: "pause" });
});

test("a wipe after queueing drops the workout, by code or by an older server's message", () => {
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "Reworded.", 409, WORKOUT_DATA_DELETED)), {
    kind: "discard",
  });
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "Workout data was deleted.", 409)), {
    kind: "discard",
  });
  // Any other conflict is shown to the user, not silently dropped.
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "That already exists.", 409)), {
    kind: "reject",
    message: "That already exists.",
  });
});

test("network, server and rate-limit failures are retried", () => {
  assert.deepEqual(workoutSaveErrorAction(new ApiError("offline", "Offline")), { kind: "retry" });
  assert.deepEqual(workoutSaveErrorAction(new ApiError("server", "Oops", 503)), { kind: "retry" });
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "Slow down", 429)), { kind: "retry" });
  assert.deepEqual(workoutSaveErrorAction(new Error("socket hang up")), { kind: "retry" });
});

test("the Health link conflict is quiet and a missing workout has a short message", () => {
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "Conflict", 409, "health_workout_linked")), {
    kind: "resolve_health",
  });
  assert.deepEqual(
    workoutSaveErrorAction(new ApiError("client", "Not found", 404, "health_workout_not_found")),
    { kind: "resolve_health", message: HEALTH_WORKOUT_UNAVAILABLE },
  );
  assert.deepEqual(workoutSaveErrorAction(new ApiError("client", "Template deleted.", 404)), {
    kind: "reject",
    message: "Template deleted.",
  });
});

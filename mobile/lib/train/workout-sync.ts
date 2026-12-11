// Connects the workout outbox to device storage, the API and reconnect events for the signed-in app.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Network from "expo-network";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ApiError } from "../api/client";
import { logTemplate } from "../api/templates";
import { getWorkoutWriteVersion, saveWorkout } from "../api/training-sessions";
import { useAuth } from "../auth/auth-context";
import { clearLiveDraft, loadLiveDraft, saveLiveDraft } from "./live-storage";
import { workoutSaveErrorAction } from "./workout-save-errors";
import { draftForAccount, entriesForAccount, type MergeVersions } from "../auth/guest-merge-rules";
import { elapsedSeconds } from "./live-draft";
import { sessionInputFromForm } from "./session-form";

import { EMPTY_OUTBOX, WorkoutOutbox, type WorkoutSave } from "./workout-outbox";

const RETRY_MS = 15_000;
/** The server's longest session (training_sessions.duration_seconds). */
const MAX_SESSION_SECONDS = 86_400;
const outboxes = new Map<string, WorkoutOutbox>();

export function getWorkoutOutbox(userId: string): WorkoutOutbox {
  const existing = outboxes.get(userId);
  if (existing) return existing;

  const key = `upvital.workout-outbox.v1.${userId}`;
  const legacyKey = `upvital.cache.v1.${userId}:workout-outbox`;
  const outbox = new WorkoutOutbox({
    read: async () => {
      const stored = await AsyncStorage.getItem(key);
      const legacy = stored === null ? await AsyncStorage.getItem(legacyKey) : null;
      if (legacy) {
        await AsyncStorage.setItem(key, legacy);
        await AsyncStorage.removeItem(legacyKey);
      }
      const raw = stored ?? legacy;
      const entries = raw
        ? (JSON.parse(raw) as { save: WorkoutSave; error?: string; writeVersion?: number }[])
        : [];
      return entries.map((entry) =>
        entry.save.kind === "template" && !entry.save.healthWorkoutId
          ? {
              ...entry,
              error:
                "This workout was queued without its exercises and weights. Log it again from the template.",
            }
          : entry,
      );
    },
    write: async (entries) => {
      if (entries.length) await AsyncStorage.setItem(key, JSON.stringify(entries));
      else await AsyncStorage.multiRemove([key, legacyKey]);
    },
    getWriteVersion: () => getWorkoutWriteVersion(userId),
    send: async (save, writeVersion) => {
      const { clientId, startedAt } = save;
      let result;
      if (save.kind === "session") {
        result = await saveWorkout({ ...save.input, clientId, startedAt, writeVersion }, userId);
      } else {
        const { templateId, durationSeconds, healthWorkoutId } = save;
        if (!healthWorkoutId) throw new ApiError("client", "The original workout is unavailable.");
        result = await logTemplate(
          templateId,
          { clientId, startedAt, durationSeconds, healthWorkoutId },
          userId,
        );
      }
      if (!result?.id || !Array.isArray(result.newPrs)) {
        throw new Error("The server did not confirm the workout save.");
      }
      if (save.kind === "session" && save.input.source === "live") {
        // Also retire a draft if the app closed between persisting Finish and clearing the draft.
        await clearLiveDraft(userId, clientId);
      }
      return result;
    },
    onError: workoutSaveErrorAction,
  });
  outboxes.set(userId, outbox);
  return outbox;
}

/** After a guest is merged into an account (Phase 4b): its workouts still waiting to upload move
 *  to the account's queue, pointed at the account's exercises, and upload as the account. The
 *  guest's copy is only cleared once the account's queue has them. A workout in progress moves
 *  too; if the account already has one on this phone, the guest's is queued as a finished workout
 *  instead (or, when it can't be finished, waits until the account's is done). Throws (nothing
 *  cleared) when the hand-over fails. */
export async function moveGuestPhoneData(
  guestId: string,
  accountId: string,
  exerciseMap: Readonly<Record<string, string>>,
  versions: MergeVersions = {},
): Promise<void> {
  const account = getWorkoutOutbox(accountId);
  const guest = getWorkoutOutbox(guestId);
  await guest.load();
  const entries = entriesForAccount(guest.getSnapshot().entries, exerciseMap, versions);

  const draft = await loadLiveDraft(guestId);
  const moved = draft ? draftForAccount(draft, exerciseMap) : null;
  if (moved && (await loadLiveDraft(accountId))) {
    const result = sessionInputFromForm(moved.form, moved.unit, {
      durationSeconds: Math.min(elapsedSeconds(moved), MAX_SESSION_SECONDS),
    });
    // One that can't be saved as finished stays with the guest (moving it would lose it) until
    // the account's own workout is done.
    if (!result.ok) {
      throw new Error(
        "Finish or discard the workout you have in progress, then tap Try again to move this phone's workouts.",
      );
    }
    entries.push({
      save: {
        kind: "session",
        clientId: moved.clientId,
        name: result.value.name,
        templateId: result.value.templateId ?? null,
        startedAt: moved.startedAt,
        input: { ...result.value, source: "live" },
      },
      ...(versions.accountWriteVersion === undefined ? {} : { writeVersion: versions.accountWriteVersion }),
    });
  } else if (moved) {
    await saveLiveDraft(accountId, moved);
    if ((await loadLiveDraft(accountId))?.clientId !== moved.clientId) {
      throw new Error("Couldn't move this phone's workout in progress. Please try again.");
    }
  }

  if (entries.length && !(await account.adopt(entries))) {
    throw new Error("Couldn't move this phone's unsent workouts. Please try again.");
  }
  await guest.discard();
  if (draft) await clearLiveDraft(guestId, draft.clientId);
}

const emptySnapshot = () => EMPTY_OUTBOX;
const noSubscription = () => () => {};

export function useWorkoutOutbox() {
  const { session, signedIn } = useAuth();
  const userId = signedIn ? session?.user.id : undefined;
  const outbox = userId ? getWorkoutOutbox(userId) : null;
  const snapshot = useSyncExternalStore(
    outbox?.subscribe ?? noSubscription,
    outbox?.getSnapshot ?? emptySnapshot,
  );
  return { outbox, snapshot, userId };
}

export function useWorkoutOutboxSync(userId: string | null, accessToken: string | undefined) {
  useEffect(() => {
    if (!userId || !accessToken) return;
    const outbox = getWorkoutOutbox(userId);
    let disposed = false;
    let online = false;
    let active = AppState.currentState === "active";
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canSend = () => !disposed && online && active;

    function schedule(delay = 0) {
      const { entries, foregroundId } = outbox.getSnapshot();
      if (!canSend() || running || timer || foregroundId || !entries.some((entry) => !entry.error)) return;
      timer = setTimeout(async () => {
        timer = undefined;
        if (!canSend()) return;
        running = true;
        let retry = false;
        try {
          retry = await outbox.sync(canSend);
        } catch {
          retry = true;
        } finally {
          running = false;
        }
        if (retry) schedule(RETRY_MS);
      }, delay);
    }

    function resume() {
      clearTimeout(timer);
      timer = undefined;
      schedule();
    }

    let networkChanged = false;
    function setNetwork(state: Network.NetworkState) {
      online = state.isConnected !== false && state.isInternetReachable !== false;
      resume();
    }

    const network = Network.addNetworkStateListener((state) => {
      networkChanged = true;
      setNetwork(state);
    });
    void Network.getNetworkStateAsync().then(
      (state) => {
        if (!networkChanged) setNetwork(state);
      },
      () => {
        if (!networkChanged) setNetwork({});
      },
    );
    const app = AppState.addEventListener("change", (state) => {
      active = state === "active";
      resume();
    });
    const unsubscribe = outbox.subscribe(() => schedule());
    void outbox.load().then(
      () => schedule(),
      () => {},
    );

    return () => {
      disposed = true;
      clearTimeout(timer);
      network.remove();
      app.remove();
      unsubscribe();
    };
  }, [userId, accessToken]);
}

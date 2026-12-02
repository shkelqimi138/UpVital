// Connects the workout outbox to device storage, the API and reconnect events for the signed-in app.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Network from "expo-network";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ApiError, friendlyMessage } from "../api/client";
import { getWorkoutWriteVersion, saveWorkout } from "../api/training-sessions";
import { useAuth } from "../auth/auth-context";
import { clearLiveDraft } from "./live-storage";
import { EMPTY_OUTBOX, WorkoutOutbox, type WorkoutSave } from "./workout-outbox";

const RETRY_MS = 15_000;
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
        entry.save.kind === "template"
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
      if (save.kind !== "session") throw new ApiError("client", "The original workout is unavailable.");
      const { clientId, startedAt } = save;
      const result = await saveWorkout({ ...save.input, clientId, startedAt, writeVersion }, userId);
      if (!result?.id || !Array.isArray(result.newPrs)) {
        throw new Error("The server did not confirm the workout save.");
      }
      if (save.input.source === "live") {
        // Also retire a draft if the app closed between persisting Finish and clearing the draft.
        await clearLiveDraft(userId, clientId);
      }
      return result;
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        error.message === "Workout data was deleted."
      ) {
        return { kind: "discard" };
      }
      if (error instanceof ApiError && error.kind === "auth") return { kind: "pause" };
      if (error instanceof ApiError && error.kind === "client" && error.status !== 429) {
        return { kind: "reject", message: friendlyMessage(error) };
      }
      return { kind: "retry" };
    },
  });
  outboxes.set(userId, outbox);
  return outbox;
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

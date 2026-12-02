// Starting a live workout (Start on a template, or "Do this workout again" on a saved one). Only
// one workout can be in progress: if there's already one, asks whether to resume it or discard
// it. The new workout is saved on the phone before its screen opens, so it can't be lost.
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { friendlyMessage } from "../api/client";
import { useAuth } from "../auth/auth-context";
import { usePreferences } from "../preferences";
import type { WeightUnit } from "../units";
import { newLiveDraft, type LiveDraft } from "./live-draft";
import { loadLiveDraft, saveLiveDraft } from "./live-storage";
import { cancelRestAlert } from "./rest-timer";
import type { SessionForm } from "./session-form";
import { getWorkoutOutbox } from "./workout-sync";

type Choice = "resume" | "replace" | "cancel";

function askAboutCurrent(current: LiveDraft): Promise<Choice> {
  return new Promise((resolve) => {
    Alert.alert(
      "Workout in progress",
      `You haven’t finished “${current.form.name}” yet. Resume it, or discard it and start this one?`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve("cancel") },
        { text: "Discard it", style: "destructive", onPress: () => resolve("replace") },
        { text: "Resume", onPress: () => resolve("resume") },
      ],
      { cancelable: true, onDismiss: () => resolve("cancel") },
    );
  });
}

export function useStartLive() {
  const router = useRouter();
  const { session } = useAuth();
  const { weight: unit } = usePreferences();
  const userId = session?.user.id ?? null;
  const busyRef = useRef(false);
  /** Which start is loading (the caller's key), for its spinner. */
  const [starting, setStarting] = useState<string | null>(null);

  const openLive = useCallback(() => router.push("/train/session/live"), [router]);

  /** Builds the workout with `build` (it may fetch) and opens it. Returns an error message to show,
   *  or null. */
  const start = useCallback(
    async (key: string, build: (unit: WeightUnit) => Promise<SessionForm>): Promise<string | null> => {
      if (busyRef.current || !userId) return null;
      busyRef.current = true;
      setStarting(key);
      try {
        const outbox = getWorkoutOutbox(userId);
        const [draft] = await Promise.all([loadLiveDraft(userId), outbox.load().catch(() => {})]);
        const finishing = draft && outbox.canReplaceDraft(draft.clientId);
        const current = finishing ? null : draft;
        if (current) {
          const choice = await askAboutCurrent(current);
          if (choice === "cancel") return null;
          if (choice === "resume") {
            openLive();
            return null;
          }
        }
        // Built before the old workout is touched: if this fails (offline), the old one is still
        // there to resume.
        const form = await build(unit);
        if (draft) await cancelRestAlert(draft.restNotificationId);
        // Replaces the old workout (one per account, same key).
        await saveLiveDraft(userId, newLiveDraft(form, unit));
        openLive();
        return null;
      } catch (err) {
        return friendlyMessage(err);
      } finally {
        busyRef.current = false;
        setStarting(null);
      }
    },
    [userId, unit, openLive],
  );

  return { start, starting, openLive };
}

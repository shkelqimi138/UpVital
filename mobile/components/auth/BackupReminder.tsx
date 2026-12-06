// One-time nudge on Today for guests: once they've saved a few workouts, show the "Back up your
// workouts" card until they sign up or tap "Not now" (remembered per guest on this phone).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { getSessions } from "../../lib/api/training-sessions";
import { useAuth } from "../../lib/auth/auth-context";
import { BackupCard } from "./BackupCard";

/** Shown after this many saved workouts. */
const AFTER_WORKOUTS = 3;
const dismissedKey = (userId: string) => `upvital.backup-reminder-dismissed.v1.${userId}`;

/** `refreshKey` changes when a workout may have been saved (Today passes the outbox revision). */
export function BackupReminder({ refreshKey }: { refreshKey: number }) {
  const { isGuest, session } = useAuth();
  const userId = isGuest ? (session?.user.id ?? null) : null;
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!userId) {
      setShow(false);
      return;
    }
    let active = true;
    (async () => {
      if (await AsyncStorage.getItem(dismissedKey(userId))) return;
      const recent = await getSessions(undefined, AFTER_WORKOUTS);
      if (active) setShow(recent.length >= AFTER_WORKOUTS);
    })().catch(() => {}); // offline or a failed read: just don't nudge this time
    return () => {
      active = false;
    };
  }, [userId, refreshKey]);

  if (!show || !userId) return null;
  return (
    <BackupCard
      onDismiss={() => {
        setShow(false);
        void AsyncStorage.setItem(dismissedKey(userId), "1");
      }}
    />
  );
}

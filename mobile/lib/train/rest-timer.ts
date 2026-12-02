// The rest timer's lock-screen alert: a local notification scheduled for when the rest ends (no
// server involved). Without notification permission the timer still runs on screen.
import * as Notifications from "expo-notifications";

/** Marks our rest alerts among the app's scheduled notifications. */
const REST_ALERT = "rest-alert";

/** Asks for notification permission if it was never asked. Never throws. */
export async function ensureRestAlertPermission(): Promise<void> {
  try {
    const { status, canAskAgain } = await Notifications.getPermissionsAsync();
    if (status === "undetermined" && canAskAgain) await Notifications.requestPermissionsAsync();
  } catch {
    // The on-screen timer works either way.
  }
}

/** Schedules "Rest's over" in `seconds`. Returns its id, or null if it couldn't be scheduled. */
export async function scheduleRestAlert(seconds: number, nextUp: string | null): Promise<string | null> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return null;
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: "Rest’s over",
        body: nextUp ? `Next: ${nextUp}` : "Time for your next set.",
        sound: "default",
        data: { kind: REST_ALERT },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: Math.max(1, seconds),
      },
    });
  } catch {
    return null;
  }
}

export async function cancelRestAlert(id: string | null): Promise<void> {
  if (!id) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // Already delivered or gone.
  }
}

/** Cancels every rest alert still to come. Run with clearApiCache (sign-out, account deletion,
 *  "Delete my data"), which drops the workout in progress — its alert mustn't fire after. */
export async function cancelAllRestAlerts(): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .filter((n) => n.content.data?.kind === REST_ALERT)
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
  } catch {
    // Best effort, like the rest of the wipe.
  }
}

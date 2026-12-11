import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { apiSend } from "./api/client";

// The token this phone last registered, so logout can remove it even after iOS notifications
// were switched off (iOS then no longer hands the token out).
const REGISTERED_TOKEN_KEY = "upvital.push-token.v1";

/** iOS's answer for this phone: "denied" only once the person tapped Don't Allow (or turned
 *  notifications off in Settings); "undetermined" while the prompt hasn't been answered. */
export async function notificationStatus(): Promise<"granted" | "denied" | "undetermined"> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "granted" : status === "denied" ? "denied" : "undetermined";
}

/** Whether iOS lets UpVital show notifications on this phone. */
export async function notificationsAllowed(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted";
}

/** Registers this phone for pushes only if iOS already allows them (never asks): for app
 *  returns, e.g. after notifications were switched on in iOS Settings. */
export async function registerIfAllowed(): Promise<void> {
  if (await notificationsAllowed()) await registerForPushNotifications();
}

/**
 * Requests notification permission and registers the device's APNs push token with the backend,
 * which sends pushes straight to Apple (no third-party push service). Resolves false, quietly, if
 * permission is denied.
 */
export async function registerForPushNotifications(): Promise<boolean> {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let status = existingStatus;
  if (status !== "granted") {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }
  if (status !== "granted") return false;

  const { data: token } = await Notifications.getDevicePushTokenAsync();
  if (typeof token !== "string") return true;

  // Registration is background housekeeping — a failure must not interrupt the user.
  await apiSend("POST", "/push-token", { token })
    .then(() => AsyncStorage.setItem(REGISTERED_TOKEN_KEY, token))
    .catch(() => {});
  return true;
}

/** Removes this phone's token from the account on logout, so a signed-out phone gets no more
 *  pushes (they carry the start of a health insight). Callers don't let it hold up the logout. */
export async function unregisterPushToken(): Promise<void> {
  let token = await AsyncStorage.getItem(REGISTERED_TOKEN_KEY).catch(() => null);
  if (!token && (await notificationsAllowed())) {
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data === "string") token = data;
  }
  if (!token) return;
  await apiSend("DELETE", "/push-token", { token });
  await AsyncStorage.removeItem(REGISTERED_TOKEN_KEY).catch(() => {});
}

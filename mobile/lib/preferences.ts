// App preferences (units, clock), kept on this device per account — no server round-trip,
// nothing in the database. A tiny store read with usePreferences(); setPreference() saves and
// notifies. Another account signing in on the same phone starts from its own (or the defaults).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getCalendars } from "expo-localization";
import { AppState } from "react-native";
import { useSyncExternalStore } from "react";
import { setUse24HourClock } from "./format-time";
import { DEFAULT_PREFERENCES, parsePreferences, resolveClock, type Preferences } from "./preferences-core";

const STORAGE_KEY_PREFIX = "upvital.preferences.v1";

let current: Preferences = DEFAULT_PREFERENCES;
// Storage key of the signed-in user; null while signed out (defaults, nothing saved).
let currentKey: string | null = null;
const listeners = new Set<() => void>();

/** The phone's own 12/24-hour setting (Settings → General → Date & Time), or null if unknown. */
function phoneUses24h(): boolean | null {
  try {
    return getCalendars()[0]?.uses24hourClock ?? null;
  } catch {
    return null;
  }
}

let resolvedClock: boolean | null = resolveClock(DEFAULT_PREFERENCES.clock, phoneUses24h());
setUse24HourClock(resolvedClock);

function emit() {
  // Every time on screen reads the clock from lib/format-time, so keep it in step first.
  resolvedClock = resolveClock(current.clock, phoneUses24h());
  setUse24HourClock(resolvedClock);
  for (const listener of listeners) listener();
}

// "Phone setting" follows a 12/24-hour change made in iOS Settings while the app was away: a new
// snapshot re-renders every screen that reads preferences.
AppState.addEventListener("change", (state) => {
  if (state !== "active" || current.clock !== "auto") return;
  if (resolveClock("auto", phoneUses24h()) === resolvedClock) return;
  current = { ...current };
  emit();
});

/** Loads this user's saved preferences (the defaults when signed out). Called whenever the
 *  session changes. */
export async function loadPreferences(userId: string | null): Promise<void> {
  const key = userId ? `${STORAGE_KEY_PREFIX}:${userId}` : null;
  currentKey = key;
  let next = DEFAULT_PREFERENCES;
  if (key) {
    try {
      next = parsePreferences(await AsyncStorage.getItem(key));
    } catch {
      next = DEFAULT_PREFERENCES;
    }
  }
  if (currentKey !== key) return; // the session changed again while this was loading
  current = next;
  emit();
}

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  current = { ...current, [key]: value };
  emit();
  if (currentKey) AsyncStorage.setItem(currentKey, JSON.stringify(current)).catch(() => {});
}

/** Another account's saved preferences on this phone, or null when it has none saved here. */
export async function readStoredPreferences(userId: string): Promise<Preferences | null> {
  const raw = await AsyncStorage.getItem(`${STORAGE_KEY_PREFIX}:${userId}`).catch(() => null);
  return raw ? parsePreferences(raw) : null;
}

/** Saves `prefs` for `userId` (a merged guest's units, Phase 4b); applies them now if that's the
 *  signed-in user. Throws when they couldn't be saved. */
export async function saveStoredPreferences(userId: string, prefs: Preferences): Promise<void> {
  const key = `${STORAGE_KEY_PREFIX}:${userId}`;
  await AsyncStorage.setItem(key, JSON.stringify(prefs));
  if (currentKey === key) {
    current = prefs;
    emit();
  }
}

/** Removes saved preferences from this phone (on account deletion): the signed-in user's, or
 *  `userId`'s when given. */
export async function forgetPreferences(userId?: string): Promise<void> {
  const key = userId ? `${STORAGE_KEY_PREFIX}:${userId}` : currentKey;
  if (key) await AsyncStorage.removeItem(key).catch(() => {});
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribe, () => current);
}

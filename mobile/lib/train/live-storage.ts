// Keeps the workout in progress on the phone (see live-draft.ts). One per account. Stored under the
// API cache's key prefix on purpose: signing out, deleting the account and "Delete my data" all
// run clearApiCache(), which then drops it too (and cancels its rest alert).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseLiveDraft, type LiveDraft } from "./live-draft";

const key = (userId: string) => `upvital.cache.v1.${userId}:live-workout`;

export async function loadLiveDraft(userId: string): Promise<LiveDraft | null> {
  try {
    return parseLiveDraft(await AsyncStorage.getItem(key(userId)));
  } catch {
    return null;
  }
}

export async function saveLiveDraft(userId: string, draft: LiveDraft): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId), JSON.stringify(draft));
  } catch {
    // A full disk mustn't break the workout on screen; only the kill-survival is lost.
  }
}

export async function clearLiveDraft(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key(userId));
  } catch {
    // best effort
  }
}

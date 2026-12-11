// Saves Apple Health dismisses that couldn't be sent, per account, so Today can send them the
// next time that account is signed in (app/(tabs)/index.tsx). Rules are in health-dismiss.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { addPendingDismissal, parsePendingDismissals } from "./health-dismiss";

const keyFor = (userId: string) => `upvital.healthDismissals.${userId}`;

export async function readPendingDismissals(userId: string): Promise<string[]> {
  try {
    return parsePendingDismissals(await AsyncStorage.getItem(keyFor(userId)));
  } catch {
    return [];
  }
}

export async function savePendingDismissal(userId: string, workoutId: string): Promise<void> {
  try {
    const ids = await readPendingDismissals(userId);
    await AsyncStorage.setItem(keyFor(userId), JSON.stringify(addPendingDismissal(ids, workoutId)));
  } catch {
    // Storage full or unavailable: the card just comes back and can be dismissed again.
  }
}

export async function removePendingDismissals(userId: string, workoutIds: readonly string[]): Promise<void> {
  try {
    const remove = new Set(workoutIds);
    const ids = (await readPendingDismissals(userId)).filter((id) => !remove.has(id));
    if (ids.length) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(ids));
    else await AsyncStorage.removeItem(keyFor(userId));
  } catch {
    // Left in place: the next send gets a 404 or succeeds again, both harmless.
  }
}

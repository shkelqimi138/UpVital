// API client to delete the account, wipe health data and send the password-changed email
import { supabase } from "../auth/supabase";
import { getWorkoutOutbox } from "../train/workout-sync";
import { ApiError, apiSend, clearApiCache } from "./client";

async function eraseAccountData(action: (userId: string) => Promise<void>): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new ApiError("auth", "You're signed out. Please log in again.");
  await getWorkoutOutbox(userId).eraseAfter(() => action(userId));
  await clearApiCache(userId);
}

/** Deletes the Supabase Auth user and, via cascade, every row of the user's data. Irreversible.
 *  `email` is the user's own address, re-typed as confirmation; the backend verifies it matches
 *  the account before deleting, and emails a closure notice afterwards. */
/** `appleAuthorizationCode` (Apple-ID accounts): a fresh code from Apple, so the server can also
 *  revoke the Sign in with Apple link. */
export async function deleteAccount(email: string, appleAuthorizationCode?: string): Promise<void> {
  await eraseAccountData((userId) =>
    apiSend("DELETE", "/account", { email, appleAuthorizationCode }, { userId }),
  );
}

/** Wipes the user's health and training data but KEEPS the account and
 *  settings. The app is empty until the next sync re-imports from Apple Health. */
export async function wipeMyData(): Promise<void> {
  await eraseAccountData((userId) => apiSend("POST", "/account/wipe-data", undefined, { userId }));
}

/** Asks the backend to send the "your password was changed" security email. Best-effort — the
 *  password change already happened client-side; a failure here must not surface as an error. */
export async function notifyPasswordChanged(): Promise<void> {
  await apiSend("POST", "/account/notify-password-change").catch(() => {});
}

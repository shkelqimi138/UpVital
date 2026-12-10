// API client to delete the account, wipe health data and send the password-changed email
import { supabase } from "../auth/supabase";
import { getWorkoutOutbox } from "../train/workout-sync";
import { ApiError, apiSend, apiSendWithToken, clearApiCache } from "./client";

async function eraseAccountData(
  action: (userId: string) => Promise<void>,
  expectedUserId?: string,
): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new ApiError("auth", "You're signed out. Please log in again.");
  if (expectedUserId && userId !== expectedUserId) {
    throw new ApiError("auth", "Log in to the account you want to delete and try again.");
  }
  await getWorkoutOutbox(userId).eraseAfter(() => action(userId));
  await clearApiCache(userId);
  return userId;
}

/** Deletes the Supabase Auth user and, via cascade, every row of the user's data. Irreversible.
 *  `email` is the user's own address, re-typed as confirmation; the backend verifies it matches
 *  the account before deleting, and emails a closure notice afterwards. */
/** `appleAuthorizationCode` (Apple-ID accounts): a fresh code from Apple, so the server can also
 *  revoke the Sign in with Apple link. */
export function deleteAccount(
  email: string,
  appleAuthorizationCode?: string,
  expectedUserId?: string,
): Promise<string> {
  return eraseAccountData(
    (userId) => apiSend("DELETE", "/account", { email, appleAuthorizationCode }, { userId }),
    expectedUserId,
  );
}

/** Deletes a waiting guest with its saved token. The server requires an email for upgraded accounts. */
export function deleteGuestAccount(accessToken: string): Promise<void> {
  return apiSendWithToken(accessToken, "DELETE", "/account");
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

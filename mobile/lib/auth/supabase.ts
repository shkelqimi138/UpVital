// Configured Supabase client (publishable key) for the mobile app's auth and queries
import "react-native-url-polyfill/auto";
import { createClient, type Session } from "@supabase/supabase-js";
import { SecureStorageAdapter } from "./secure-storage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error("EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are not set");
}

// Preserve Supabase's default key so existing installs keep their session.
const storageKey = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    // Tokens are stored in the iOS Keychain (encrypted at rest), not plaintext AsyncStorage.
    storage: SecureStorageAdapter,
    storageKey,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    // PKCE: email links (password reset especially) carry a one-time code that only works with
    // the secret this phone stored when it asked for the email — never the session tokens. So a
    // link grabbed by another app on the upvital:// scheme, or a crafted link carrying someone
    // else's tokens, can't sign anyone in. The reset screen swaps the code for a session.
    flowType: "pkce",
  },
});

/** Put back the guest session the app saved before opening the reset link. */
export async function saveOfflineGuestSession(session: Session): Promise<void> {
  const raw = JSON.stringify(session);
  await SecureStorageAdapter.setItem(storageKey, raw);
  if ((await SecureStorageAdapter.getItem(storageKey)) !== raw) {
    throw new Error("Couldn't restore this phone's guest session.");
  }
}

/** Checks a login before replacing the app's active session. Tokens live only in memory. */
export function createTemporaryAuth(): typeof supabase.auth {
  return createClient(supabaseUrl!, supabaseKey!, {
    auth: {
      storageKey: "upvital.login-check",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
}

// React context/provider for the Supabase auth session (a real login or the hidden guest account), plus
// the useAuth hook
import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { registerIfAllowed } from "../push";
import { jwtSessionId } from "./jwt";
import { cancelRecoverySession, type ResetGuest } from "./reset-cancel";
import { readResetSessionId, writeResetSessionId } from "./reset-session";
import { saveOfflineGuestSession, supabase } from "./supabase";

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  /** A login or guest session. A session from a password-reset link doesn't count: it only sets the new
   *  password (reset-password.tsx), so it can't open the app. */
  signedIn: boolean;
  /** The hidden guest account (a Supabase anonymous user) made on first launch: workouts work,
   *  Health and Coach ask the person to log in or sign up. */
  isGuest: boolean;
  /** reset-password.tsx marks the session its reset link created. */
  markResetSession: (session: Session) => Promise<void>;
  cancelReset: (guest?: ResetGuest) => Promise<boolean>;
};

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  signedIn: false,
  isGuest: false,
  markResetSession: async () => {},
  cancelReset: async () => false,
});

/**
 * A guest that added an email (Phase 4b) stays a guest in this phone's token until it refreshes.
 * Once the link is confirmed (on this phone or elsewhere), a refresh makes it a normal account
 * right away: Health and Coach unlock without waiting for the hourly token refresh.
 */
export async function refreshPendingUpgrade(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (user?.is_anonymous && user.new_email) await supabase.auth.refreshSession().catch(() => {});
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [resetSessionId, setResetSessionId] = useState<string | null>(null);

  useEffect(() => {
    async function restore() {
      const [{ data }, markedId] = await Promise.all([supabase.auth.getSession(), readResetSessionId()]);
      let restored = data.session;
      let keptMark: string | null = null;
      if (markedId) {
        if (restored && jwtSessionId(restored.access_token) === markedId) {
          // The app was closed on the reset screen before a new password was set.
          const { error } = await supabase.auth.signOut({ scope: "local" });
          if (error)
            keptMark = markedId; // offline: it stays signed out in the app until it can be
          else restored = null;
        }
        if (!keptMark) await writeResetSessionId(null);
      }
      setResetSessionId(keptMark);
      setSession(restored);
      setLoading(false);
      // Confirmed on another device while the app was closed: finish the upgrade now.
      void refreshPendingUpgrade();
    }
    restore();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "PASSWORD_RECOVERY" && newSession) {
        // Restrict this session as soon as Supabase publishes it. The reset screen persists
        // the marker once exchangeCodeForSession returns.
        setResetSessionId(jwtSessionId(newSession.access_token));
      }
      setSession(newSession);
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  // In React Native, supabase-js only refreshes the access token while it's explicitly told
  // the app is in the foreground. Without this the token silently expires after ~1h; every
  // authed request then 401s — syncs fail (swallowed), the dashboard shows stale data, and
  // actions like delete-account error — until the user manually signs out and back in. If a
  // refresh ultimately fails, supabase fires SIGNED_OUT, which returns to the app entry screen.
  useEffect(() => {
    supabase.auth.startAutoRefresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        supabase.auth.startAutoRefresh();
        void refreshPendingUpgrade();
        // Notifications may have been allowed in iOS Settings meanwhile (accounts only).
        void supabase.auth.getSession().then(({ data }) => {
          if (data.session && !data.session.user.is_anonymous) registerIfAllowed().catch(() => {});
        });
      } else supabase.auth.stopAutoRefresh();
    });
    return () => sub.remove();
  }, []);

  const markResetSession = useCallback(async (resetSession: Session) => {
    const id = jwtSessionId(resetSession.access_token);
    setResetSessionId(id);
    await writeResetSessionId(id);
  }, []);

  const cancelReset = useCallback(async (guest?: ResetGuest) => {
    const restored = await cancelRecoverySession(supabase.auth, guest, saveOfflineGuestSession);
    // Restoring from Keychain while offline doesn't emit a Supabase auth event.
    if (restored) setSession(restored);
    return restored !== null;
  }, []);

  // A real login or the guest account, but never the password-reset session.
  // The mark is never cleared while the app runs: once that session ends (signed out after the
  // reset, or Cancel), any new login has a different id. The next launch tidies it up.
  const signedIn =
    !!session && (resetSessionId === null || jwtSessionId(session.access_token) !== resetSessionId);
  const isGuest = signedIn && session?.user.is_anonymous === true;

  return (
    <AuthContext.Provider value={{ session, loading, signedIn, isGuest, markResetSession, cancelReset }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

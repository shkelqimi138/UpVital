// Ends the recovery session and restores the guest when leaving the password reset screen.
import type { Session } from "@supabase/supabase-js";
import { isOfflineError } from "../net-errors";

export type ResetGuest = {
  guestId: string;
  accessToken: string;
  refreshToken: string;
  recoverySession?: Omit<Session, "access_token" | "refresh_token">;
};

type RecoveryAuth = {
  signOut(options: { scope: "local" }): Promise<unknown>;
  setSession(tokens: {
    access_token: string;
    refresh_token: string;
  }): Promise<{ data: { session: Session | null }; error: unknown }>;
};

export async function cancelRecoverySession(
  auth: RecoveryAuth,
  guest: ResetGuest | undefined,
  saveOfflineSession: (session: Session) => Promise<void>,
): Promise<Session | null> {
  // A failed server logout must not prevent the phone from going back to the guest.
  await auth.signOut({ scope: "local" }).catch(() => {});
  if (!guest) return null;

  const tokens = { access_token: guest.accessToken, refresh_token: guest.refreshToken };
  const { data, error } = await auth.setSession(tokens);
  if (data.session) return data.session;
  // Supabase's setSession checks the token over the network even if it hasn't expired.
  if (!isOfflineError(error) || guest.recoverySession?.user.id !== guest.guestId) return null;
  const session = { ...guest.recoverySession, ...tokens };
  await saveOfflineSession(session);
  return session;
}

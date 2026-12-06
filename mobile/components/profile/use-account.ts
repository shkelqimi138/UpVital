// The signed-in user's email, whether it's an email/password account, and whether it signs in with
// Apple. Apple-ID sign-ins have no email/password to change (Apple owns both), so Password and Email
// are shown only for email/password accounts; deleting an Apple account also revokes the Apple link.
// Follows the live session, so Profile updates as soon as a guest logs in from the sheet.
import { useAuth } from "../../lib/auth/auth-context";

export function useAccount(): { email: string | null; isPasswordAccount: boolean; isAppleAccount: boolean } {
  const user = useAuth().session?.user;
  const hasEmailIdentity = user?.identities?.some((i) => i.provider === "email");
  return {
    email: user?.email || null,
    isPasswordAccount: hasEmailIdentity ?? user?.app_metadata?.provider === "email",
    isAppleAccount: user?.identities?.some((i) => i.provider === "apple") ?? false,
  };
}

// Rules for guest accounts (Supabase anonymous users): who is a guest, the 403 they get on
// account-only routes, and when an idle guest is cleaned up. Used by middleware/auth.ts and
// guest-cleanup.ts.
import type { NextFunction, Request, Response } from "express";

/** Error code the app matches to show "Log in or sign up to continue". */
export const ACCOUNT_REQUIRED = "account_required";
export const ACCOUNT_REQUIRED_MESSAGE = "Log in or sign up to use this.";

/** Guests with no activity for this many months are deleted with their data. */
export const GUEST_IDLE_MONTHS = 6;

/** A Supabase user is a guest when it was created by an anonymous sign-in and has no login yet. */
export function isGuestUser(user: { is_anonymous?: boolean | null }): boolean {
  return user.is_anonymous === true;
}

/** Runs after requireAuth: refuses guests on routes that need a real account (Health, AI, push). */
export function rejectGuests(req: Request, res: Response, next: NextFunction) {
  if (req.isGuest) {
    res.status(403).json({ error: ACCOUNT_REQUIRED_MESSAGE, code: ACCOUNT_REQUIRED });
    return;
  }
  next();
}

// Pure rules for dismissing Apple Health workout cards on Today: which failed dismisses are kept
// and retried later, and how the saved list is read. Storage is in health-dismiss-store.ts.
import { ApiError } from "../api/api-error";

/** At most this many unsent dismisses are kept per account (Today shows at most 5 cards). */
export const MAX_PENDING_DISMISSALS = 20;

/** A dismiss that failed for a passing reason (offline, signed out or switched account, server
 *  trouble) is kept and retried; one the server refused for good is not. */
export function shouldRetryDismiss(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  if (err.kind === "client") return err.status === 429;
  return true;
}

/** The saved list of workout ids, or [] for anything unreadable. */
export function parsePendingDismissals(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((id): id is string => typeof id === "string").slice(-MAX_PENDING_DISMISSALS);
  } catch {
    return [];
  }
}

/** `ids` with `id` added once, keeping the newest. */
export function addPendingDismissal(ids: readonly string[], id: string): string[] {
  return [...ids.filter((other) => other !== id), id].slice(-MAX_PENDING_DISMISSALS);
}

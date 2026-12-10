// Request checks for POST /account/merge-guest (routes/account.ts, Phase 4b): the guest's token
// and whether that user may be merged. The SQL that moves the data is in merge-guest-store.ts.
/** Longer than any Supabase access token; anything bigger is not one. */
const TOKEN_MAX = 4096;

/** The guest's access token from the request body, or null when it's missing or malformed. */
export function parseGuestToken(body: unknown): string | null {
  const token = (body as { guestAccessToken?: unknown } | null)?.guestAccessToken;
  return typeof token === "string" && token.length > 0 && token.length <= TOKEN_MAX ? token : null;
}

/** Only a guest can be merged, and never into itself. */
export function checkMergeSource(
  guest: { id: string; is_anonymous?: boolean | null },
  accountId: string,
): "ok" | "not_guest" | "same_user" {
  if (guest.is_anonymous !== true) return "not_guest";
  if (guest.id === accountId) return "same_user";
  return "ok";
}

/** "Don't move" in the app: delete the guest without moving anything. */
export function wantsDiscard(body: unknown): boolean {
  return (body as { discard?: unknown } | null)?.discard === true;
}

/** "Delete only if it saved nothing": the app's quiet clean-up of an empty guest. */
export function wantsOnlyIfEmpty(body: unknown): boolean {
  return (body as { onlyIfEmpty?: unknown } | null)?.onlyIfEmpty === true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The guest's user id from the body, used to look up an earlier merge when its token is gone. */
export function parseGuestId(body: unknown): string | null {
  const id = (body as { guestId?: unknown } | null)?.guestId;
  return typeof id === "string" && UUID.test(id) ? id.toLowerCase() : null;
}

/**
 * The `sub` (user id) of a token WITHOUT verifying it. Only used to find a merge receipt that
 * belongs to the verified caller, so a forged token can't reveal anything.
 */
export function unverifiedSub(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof payload.sub === "string" && UUID.test(payload.sub) ? payload.sub.toLowerCase() : null;
  } catch {
    return null;
  }
}

// Shared request-validation helpers.

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** True when `v` is a calendar-day string in YYYY-MM-DD form that parses to a real date.
 *  Routes take the day from the client and pass it to Postgres as `$n::date`; validating
 *  the shape here returns a clean 400 instead of letting a malformed value become a 500. */
export function isYmd(v: unknown): v is string {
  if (typeof v !== "string" || !YMD.test(v)) return false;
  const t = Date.parse(v);
  // Round-trip: JS rolls impossible days over ("2026-02-30" parses as 2 March) but Postgres
  // rejects them, so only accept a day that comes back unchanged.
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

// Mirrors mobile/lib/auth/disposable-emails.ts normalizeEmail — keep the two provider lists in sync.
const PLUS_ALIAS_PROVIDERS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "ymail.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
]);
const DOT_IGNORING_PROVIDERS = new Set(["gmail.com", "googlemail.com"]);

/** The canonical form the app signs up with: lowercased, with "+tag" aliases (and Gmail dots)
 *  folded away. Used to compare a re-typed email with the account's, however either was written. */
export function canonicalEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at === -1) return trimmed;
  let local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (PLUS_ALIAS_PROVIDERS.has(domain)) {
    const plus = local.indexOf("+");
    if (plus !== -1) local = local.slice(0, plus);
  }
  if (DOT_IGNORING_PROVIDERS.has(domain)) local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

/** An iPhone's APNs device token: hex, normally 64 characters (Apple allows longer). Lowercase,
 *  because that's how the app sends it and how it's stored. */
export function isApnsDeviceToken(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{64,200}$/.test(v);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when `v` is a UUID string. Routes check ids from the URL/body with this before they reach
 *  Postgres, so a malformed id is a clean 400/404 instead of a `uuid` cast error (500). */
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** The `session_id` claim of a Supabase access token, or null. Only call this on a token that's
 *  already been verified (requireAuth): it reads the payload, it doesn't check the signature. */
export function jwtSessionId(token: string): string | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof claims?.session_id === "string" && UUID.test(claims.session_id) ? claims.session_id : null;
  } catch {
    return null;
  }
}

/** UpVital is for people aged 16 and over (privacy policy, "Children"). Mirrored by
 *  mobile/lib/profile-validation.ts. */
export const MIN_AGE = 16;

/** True when someone born on `ymd` (YYYY-MM-DD) hasn't turned MIN_AGE by `today` (YYYY-MM-DD). */
export function isUnderMinAge(ymd: string, today: string): boolean {
  const [y, m, d] = ymd.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  return age < MIN_AGE;
}

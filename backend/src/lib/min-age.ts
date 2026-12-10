// Calendar age (UpVital is for 16 and over) and Apple Health birthdate checks; used by the profile routes. Mirrors mobile/lib/health/min-age.ts.
import { isYmd } from "./validate";

export const MIN_AGE = 16;

export function isUnderMinAge(ymd: string, today: string): boolean {
  const [y, m, d] = ymd.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  return age < MIN_AGE;
}

/** Use UTC+14 so the API accepts a birthday already reached in the person's time zone. */
export function isHealthBirthdate(value: unknown, now = new Date()): value is string {
  if (!isYmd(value) || value.startsWith("0000-")) return false;
  const today = new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);
  const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`;
  return value >= oldest && value <= today && !isUnderMinAge(value, today);
}

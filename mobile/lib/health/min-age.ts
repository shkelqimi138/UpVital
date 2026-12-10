// Calendar age (UpVital is for 16 and over) and Apple Health birthdate checks; used by setup, Profile and the Health review. Mirrors backend/src/lib/min-age.ts.
export const MIN_AGE = 16;

export function isUnderMinAge(ymd: string, today: string): boolean {
  const [y, m, d] = ymd.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  return age < MIN_AGE;
}

export function isHealthBirthdate(value: string | null, today: string): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`;
  return value >= oldest && value <= today && !isUnderMinAge(value, today);
}

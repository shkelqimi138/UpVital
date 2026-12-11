// Rules for comparing Apple Health personal details and weigh-ins on the Health tab.
import type { WeightEntry } from "../api/weight";
import { MAX_HEIGHT_CM } from "../profile/profile-validation";
import { entryKg } from "../train/body-weight";
import { localSessionDate } from "../train/session-format";
import { isHealthBirthdate } from "./min-age";

type PersonalDetails = { heightCm: number | null; birthdate: string | null };

export type ProfileComparison =
  | { field: "heightCm"; profileValue: number | null; healthValue: number }
  | { field: "birthdate"; profileValue: string | null; healthValue: string };

/** Mirrors the receipt key in backend/src/routes/profile.ts. */
export function profileAnswerKey({ field, profileValue, healthValue }: ProfileComparison): string {
  return `${field}:${profileValue}:${healthValue}`;
}

/** Includes both missing fields to fill and differing values to review. */
export function profileComparisons(
  profile: PersonalDetails,
  health: PersonalDetails,
  answers: readonly string[],
  today = localSessionDate(new Date()),
): ProfileComparison[] {
  const candidates: ProfileComparison[] = [];
  if (health.heightCm !== null) {
    const cm = Math.round(health.heightCm);
    if (cm >= 1 && cm <= MAX_HEIGHT_CM) {
      candidates.push({ field: "heightCm", profileValue: profile.heightCm, healthValue: cm });
    }
  }
  if (
    isHealthBirthdate(health.birthdate, today) &&
    (profile.birthdate === null || isHealthBirthdate(profile.birthdate, today))
  ) {
    candidates.push({ field: "birthdate", profileValue: profile.birthdate, healthValue: health.birthdate });
  }
  return candidates.filter(
    (pair) => pair.profileValue !== pair.healthValue && !answers.includes(profileAnswerKey(pair)),
  );
}

// A tenth of a kilo covers conversion and display rounding. The epsilon handles binary floats.
// Mirrors backend/src/lib/health-weight.ts.
const WEIGHT_TOLERANCE_KG = 0.1 + 1e-9;

/** Pair the lowest remaining compatible readings. Once the lower value is too far from
 *  the other list's lowest value, it can't agree with anything later in that list. */
function unmatchedWeights(manual: WeightEntry[], health: WeightEntry[]): [WeightEntry[], WeightEntry[]] {
  const byKg = (a: WeightEntry, b: WeightEntry) => entryKg(a) - entryKg(b);
  manual.sort(byKg);
  health.sort(byKg);
  const unmatchedManual: WeightEntry[] = [];
  const unmatchedHealth: WeightEntry[] = [];
  let m = 0;
  let h = 0;
  while (m < manual.length && h < health.length) {
    const difference = entryKg(manual[m]) - entryKg(health[h]);
    if (difference < -WEIGHT_TOLERANCE_KG) {
      unmatchedManual.push(manual[m++]);
    } else if (difference > WEIGHT_TOLERANCE_KG) {
      unmatchedHealth.push(health[h++]);
    } else {
      m++;
      h++;
    }
  }
  return [unmatchedManual.concat(manual.slice(m)), unmatchedHealth.concat(health.slice(h))];
}

export type WeightConflict = { day: string; manual: WeightEntry; health: WeightEntry };

/** Match readings that agree first, so another weigh-in that day can stand on its own. Compare
 *  the newest unmatched reading from each source. Hidden rows are absent from the API result. */
export function nextWeightConflict(entries: WeightEntry[]): WeightConflict | null {
  const byDay = new Map<string, { manual: WeightEntry[]; health: WeightEntry[] }>();
  for (const entry of entries) {
    if (entry.data_source !== "manual" && entry.data_source !== "healthkit") continue;
    const at = Date.parse(entry.date);
    if (!Number.isFinite(at) || !Number.isFinite(entry.value) || entry.value <= 0) continue;
    if (entry.unit !== "kg" && entry.unit !== "lb") continue;
    const day = localSessionDate(new Date(at));
    const dayEntries = byDay.get(day) ?? { manual: [], health: [] };
    const source = entry.data_source === "manual" ? "manual" : "health";
    dayEntries[source].push(entry);
    byDay.set(day, dayEntries);
  }
  const newestFirst = (a: WeightEntry, b: WeightEntry) =>
    Date.parse(b.date) - Date.parse(a.date) || a.id.localeCompare(b.id);
  for (const [day, { manual, health }] of [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a))) {
    if (!manual.length || !health.length) continue;
    const [unmatchedManual, unmatchedHealth] = unmatchedWeights(manual, health);
    // Either button can hide a row, so both candidates must be safe to hide even when
    // their potential match was already paired with another reading.
    const canHide = (entry: WeightEntry, opposite: WeightEntry[]) =>
      !opposite.some((candidate) => Math.abs(entryKg(entry) - entryKg(candidate)) <= WEIGHT_TOLERANCE_KG);
    const latestManual = unmatchedManual.sort(newestFirst).find((entry) => canHide(entry, health));
    const latestHealth = unmatchedHealth.sort(newestFirst).find((entry) => canHide(entry, manual));
    if (latestManual && latestHealth) return { day, manual: latestManual, health: latestHealth };
  }
  return null;
}

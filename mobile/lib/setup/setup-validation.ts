// Device defaults and input validation for the four first-launch setup steps.
import { validatePersonalInfo } from "../profile-validation";
import { weightInputFromForm } from "../train/body-weight";
import { localSessionDate } from "../train/session-format";
import { feetInchesToCm, type HeightUnit, type WeightUnit } from "../units";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const POUND_REGIONS = new Set(["US", "LR", "MM"]);

export function defaultSetupWeightUnit(locale: string): WeightUnit {
  const [base, settings = ""] = locale.toUpperCase().split("@");
  const tag = base.replaceAll("_", "-");
  // iOS can keep the language's region in the base tag and put the chosen region in `rg`.
  const override =
    /(?:^|;)RG=([A-Z]{2})ZZZZ(?:;|$)/.exec(settings)?.[1] ??
    /-U-(?:[A-Z0-9]{2,8}-)*RG-([A-Z]{2})ZZZZ(?:-|$)/.exec(tag)?.[1];
  const region = override ?? /^[A-Z]{2,8}(?:-[A-Z]{4})?-([A-Z]{2})(?:-|$)/.exec(tag)?.[1];
  return POUND_REGIONS.has(region ?? "") ? "lb" : "kg";
}

export function setupHeightUnit(weight: WeightUnit): HeightUnit {
  return weight === "lb" ? "ftin" : "cm";
}

export function setupWeightInput(weight: string, unit: WeightUnit, now: Date) {
  return weightInputFromForm({ weight, date: localSessionDate(now) }, unit, now);
}

export type HeightFields = { cm: string; feet: string; inches: string };

function wholeNumber(text: string): number {
  const value = text.trim();
  return /^\d+$/.test(value) ? Number(value) : Number.NaN;
}

export function setupHeightInput(fields: HeightFields, unit: HeightUnit): Result<number> {
  let heightCm = wholeNumber(fields.cm);
  if (unit === "ftin") {
    const feet = wholeNumber(fields.feet.trim() || "0");
    const inches = wholeNumber(fields.inches.trim() || "0");
    if (inches >= 12) return { ok: false, error: "Enter inches from 0 to 11." };
    heightCm = feetInchesToCm(feet, inches);
  }
  const error = validatePersonalInfo({ heightCm, heightUnit: unit, displayName: "", birthdate: "" });
  return error ? { ok: false, error } : { ok: true, value: heightCm };
}

export function setupBirthdate(year: string, currentYear: number): Result<string> {
  const value = year.trim();
  const age = currentYear - Number(value);
  if (!/^\d{4}$/.test(value) || age < 13 || age > 100) {
    return { ok: false, error: `Enter a year from ${currentYear - 100} to ${currentYear - 13}.` };
  }
  return { ok: true, value: `${value}-01-01` };
}

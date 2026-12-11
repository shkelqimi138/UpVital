// Weigh-in agreement rules for POST /weight/health-choice.
type WeightReading = { value: number; unit: string };

// Mirrors the legacy lb conversion in mobile/lib/units.ts and the tolerance in
// mobile/lib/health/conflicts.ts.
const WEIGHT_TOLERANCE_KG = 0.1 + 1e-9;
function weightKg({ value, unit }: WeightReading): number {
  return unit === "lb" ? Math.round((value / 2.20462262185) * 100) / 100 : value;
}

/** An agreeing opposite-source reading prevents a hide even if it was paired with another row. */
export function canHideWeight(reading: WeightReading, opposite: readonly WeightReading[]): boolean {
  const kg = weightKg(reading);
  return (
    Number.isFinite(kg) && !opposite.some((entry) => Math.abs(kg - weightKg(entry)) <= WEIGHT_TOLERANCE_KG)
  );
}

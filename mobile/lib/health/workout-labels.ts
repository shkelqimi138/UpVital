// Workout type → the name shown on screen. Workouts are stored with HealthKit's activity-type
// name ("traditionalStrengthTraining"); this turns it into "Traditional Strength Training".
// Display only — the stored value (and what the Coach reads) stays as it is. Pure, so it's tested.

// Where splitting the name wouldn't read the way Apple's own apps show it.
const SPECIAL = new Map<string, string>([
  ["highintensityintervaltraining", "HIIT"],
  ["swimbikerun", "Multisport"],
  ["mindandbody", "Mind & Body"],
  ["preparationandrecovery", "Preparation & Recovery"],
  ["other", "Workout"],
  ["traditionalstrengthtraining", "Traditional Strength Training"],
  ["functionalstrengthtraining", "Functional Strength Training"],
  ["coretraining", "Core Training"],
  ["crosstraining", "Cross Training"],
  ["martialarts", "Martial Arts"],
  ["cardiodance", "Cardio Dance"],
  ["socialdance", "Social Dance"],
  ["kickboxing", "Kickboxing"],
  ["boxing", "Boxing"],
  ["yoga", "Yoga"],
  ["pilates", "Pilates"],
  ["climbing", "Climbing"],
  ["dance", "Dance"],
]);

export function workoutLabel(type: string | null | undefined): string {
  const name = (type ?? "").trim().replace(/^HKWorkoutActivityType/i, "");
  // Empty, or an activity-type number this app version doesn't know by name.
  if (!name || /^\d+$/.test(name)) return "Workout";
  const special = SPECIAL.get(name.toLowerCase());
  if (special) return special;
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((word, i) =>
      i > 0 && word.toLowerCase() === "and" ? "and" : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

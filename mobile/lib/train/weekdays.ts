// Weekday helpers for templates ("Monday Session" planned on Mondays). Days are ISO: 1 = Monday …
// 7 = Sunday — the same numbering the API uses. Pure, so it's unit-tested.

export const WEEKDAYS: { day: number; short: string; letter: string; long: string }[] = [
  { day: 1, short: "Mon", letter: "M", long: "Monday" },
  { day: 2, short: "Tue", letter: "T", long: "Tuesday" },
  { day: 3, short: "Wed", letter: "W", long: "Wednesday" },
  { day: 4, short: "Thu", letter: "T", long: "Thursday" },
  { day: 5, short: "Fri", letter: "F", long: "Friday" },
  { day: 6, short: "Sat", letter: "S", long: "Saturday" },
  { day: 7, short: "Sun", letter: "S", long: "Sunday" },
];

/** Adds or removes a day, keeping the list sorted and free of duplicates. */
export function toggleWeekday(days: number[], day: number): number[] {
  const set = new Set(days);
  if (set.has(day)) set.delete(day);
  else set.add(day);
  return [...set].sort((a, b) => a - b);
}

/** "Mon · Thu", "Weekdays", "Weekends", "Every day", or "" when none is planned. */
export function formatWeekdays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const key = sorted.join(",");
  if (key === "") return "";
  if (key === "1,2,3,4,5,6,7") return "Every day";
  if (key === "1,2,3,4,5") return "Weekdays";
  if (key === "6,7") return "Weekends";
  return sorted.map((d) => WEEKDAYS[d - 1]?.short ?? "").join(" · ");
}

// Searching and grouping the exercise library (Train → Exercises and the exercise picker).
// Pure, so it's unit-tested.
import type { Exercise } from "../api/exercises";

/** Category order for lists: the main muscle groups first, then everything else A–Z. */
const CATEGORY_ORDER = ["Chest", "Back", "Legs", "Shoulders", "Arms", "Core"];

/** Categories offered when creating a custom exercise. */
export const CUSTOM_CATEGORIES = [
  "Chest",
  "Back",
  "Legs",
  "Shoulders",
  "Arms",
  "Core",
  "Full Body",
  "Cardio",
  "Other",
];

function categoryRank(category: string): number {
  const i = CATEGORY_ORDER.indexOf(category);
  return i === -1 ? CATEGORY_ORDER.length : i;
}

export function sortCategories(categories: string[]): string[] {
  return [...new Set(categories)].sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b));
}

/** Case- and accent-insensitive; every word of the query must appear in the name, category,
 *  muscle or equipment ("db press" doesn't match, "press chest" does). */
export function filterExercises(exercises: Exercise[], query: string, category: string | null): Exercise[] {
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  return exercises.filter((e) => {
    if (category && e.category !== category) return false;
    if (words.length === 0) return true;
    const hay = fold([e.name, e.category, e.muscle ?? "", e.equipment ?? ""].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

/** Groups by category (main groups first), names A–Z inside each group. */
export function groupByCategory(exercises: Exercise[]): { category: string; exercises: Exercise[] }[] {
  const groups = new Map<string, Exercise[]>();
  for (const e of exercises) {
    const list = groups.get(e.category) ?? [];
    list.push(e);
    groups.set(e.category, list);
  }
  return sortCategories([...groups.keys()]).map((category) => ({
    category,
    exercises: groups.get(category)!.sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/** True when a library already has a live exercise with this name (case-insensitive). */
export function hasExerciseNamed(exercises: Exercise[], name: string): boolean {
  const n = name.trim().toLowerCase();
  return n !== "" && exercises.some((e) => e.name.toLowerCase() === n);
}

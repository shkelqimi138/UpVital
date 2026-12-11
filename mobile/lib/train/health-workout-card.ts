// Text and actions for an Apple Health workout card on Today.
import type { SessionKind, Template } from "../api/templates";
import type { HealthWorkoutSuggestion } from "../api/today";
import { workoutLabel } from "../health/workout-labels";
import { formatSessionDay, formatTimeOfDay } from "./session-format";

type PrimaryAction =
  | { kind: "template"; label: string; template: { id: string; name: string } }
  | { kind: "picker"; label: string }
  | { kind: "timed"; label: string };

export function healthWorkoutCard(workout: HealthWorkoutSuggestion, now = new Date()) {
  const label = workoutLabel(workout.workoutType);
  const day = formatSessionDay(workout.startedAt, now);
  const time = formatTimeOfDay(workout.startedAt);
  const localStart = day === "Today" ? time : `${day}, ${time}`;
  const spokenStart =
    day === "Today" ? `at ${time}` : day === "Yesterday" ? `yesterday at ${time}` : `on ${day} at ${time}`;
  const minutes =
    workout.durationSeconds === null ? null : Math.max(1, Math.round(workout.durationSeconds / 60));
  const length = minutes === null ? null : `${minutes} min`;
  const calories = workout.calories === null ? null : Math.round(workout.calories);
  const details = [localStart, length, calories === null ? null : `${calories} kcal`]
    .filter(Boolean)
    .join(" · ");

  let prompt: string | null = null;
  let primary: PrimaryAction;
  if (workout.suggested) {
    const { templateId, name } = workout.suggested;
    primary = { kind: "template", label: `Log as ${name}`, template: { id: templateId, name } };
  } else if (workout.kind === "strength") {
    prompt = "Log this workout?";
    primary = { kind: "picker", label: "Choose a template" };
  } else {
    primary = { kind: "timed", label: [`Log ${label}`, length].filter(Boolean).join(" · ") };
  }

  const speech = [
    `${label} from Apple Health ${spokenStart}`,
    minutes === null ? null : `${minutes} minute${minutes === 1 ? "" : "s"}`,
    calories === null ? null : `${calories} calories`,
  ]
    .filter(Boolean)
    .join(", ");
  return {
    label,
    details,
    prompt,
    primary,
    showOther: primary.kind !== "picker",
    accessibilityLabel: `${speech}.`,
  };
}

/** Keep the server's order within each kind. Only strength workouts put their kind first. */
export function healthWorkoutTemplates<T extends Pick<Template, "kind">>(mine: T[], kind: SessionKind): T[] {
  if (kind !== "strength") return mine;
  return [...mine].sort((a, b) => Number(b.kind === "strength") - Number(a.kind === "strength"));
}

/** The picker's lists: your templates, then the built-in starters (each strength-first for a strength
 *  workout). Empty lists are left out, so someone who only uses starters still sees them. */
export function healthWorkoutPickerSections<T extends Pick<Template, "kind">>(
  mine: T[],
  starters: T[],
  kind: SessionKind,
): { title: string; data: T[] }[] {
  return [
    { title: "Your templates", data: healthWorkoutTemplates(mine, kind) },
    { title: "Starters", data: healthWorkoutTemplates(starters, kind) },
  ].filter((section) => section.data.length > 0);
}

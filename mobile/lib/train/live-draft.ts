// A workout in progress (Start → tick sets → Finish). Kept on the phone after every change
// (lib/train/live-storage.ts), so it survives the app being closed or killed mid-workout. This
// file is the pure part — shape, reading it back safely, the clock — so it's unit-tested.
import type { WeightUnit } from "../units";
import type { SessionForm } from "./session-form";

export const REST_SECONDS = 90;

export type LiveDraft = {
  version: 1;
  /** Sent with Finish; a retry after a timeout reuses it, so the workout can't be saved twice. */
  clientId: string;
  /** When Start was tapped (ISO). The workout's length is the time since. */
  startedAt: string;
  /** The unit the form's weights are typed in. */
  unit: WeightUnit;
  form: SessionForm;
  /** When the current rest ends (epoch ms), or null when not resting. */
  restEndsAt: number | null;
  /** The "rest's over" notification scheduled for restEndsAt, to cancel it on skip or finish. */
  restNotificationId: string | null;
};

/** A random RFC 4122 version-4 UUID. Not for security — it only tells the server two saves are the
 *  same attempt, and Math.random is plenty for that. */
export function newClientId(random: () => number = Math.random): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join("");
  const variant = ((Math.floor(random() * 4) & 0x3) | 0x8).toString(16);
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

export function newLiveDraft(form: SessionForm, unit: WeightUnit, now: Date = new Date()): LiveDraft {
  return {
    version: 1,
    clientId: newClientId(),
    startedAt: now.toISOString(),
    unit,
    form,
    restEndsAt: null,
    restNotificationId: null,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads a stored draft back. Anything unreadable (an older app's format, a half-written value)
 *  returns null rather than crashing the screen. */
export function parseLiveDraft(raw: string | null): LiveDraft | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(v) || v.version !== 1) return null;
  if (typeof v.clientId !== "string" || typeof v.startedAt !== "string") return null;
  if (Number.isNaN(Date.parse(v.startedAt))) return null;
  if (v.unit !== "kg" && v.unit !== "lb") return null;
  const form = v.form;
  if (!isObject(form) || (form.kind !== "strength" && form.kind !== "timed")) return null;
  if (typeof form.name !== "string" || typeof form.notes !== "string") return null;
  if (!Array.isArray(form.exercises)) return null;
  for (const e of form.exercises) {
    if (!isObject(e) || typeof e.exerciseId !== "string" || !Array.isArray(e.sets)) return null;
    for (const s of e.sets) {
      if (!isObject(s) || typeof s.reps !== "string" || typeof s.weight !== "string") return null;
      if (typeof s.completed !== "boolean" || typeof s.key !== "string") return null;
    }
  }
  return {
    ...(v as unknown as LiveDraft),
    restEndsAt: typeof v.restEndsAt === "number" ? v.restEndsAt : null,
    restNotificationId: typeof v.restNotificationId === "string" ? v.restNotificationId : null,
  };
}

/** Seconds since Start, 0 – 24 h (the server's limit for one session). */
export function elapsedSeconds(draft: Pick<LiveDraft, "startedAt">, now: number = Date.now()): number {
  const s = Math.floor((now - Date.parse(draft.startedAt)) / 1000);
  return Math.min(Math.max(s, 0), 86_400);
}

/** Whole seconds of rest left (0 when not resting or done). */
export function restSecondsLeft(draft: Pick<LiveDraft, "restEndsAt">, now: number = Date.now()): number {
  if (draft.restEndsAt === null) return 0;
  return Math.max(0, Math.ceil((draft.restEndsAt - now) / 1000));
}

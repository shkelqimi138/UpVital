// Pure rules for moving a guest's data into the account it logged in to (Phase 4b): when the
// kept guest token needs a refresh, how queued workouts are rewritten for the account, and which
// profile values to keep or ask about. Used by lib/auth/guest-merge.ts; tested next to it.
import type { LiveDraft } from "../train/live-draft";
import type { OutboxEntry } from "../train/workout-outbox";

export type GuestStashOwner = { guestId: string; accountId?: string };

export function guestsBlockingLogin<T extends GuestStashOwner>(
  entries: T[],
  guestId: string,
  accountId?: string,
): T[] {
  const waiting = entries.filter((entry) => entry.guestId !== guestId && entry.guestId !== accountId);
  const unbound = waiting.filter((entry) => !entry.accountId);
  if (!accountId || waiting.some((entry) => entry.accountId === accountId)) return unbound;
  return waiting;
}

export function keepGuestStash<T extends GuestStashOwner>(entries: T[], stash: T): T[] {
  return entries.some((entry) => entry.guestId === stash.guestId)
    ? entries.map((entry) => (entry.guestId === stash.guestId ? stash : entry))
    : [...entries, stash];
}

export function bindGuestStashToAccount<T extends GuestStashOwner>(
  entries: T[],
  guestId: string,
  accountId: string,
): T[] {
  const guest = entries.find((entry) => entry.guestId === guestId);
  if (!guest || guest.accountId || guestId === accountId) return entries;
  return keepGuestStash(entries, { ...guest, accountId });
}

export function guestsForAccount<T extends GuestStashOwner>(entries: T[], accountId: string): T[] {
  return entries.filter((entry) => entry.accountId === accountId && entry.guestId !== accountId);
}

/** True when the access token expires within `marginMs` (or can't be read). */
export function tokenExpiresSoon(accessToken: string, nowMs: number, marginMs = 60_000): boolean {
  try {
    const payload = accessToken.split(".")[1];
    if (!payload) return true;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)));
    return typeof claims.exp !== "number" || claims.exp * 1000 - marginMs <= nowMs;
  } catch {
    return true;
  }
}

/** Data versions from the merge (server), used to stamp and filter moved workouts. */
export type MergeVersions = { accountWriteVersion?: number; guestWriteVersion?: number };

/**
 * The guest's queued workouts, ready for the account's queue: exercises the server merged into
 * the account's same-name exercise get the account's id. Ones pinned to an older guest version
 * (the guest's data was deleted after they were queued) are dropped; the rest are stamped with
 * the account's version at the merge, so a later "Delete my data" on the account still wins.
 */
export function entriesForAccount(
  entries: readonly OutboxEntry[],
  exerciseMap: Readonly<Record<string, string>>,
  versions: MergeVersions = {},
): OutboxEntry[] {
  const { accountWriteVersion, guestWriteVersion } = versions;
  const current = entries.filter(
    ({ writeVersion }) =>
      writeVersion === undefined || guestWriteVersion === undefined || writeVersion === guestWriteVersion,
  );
  return current.map(({ writeVersion: _guestVersion, ...rest }) => {
    const entry: OutboxEntry =
      accountWriteVersion === undefined ? rest : { ...rest, writeVersion: accountWriteVersion };
    if (entry.save.kind !== "session") return entry;
    const input = entry.save.input;
    return {
      ...entry,
      save: {
        ...entry.save,
        input: {
          ...input,
          exercises: input.exercises.map((ex) => ({
            ...ex,
            exerciseId: exerciseMap[ex.exerciseId] ?? ex.exerciseId,
          })),
        },
      },
    };
  });
}

/** The guest's workout in progress, pointed at the account's exercises the same way. */
export function draftForAccount(draft: LiveDraft, exerciseMap: Readonly<Record<string, string>>): LiveDraft {
  return {
    ...draft,
    form: {
      ...draft.form,
      exercises: draft.form.exercises.map((ex) => ({
        ...ex,
        exerciseId: exerciseMap[ex.exerciseId] ?? ex.exerciseId,
      })),
    },
  };
}

export type ProfileValues = {
  heightCm: number | null;
  birthdate: string | null;
  /** Units from this phone's preferences; null when that user has none saved here. */
  weightUnit: string | null;
  heightUnit: string | null;
};

export type ProfileField = keyof ProfileValues;

/**
 * Compares the guest's values (this phone) with the account's. A value only one side has is
 * filled in silently (`fill`, guest values to save to the account); values both have but that
 * differ are asked about, one row each (`ask`).
 */
export function profileConflicts(
  guest: ProfileValues,
  account: ProfileValues,
): { fill: Partial<ProfileValues>; ask: ProfileField[] } {
  const fill: Partial<ProfileValues> = {};
  const ask: ProfileField[] = [];
  for (const field of ["heightCm", "birthdate", "weightUnit", "heightUnit"] as const) {
    const mine = guest[field];
    const theirs = account[field];
    if (mine === null || mine === theirs) continue;
    if (theirs === null) (fill as Record<string, unknown>)[field] = mine;
    else ask.push(field);
  }
  return { fill, ask };
}

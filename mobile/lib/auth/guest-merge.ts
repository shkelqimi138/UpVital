// Keeps a guest's login while it logs in to an account that already exists, then moves the
// guest's workouts, templates, PRs and weigh-ins into that account, or deletes them (Phase 4b).
// Used by the login, sign-up and reset screens (keepGuestForMerge, signInWithAppleKeepingGuest)
// and by GuestMergeCard (finishGuestMerge).
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AuthError, Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { deleteGuestAccount } from "../api/account";
import { ApiError, apiGet, apiSend, clearApiCache, friendlyMessage, UserFacingError } from "../api/client";
import type { Profile } from "../api/profile";
import { DEFAULT_PREFERENCES } from "../preferences-core";
import { forgetPreferences, readStoredPreferences, saveStoredPreferences } from "../preferences";
import { getWorkoutOutbox, moveGuestPhoneData } from "../train/workout-sync";
import { clearLiveDraft, loadLiveDraft } from "../train/live-storage";
import { formatHeight, type HeightUnit, type TemperatureUnit, type WeightUnit } from "../units";
import {
  bindGuestStashToAccount,
  guestsBlockingLogin,
  guestsForAccount,
  keepGuestStash,
  profileConflicts,
  tokenExpiresSoon,
  type GuestStashOwner,
  type ProfileField,
  type ProfileValues,
} from "./guest-merge-rules";
import { createGuestStashStorage } from "./guest-stash-storage";
import type { ResetGuest } from "./reset-cancel";
import { SecureStorageAdapter } from "./secure-storage";
import { createTemporaryAuth, supabase } from "./supabase";

// In the Keychain: it holds the guest's tokens.
const STASH_KEY = "upvital.pending-guest-merge.v1";
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/** Profile values chosen during a Move, kept until they're saved to the account. */
type PendingProfile = {
  patch: { heightCm?: number; birthdate?: string };
  units?: { weight: WeightUnit; height: HeightUnit; temperature?: TemperatureUnit };
};

export type GuestStash = ResetGuest & {
  /** False when the guest saved nothing: it's then deleted without asking (if the server agrees). */
  hasData: boolean;
  /** The account that logged in after the guest was kept: only it can move or delete the guest. */
  accountId?: string;
  /** Set once the server merged, until the chosen profile values are saved. */
  pendingProfile?: PendingProfile;
};

type MergeResponse = {
  merged: boolean;
  discarded?: boolean;
  hasData?: boolean;
  exerciseMap?: Record<string, string>;
  guestProfile?: { heightCm: number | null; birthdate: string | null };
  accountWriteVersion?: number;
  guestWriteVersion?: number;
};

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

const storage = createGuestStashStorage<GuestStash>(STASH_KEY, SecureStorageAdapter, AsyncStorage);
let operations: Promise<unknown> = Promise.resolve();

function serializeStash<T>(run: () => Promise<T>): Promise<T> {
  const operation = operations.then(run);
  operations = operation.catch(() => {});
  return operation;
}

export function readGuestStashes(): Promise<GuestStash[]> {
  return serializeStash(storage.read);
}

function updateGuestStashes(update: (entries: GuestStash[]) => GuestStash[]): Promise<void> {
  return serializeStash(async () => {
    const current = await storage.read();
    const next = update(current);
    if (next === current) return;
    await storage.write(next);
    changed();
  });
}

function updateKeptGuest(stash: GuestStash): Promise<void> {
  return updateGuestStashes((entries) =>
    entries.some((entry) => entry.guestId === stash.guestId) ? keepGuestStash(entries, stash) : entries,
  );
}

export function clearGuestStash(guestId: string): Promise<void> {
  return updateGuestStashes((entries) => entries.filter((entry) => entry.guestId !== guestId));
}

/** Discard the account's waiting guests before the account loses access to the merge endpoint. */
export async function discardGuestsForAccount(accountId: string): Promise<void> {
  while (true) {
    const [guest] = guestsForAccount(await readGuestStashes(), accountId);
    if (!guest) return;
    await finishGuestMerge("discard", accountId, guest.guestId);
  }
}

/** The waiting guests, re-read whenever the list changes. */
export function useGuestStashes(): GuestStash[] {
  const [stashes, setStashes] = useState<GuestStash[]>([]);
  useEffect(() => {
    let active = true;
    const load = () =>
      void readGuestStashes()
        .then((entries) => active && setStashes(entries))
        .catch(() => {});
    load();
    listeners.add(load);
    return () => {
      active = false;
      listeners.delete(load);
    };
  }, []);
  return stashes;
}

const PENDING_LOGIN_MESSAGE =
  "Workouts from an earlier session are waiting to move. Log in to the account you were moving them to.";

export class PendingGuestLoginError extends Error {
  readonly waiting: GuestStashOwner[];

  constructor(entries: GuestStashOwner[]) {
    super(PENDING_LOGIN_MESSAGE);
    this.waiting = entries.map(({ guestId, accountId }) => ({ guestId, accountId }));
  }
}

async function captureGuest(guest: Session, forRecovery = false): Promise<GuestStash> {
  const guestId = guest.user.id;
  let hasData = true; // Can't check (offline): ask rather than delete silently.
  try {
    const result = await apiGet<{ hasData: boolean }>("/account/has-data", { cache: false, userId: guestId });
    const outbox = getWorkoutOutbox(guestId);
    await outbox.load();
    hasData =
      result.hasData || outbox.getSnapshot().entries.length > 0 || (await loadLiveDraft(guestId)) !== null;
  } catch {
    // Keep hasData = true.
  }
  // The data check may have refreshed the guest's tokens.
  const { data, error } = await supabase.auth.getSession();
  if (error || data.session?.user.id !== guestId || !data.session.user.is_anonymous) {
    throw new Error("Couldn't keep this phone's guest session. Please try again.");
  }
  const { access_token, refresh_token, ...recoverySession } = data.session;
  return {
    guestId,
    accessToken: access_token,
    refreshToken: refresh_token,
    hasData,
    ...(forRecovery ? { recoverySession } : {}),
  };
}

/** Keeps the guest before password recovery can replace the active session. */
export async function keepGuestForMerge(guest: Session): Promise<void> {
  const kept = await captureGuest(guest, true);
  await updateGuestStashes((entries) => {
    const blocking = guestsBlockingLogin(entries, kept.guestId);
    if (blocking.length) throw new PendingGuestLoginError(blocking);
    return keepGuestStash(entries, kept);
  });
}

/** Check the destination before switching sessions. Returning to the account with a pending
 *  merge adds this guest behind the first, keeping both recoverable. */
export async function logInKeepingGuest<E>(
  guest: Session | null,
  login: (auth: typeof supabase.auth) => Promise<{ session: Session | null; error: E | null }>,
): Promise<E | null> {
  if (!guest?.user.is_anonymous) return (await login(supabase.auth)).error;

  const auth = createTemporaryAuth();
  const result = await login(auth);
  if (result.error || !result.session) return result.error;

  const account = result.session;
  const accountId = account.user.id;
  let activated = false;
  try {
    const blocking = guestsBlockingLogin(await readGuestStashes(), guest.user.id, accountId);
    if (blocking.length) throw new PendingGuestLoginError(blocking);
    const kept = await captureGuest(guest);
    await serializeStash(async () => {
      const previous = await storage.read();
      const blocking = guestsBlockingLogin(previous, kept.guestId, accountId);
      if (blocking.length) throw new PendingGuestLoginError(blocking);
      const next = keepGuestStash(previous, { ...kept, accountId });
      await storage.activate(previous, next, async () => {
        const { error } = await supabase.auth.setSession({
          access_token: account.access_token,
          refresh_token: account.refresh_token,
        });
        if (error) throw error;
      });
      activated = true;
      changed();
    });
    return null;
  } finally {
    if (!activated) await auth.signOut({ scope: "local" }).catch(() => {});
  }
}

/** Binds the current unbound guest after a password recovery login. */
export function bindGuestStash(guestId: string, accountId: string): Promise<void> {
  return updateGuestStashes((entries) => bindGuestStashToAccount(entries, guestId, accountId));
}

/**
 * Sign in with Apple for the login and sign-up screens. A guest first tries to add Apple to its own
 * account (its workouts simply stay). If that Apple ID, or its email, already has an account, the
 * guest is kept and the app logs in to that account, so the workouts can be moved there.
 */
export async function signInWithAppleKeepingGuest(
  identityToken: string,
  guest: Session | null,
): Promise<AuthError | null> {
  if (guest?.user.is_anonymous) {
    const { error: linkError } = await supabase.auth.linkIdentity({
      provider: "apple",
      token: identityToken,
    });
    if (!linkError) return null;
    if (linkError.code !== "identity_already_exists" && linkError.code !== "email_exists") return linkError;
  }
  return logInKeepingGuest(guest, async (auth) => {
    const { data, error } = await auth.signInWithIdToken({
      provider: "apple",
      token: identityToken,
    });
    return { session: data.session, error };
  });
}

/** Fresh tokens for the kept guest, or null when Supabase no longer accepts its login. */
async function refreshGuestStash(stash: GuestStash): Promise<GuestStash | null> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: stash.refreshToken }),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error("Couldn't reach the server. Please try again.");
  const body = (await res.json()) as { access_token: string; refresh_token: string };
  return { ...stash, accessToken: body.access_token, refreshToken: body.refresh_token };
}

type MergeChoice = "move" | "discard" | "discardIfEmpty";
let running: { accountId: string; guestId: string; choice: MergeChoice; task: Promise<void> } | null = null;

async function deleteWithGuestToken(token: string): Promise<boolean> {
  try {
    await deleteGuestAccount(token);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return false;
    throw error;
  }
}

/** Offers to discard only the guests from this login attempt. Returns a message if still blocked. */
export async function confirmDiscardWaitingWorkouts(error: PendingGuestLoginError): Promise<string | null> {
  const confirmed = await new Promise<boolean>((resolve) => {
    Alert.alert(
      "Delete waiting workouts?",
      error.message +
        "\n\nYou can delete the waiting workouts, templates, PRs and weigh-ins and try logging in again. This can't be undone.",
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Delete", style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: false },
    );
  });
  if (!confirmed) return error.message;

  try {
    await running?.task.catch(() => {});
    for (const waiting of error.waiting) {
      await serializeStash(async () => {
        const { data } = await supabase.auth.getSession();
        let entries = await storage.read();
        const stash = entries.find((entry) => entry.guestId === waiting.guestId);
        if (!stash || stash.accountId !== waiting.accountId || stash.guestId === data.session?.user.id)
          return;

        if (
          tokenExpiresSoon(stash.accessToken, Date.now()) ||
          !(await deleteWithGuestToken(stash.accessToken))
        ) {
          const refreshed = await refreshGuestStash(stash);
          if (refreshed) {
            entries = keepGuestStash(entries, refreshed);
            await storage.write(entries);
            changed();
            // A fresh login that's still refused: keep the entry so the delete can be retried.
            if (!(await deleteWithGuestToken(refreshed.accessToken))) {
              throw new Error("Couldn't delete the waiting workouts. Please try again.");
            }
          }
        }
        await discardGuestPhoneData(stash.guestId);
        await storage.write(entries.filter((entry) => entry.guestId !== stash.guestId));
        changed();
      });
    }
    return null;
  } catch (err) {
    return friendlyMessage(err, "Couldn't delete the waiting workouts. Try logging in again to retry.");
  }
}

/**
 * "Move", "Don't move", or the quiet delete of a guest that saved nothing ("discardIfEmpty"), as
 * the account now signed in. One at a time (Today and Profile both show the card). Throws on
 * failure and keeps the stash, so the card can offer Try again.
 */
export function finishGuestMerge(choice: MergeChoice, accountId: string, guestId: string): Promise<void> {
  if (running) {
    if (running.accountId === accountId && running.guestId === guestId && running.choice === choice) {
      return running.task;
    }
    return running.task.catch(() => {}).then(() => finishGuestMerge(choice, accountId, guestId));
  }
  const task = runGuestMerge(choice, accountId, guestId).finally(() => {
    running = null;
  });
  running = { accountId, guestId, choice, task };
  return task;
}

async function runGuestMerge(choice: MergeChoice, accountId: string, guestId: string): Promise<void> {
  let stash = (await readGuestStashes()).find((entry) => entry.guestId === guestId);
  if (!stash) return;
  if (stash.guestId === accountId) return clearGuestStash(stash.guestId);
  if (stash.accountId !== accountId) {
    throw new Error("These workouts belong to the account that logged in first on this phone.");
  }
  if (stash.pendingProfile) {
    if (choice !== "discard") await applyProfile(accountId, stash.pendingProfile);
    return finish(stash.guestId);
  }

  const usable = tokenExpiresSoon(stash.accessToken, Date.now()) ? await refreshGuestStash(stash) : stash;
  if (usable && usable !== stash) {
    await updateKeptGuest(usable);
    stash = usable;
  }
  let token = usable?.accessToken;
  const sendMerge = (guestAccessToken?: string) =>
    apiSend<MergeResponse>(
      "POST",
      "/account/merge-guest",
      { guestId, guestAccessToken, discard: choice !== "move", onlyIfEmpty: choice === "discardIfEmpty" },
      { userId: accountId },
    );

  let res: MergeResponse = { merged: false };
  try {
    if (token || choice !== "discard") res = await sendMerge(token);
  } catch (err) {
    // A stored token can be rejected before its expiry. Try the refresh token before giving up.
    if (choice !== "discard" || !(err instanceof ApiError) || err.code !== "guest_session_invalid") {
      throw err;
    }
    const refreshed = await refreshGuestStash(stash);
    token = refreshed?.accessToken;
    if (refreshed) {
      await updateKeptGuest(refreshed);
      res = await sendMerge(refreshed.accessToken);
    }
  }

  if (choice === "discard" && token && !res.discarded && !res.merged) {
    throw new UserFacingError("Couldn't confirm that the waiting workouts were deleted. Please try again.");
  }
  if (choice === "discardIfEmpty" && res.hasData) {
    await updateKeptGuest({ ...stash, hasData: true }); // it saved something after all: ask
    return;
  }
  if (choice === "discardIfEmpty") {
    if (!res.discarded && !res.merged) {
      throw new Error("Couldn't confirm that the guest was deleted. Please try again.");
    }
    if (res.discarded) await keepUnitsIfAccountHasNone(stash.guestId, accountId);
  }
  if (choice !== "move" && !(choice === "discardIfEmpty" && res.merged)) {
    await discardGuestPhoneData(stash.guestId);
    return clearGuestStash(stash.guestId);
  }

  if (!res.merged && !token) {
    throw new Error(
      "This phone's earlier session has expired, so its workouts can't be moved. You can still choose Don't move.",
    );
  }
  await moveGuestPhoneData(stash.guestId, accountId, res.exerciseMap ?? {}, {
    accountWriteVersion: res.accountWriteVersion,
    guestWriteVersion: res.guestWriteVersion,
  });
  if (res.merged && res.guestProfile) {
    const pending = await decideProfile(stash.guestId, accountId, res.guestProfile);
    if (pending) {
      // Kept until saved: a failed save is retried from the card, after the guest is gone.
      await updateKeptGuest({ ...stash, accountId, pendingProfile: pending });
      await applyProfile(accountId, pending);
    }
  }
  return finish(stash.guestId);
}

async function discardGuestPhoneData(guestId: string): Promise<void> {
  await getWorkoutOutbox(guestId).discard();
  const draft = await loadLiveDraft(guestId);
  if (draft) await clearLiveDraft(guestId, draft.clientId);
  await clearGuestPhoneData(guestId);
}

async function clearGuestPhoneData(guestId: string): Promise<void> {
  await forgetPreferences(guestId);
  await clearApiCache(guestId);
}

async function finish(guestId: string): Promise<void> {
  await clearGuestPhoneData(guestId);
  await clearGuestStash(guestId);
}

const FIELD_LABEL: Record<ProfileField, string> = {
  heightCm: "height",
  birthdate: "date of birth",
  weightUnit: "weight unit",
  heightUnit: "height unit",
};

function show(field: ProfileField, value: string | number | null, heightUnit: HeightUnit): string {
  if (field === "heightCm" && typeof value === "number") {
    // ft/in rounds to the inch: add cm so two close heights never look the same.
    const cm = formatHeight(value, "cm");
    return heightUnit === "cm" ? cm : `${formatHeight(value, heightUnit)} (${cm})`;
  }
  if (field === "heightUnit") return value === "ftin" ? "ft/in" : "cm";
  if (field === "birthdate" && typeof value === "string") {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }
  return String(value);
}

/** Resolves true for "This phone", false for "My account". */
function choose(
  field: ProfileField,
  phone: string | number | null,
  account: string | number | null,
  heightUnit: HeightUnit,
) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      `Which ${FIELD_LABEL[field]} is right?`,
      `This phone: ${show(field, phone, heightUnit)}\nYour account: ${show(field, account, heightUnit)}`,
      [
        { text: "My account", onPress: () => resolve(false) },
        { text: "This phone", onPress: () => resolve(true) },
      ],
      { cancelable: false },
    );
  });
}

/** Fills the account's empty values from the guest and asks about ones that differ. Null when
 *  there's nothing to save. */
async function decideProfile(
  guestId: string,
  accountId: string,
  guestProfile: { heightCm: number | null; birthdate: string | null },
): Promise<PendingProfile | null> {
  const account = await apiGet<Profile>("/profile", { cache: false, userId: accountId });
  const guestPrefs = await readStoredPreferences(guestId);
  const accountPrefs = await readStoredPreferences(accountId);
  const guest: ProfileValues = {
    ...guestProfile,
    weightUnit: guestPrefs?.weight ?? null,
    heightUnit: guestPrefs?.height ?? null,
  };
  const mine: ProfileValues = {
    heightCm: account.heightCm,
    birthdate: account.birthdate,
    weightUnit: accountPrefs?.weight ?? null,
    heightUnit: accountPrefs?.height ?? null,
  };
  const { fill, ask } = profileConflicts(guest, mine);
  const keepPhone = new Set<ProfileField>(Object.keys(fill) as ProfileField[]);
  // Both heights in the unit this phone shows, so they can be compared at a glance.
  const heightUnit = guestPrefs?.height ?? accountPrefs?.height ?? DEFAULT_PREFERENCES.height;
  for (const field of ask) {
    if (await choose(field, guest[field], mine[field], heightUnit)) keepPhone.add(field);
  }

  const pending: PendingProfile = { patch: {} };
  if (keepPhone.has("heightCm") && guest.heightCm !== null) pending.patch.heightCm = guest.heightCm;
  if (keepPhone.has("birthdate") && guest.birthdate !== null) pending.patch.birthdate = guest.birthdate;
  if ((keepPhone.has("weightUnit") || keepPhone.has("heightUnit")) && guestPrefs) {
    const base = accountPrefs ?? DEFAULT_PREFERENCES;
    pending.units = {
      weight: keepPhone.has("weightUnit") ? guestPrefs.weight : base.weight,
      height: keepPhone.has("heightUnit") ? guestPrefs.height : base.height,
      // An account with no units on this phone takes the guest's set, so lb + ft/in keeps its °F.
      ...(accountPrefs ? {} : { temperature: guestPrefs.temperature }),
    };
  }
  return Object.keys(pending.patch).length || pending.units ? pending : null;
}

/** A guest that saved nothing still picked units at setup: the account keeps them when it has
 *  none of its own on this phone (nothing to ask). */
async function keepUnitsIfAccountHasNone(guestId: string, accountId: string): Promise<void> {
  const guestPrefs = await readStoredPreferences(guestId);
  if (!guestPrefs || (await readStoredPreferences(accountId))) return;
  await saveStoredPreferences(accountId, {
    ...DEFAULT_PREFERENCES,
    weight: guestPrefs.weight,
    height: guestPrefs.height,
    temperature: guestPrefs.temperature,
  });
}

/** Saves the chosen values, only as `accountId` (the request fails if another account is signed
 *  in): only the units change in the preferences, nothing else. */
async function applyProfile(accountId: string, pending: PendingProfile): Promise<void> {
  if (Object.keys(pending.patch).length) {
    await apiSend("PATCH", "/profile", pending.patch, { userId: accountId });
  }
  if (pending.units) {
    const base = (await readStoredPreferences(accountId)) ?? DEFAULT_PREFERENCES;
    await saveStoredPreferences(accountId, { ...base, ...pending.units });
  }
}

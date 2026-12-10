// Loads the Apple Health profile comparison and saves choices for the Health tab.
import { apiSendWithToken, ApiError } from "../api/client";
import { getProfile } from "../api/profile";
import { healthAdapter } from ".";
import { profileComparisons, type ProfileComparison } from "./conflicts";
import { getConnectedHealthSession } from "./sync";

export type ProfileChoice = "profile" | "health";

export async function saveHealthProfileChoice(
  userId: string,
  pair: ProfileComparison,
  keep: ProfileChoice,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const session = await getConnectedHealthSession(userId);
  if (!session || signal.aborted) return;
  await apiSendWithToken(session.access_token, "PATCH", "/profile/health-choice", { ...pair, keep });
}

async function compareHealthProfile(userId: string, signal: AbortSignal): Promise<ProfileComparison[]> {
  const options = { userId, cache: false };
  const [profile, heightCm, birthdate] = await Promise.all([
    getProfile(options),
    healthAdapter.fetchHeightCm?.().catch(() => null) ?? null,
    healthAdapter.fetchDateOfBirth?.().catch(() => null) ?? null,
  ]);
  const health = { heightCm, birthdate };
  const comparisons = profileComparisons(profile, health, profile.healthProfileAnswers ?? []);
  let wasEdited = false;
  for (const pair of comparisons) {
    if (signal.aborted) return [];
    if (pair.profileValue !== null) continue;
    try {
      await saveHealthProfileChoice(userId, pair, "health", signal);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      wasEdited = true;
    }
  }
  if (signal.aborted) return [];
  const latest = wasEdited ? await getProfile(options) : profile;
  return profileComparisons(latest, health, latest.healthProfileAnswers ?? []).filter(
    (pair) => pair.profileValue !== null,
  );
}

// Import events and foregrounding can trigger another refresh while the focused review runs.
const pending = new WeakMap<AbortSignal, Promise<ProfileComparison[]>>();

export function loadHealthProfileReview(userId: string, signal: AbortSignal): Promise<ProfileComparison[]> {
  const running = pending.get(signal);
  if (running) return running;
  const review = compareHealthProfile(userId, signal).finally(() => pending.delete(signal));
  pending.set(signal, review);
  return review;
}

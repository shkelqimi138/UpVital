// Shows one unresolved profile or weigh-in choice at a time on the Health tab.
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { apiSend, ApiError, friendlyMessage } from "../../lib/api/client";
import { getWeightHistory } from "../../lib/api/weight";
import { nextWeightConflict, type ProfileComparison, type WeightConflict } from "../../lib/health/conflicts";
import {
  loadHealthProfileReview,
  saveHealthProfileChoice,
  type ProfileChoice,
} from "../../lib/health/review";
import { subscribeToWeightImports } from "../../lib/health/sync";
import { usePreferences } from "../../lib/preferences";
import { spacing, typography, useTheme } from "../../lib/theme";
import { entryKg, RANGE_DAYS } from "../../lib/train/body-weight";
import { formatHeight, toDisplayWeight } from "../../lib/units";
import { FormCard, FormMessage, PrimaryButton, TextButton } from "../profile/form";

type Review = { profile?: ProfileComparison; weight: WeightConflict | null };

function readableDate(ymd: string): string {
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
  return formatter.format(new Date(`${ymd}T00:00:00Z`));
}

/** Two heights one cm apart can round to the same inch. Show tenths of an inch in that case. */
function preciseFeetInches(cm: number): string {
  const tenths = Math.round((cm / 2.54) * 10);
  return `${Math.floor(tenths / 120)} ft ${((tenths % 120) / 10).toLocaleString()} in`;
}

export function HealthReview({ userId }: { userId: string }) {
  const { weight: weightUnit, height: heightUnit } = usePreferences();
  const { textColor, colors } = useTheme();
  const [review, setReview] = useState<Review | null>(null);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState<ProfileChoice | null>(null);
  const revision = useRef(0);
  const writing = useRef(false);
  const focus = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    const signal = focus.current?.signal;
    if (!signal || writing.current) return;
    const request = ++revision.current;
    try {
      const [profile, entries] = await Promise.all([
        loadHealthProfileReview(userId, signal),
        getWeightHistory(RANGE_DAYS.all, { cache: false, userId }),
      ]);
      if (request !== revision.current) return;
      setReview({ profile: profile[0], weight: nextWeightConflict(entries) });
      setLoadingError(null);
    } catch (err) {
      if (request === revision.current) setLoadingError(friendlyMessage(err));
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      focus.current = controller;
      void refresh();
      const unsubscribe = subscribeToWeightImports((account) => {
        if (account === userId) void refresh();
      });
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      return () => {
        controller.abort();
        focus.current = null;
        revision.current++;
        unsubscribe();
        subscription.remove();
      };
    }, [refresh, userId]),
  );

  const profile = review?.profile;
  const weight = review?.weight;
  async function choose(keep: ProfileChoice) {
    const signal = focus.current?.signal;
    if (writing.current || !signal) return;
    writing.current = true;
    revision.current++;
    setSaving(keep);
    setSaveError(null);
    try {
      if (profile) {
        await saveHealthProfileChoice(userId, profile, keep, signal);
      } else if (weight) {
        const kept = keep === "health" ? weight.health : weight.manual;
        const hidden = keep === "health" ? weight.manual : weight.health;
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        await apiSend(
          "POST",
          "/weight/health-choice",
          { keepId: kept.id, hideId: hidden.id, timeZone },
          { userId },
        );
      }
      setReview(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setReview(null);
      setSaveError(friendlyMessage(err));
    } finally {
      writing.current = false;
      setSaving(null);
      void refresh();
    }
  }

  if (!profile && !weight && !loadingError && !saveError) return null;

  let title = "Which weight is right?";
  let currentLabel = "";
  let healthLabel = "";
  if (profile?.field === "heightCm" && profile.profileValue !== null) {
    title = "Which height is right?";
    let current = formatHeight(profile.profileValue, heightUnit);
    let health = formatHeight(profile.healthValue, heightUnit);
    if (heightUnit === "ftin" && current === health) {
      current = preciseFeetInches(profile.profileValue);
      health = preciseFeetInches(profile.healthValue);
    }
    currentLabel = `Profile · ${current}`;
    healthLabel = `Apple Health · ${health}`;
  } else if (profile?.field === "birthdate" && profile.profileValue !== null) {
    title = "Which date of birth is right?";
    currentLabel = `Profile · ${readableDate(profile.profileValue)}`;
    healthLabel = `Apple Health · ${readableDate(profile.healthValue)}`;
  } else if (weight) {
    const display = (entry: WeightConflict["manual"]) =>
      `${toDisplayWeight(entryKg(entry), weightUnit).toLocaleString()} ${weightUnit}`;
    currentLabel = `Logged by you · ${display(weight.manual)}`;
    healthLabel = `Apple Health · ${display(weight.health)}`;
  }

  return (
    <View style={{ marginBottom: spacing.md }}>
      {(profile || weight) && (
        <FormCard>
          <Text
            accessibilityRole="header"
            style={[typography.bodyLarge, { color: textColor, fontWeight: "600" }]}
          >
            {title}
          </Text>
          {!profile && weight && (
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {readableDate(weight.day)}. Your choice hides the other reading from Body weight.
            </Text>
          )}
          <PrimaryButton
            label={currentLabel}
            onPress={() => void choose("profile")}
            busy={saving === "profile"}
            disabled={saving !== null && saving !== "profile"}
          />
          <PrimaryButton
            label={healthLabel}
            onPress={() => void choose("health")}
            busy={saving === "health"}
            disabled={saving !== null && saving !== "health"}
          />
        </FormCard>
      )}
      <FormMessage error={loadingError ?? saveError} />
      {(loadingError || (saveError && !profile && !weight)) && (
        <TextButton
          label="Retry health review"
          onPress={() => {
            setSaveError(null);
            void refresh();
          }}
        />
      )}
    </View>
  );
}

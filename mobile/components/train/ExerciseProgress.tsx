// Your progress on one exercise, shown on the exercise screen: estimated 1-rep max over time, your
// best lift, and the PRs you entered by hand (with Add / Delete).
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { friendlyMessage } from "../../lib/api/client";
import {
  deletePersonalRecord,
  getExerciseProgress,
  getPersonalRecords,
  type PersonalRecord,
  type ProgressPoint,
} from "../../lib/api/personal-records";
import { announce } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { spacing, typography, useTheme } from "../../lib/theme";
import {
  PROGRESS_RANGES,
  chartPoints,
  dayBest,
  pointsInRange,
  progressChange,
  rangePeriod,
  trendEnds,
  type ProgressRange,
} from "../../lib/train/progress";
import { formatSessionDay, formatWeight, localSessionDate } from "../../lib/train/session-format";
import { toDisplayWeight } from "../../lib/units";
import { FormCard, Hint, PrimaryButton } from "../profile/form";
import { LoadError } from "../ui/LoadError";
import { Skeleton } from "../ui/Skeleton";
import { ProgressChart } from "./ProgressChart";
import { Chip, ChipRow, IconButton } from "./ui";

export function ExerciseProgress({ exerciseId, canAdd }: { exerciseId: string; canAdd: boolean }) {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const [points, setPoints] = useState<ProgressPoint[] | null>(null);
  const [best, setBest] = useState<PersonalRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<ProgressRange>("3m");
  const [deleting, setDeleting] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const version = ++request.current;
    try {
      const [history, records] = await Promise.all([getExerciseProgress(exerciseId), getPersonalRecords()]);
      if (version !== request.current) return;
      setPoints(history);
      setBest(records.find((r) => r.exerciseId === exerciseId) ?? null);
      setError(null);
    } catch (err) {
      if (version === request.current) setError(friendlyMessage(err));
    }
  }, [exerciseId]);

  // Back from "Add PR" (or a workout edited elsewhere): show the latest.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const today = localSessionDate(new Date());
  const shown = useMemo(
    () => chartPoints(pointsInRange(points ?? [], range, today), unit),
    [points, range, today, unit],
  );
  const change = progressChange(shown);
  const ends = trendEnds(shown);
  const hasRings = shown.some((p) => p.byHand !== null);
  const byHand = (points ?? []).filter((p) => p.recordId !== null).reverse();
  const period = rangePeriod(range);

  function confirmDelete(point: ProgressPoint) {
    const id = point.recordId;
    if (!id) return;
    Alert.alert(
      "Delete this PR?",
      `${withReps(formatWeight(point.topWeightKg, unit), point)} · ${formatSessionDay(`${point.date}T12:00:00`)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeleting(id);
            try {
              await deletePersonalRecord(id);
              announce("PR deleted.");
              await load();
            } catch (err) {
              Alert.alert("Couldn’t delete the PR", friendlyMessage(err));
            } finally {
              setDeleting(null);
            }
          },
        },
      ],
    );
  }

  if (points === null) {
    return error ? (
      <LoadError what="your progress" message={error} onRetry={() => void load()} />
    ) : (
      <Skeleton height={260} radius={16} />
    );
  }

  return (
    <>
      <FormCard title="Progress">
        {points.length === 0 ? (
          <Hint>Log this exercise with a weight to see your progress here.</Hint>
        ) : (
          <>
            <ChipRow>
              {PROGRESS_RANGES.map((r) => (
                <Chip
                  key={r.value}
                  label={r.label}
                  selected={range === r.value}
                  onPress={() => setRange(r.value)}
                />
              ))}
            </ChipRow>
            {shown.length === 0 ? (
              <Hint>Nothing in {period}. Try All.</Hint>
            ) : shown.length === 1 ? (
              <Hint>
                One day so far: est. 1-rep max {dayBest(shown[0])} {unit}. Log it again to see a trend.
              </Hint>
            ) : (
              <>
                <ProgressChart
                  data={shown}
                  label={`Estimated 1-rep max over ${period}${ends ? `, from ${ends[0]} to ${ends[1]} ${unit}` : ""}${hasRings ? ", with PRs you entered" : ""}`}
                />
                {hasRings && (
                  <Text style={[typography.label, { color: colors.textSecondary }]}>
                    Rings are PRs you entered.
                  </Text>
                )}
                {change !== null && (
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    Est. 1-rep max{" "}
                    {change > 0 ? `up ${change}` : change < 0 ? `down ${-change}` : "unchanged"}
                    {change !== 0 ? ` ${unit}` : ""} over {period}.
                  </Text>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <Text style={[typography.body, { color: colors.status.error }]}>Couldn’t refresh. {error}</Text>
        )}
      </FormCard>

      {best && (
        <FormCard title="Your best">
          <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>
            {formatWeight(best.weightKg, unit)} × {best.reps}
          </Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            Est. 1-rep max {toDisplayWeight(best.estimatedOneRepMax, unit)} {unit} ·{" "}
            {formatSessionDay(`${best.achievedOn}T12:00:00`)}
            {best.heaviestKg > best.weightKg ? ` · Heaviest ${formatWeight(best.heaviestKg, unit)}` : ""}
          </Text>
        </FormCard>
      )}

      {(byHand.length > 0 || canAdd) && (
        <FormCard title="PRs you entered">
          {byHand.length === 0 && <Hint>Tested a lift outside a logged workout? Add it here.</Hint>}
          {byHand.map((p) => (
            <View key={p.recordId} style={styles.row}>
              <View style={styles.flex}>
                <Text style={[typography.bodyLarge, { color: textColor }]}>
                  {withReps(formatWeight(p.topWeightKg, unit), p)}
                </Text>
                <Text style={[typography.body, { color: colors.textSecondary }]}>
                  {formatSessionDay(`${p.date}T12:00:00`)} · est. 1-rep max{" "}
                  {toDisplayWeight(p.estimatedOneRepMax, unit)} {unit}
                </Text>
              </View>
              <IconButton
                icon="trash"
                destructive
                accessibilityLabel={`Delete the PR of ${withReps(formatWeight(p.topWeightKg, unit), p)}`}
                onPress={() => confirmDelete(p)}
                disabled={deleting !== null}
              />
            </View>
          ))}
          {canAdd && (
            <PrimaryButton
              label="Add a PR"
              onPress={() => router.push({ pathname: "/train/record/new", params: { exerciseId } })}
            />
          )}
        </FormCard>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1 },
  bold: { fontWeight: "700" },
});

/** "100 kg × 3" when the server sent reps (PRs entered by hand), else just the weight. */
function withReps(weight: string, p: ProgressPoint): string {
  return typeof p.reps === "number" ? `${weight} × ${p.reps}` : weight;
}

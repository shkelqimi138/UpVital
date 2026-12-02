// Paged list of PRs entered by hand, with their notes and delete actions, on the exercise screen.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { friendlyMessage } from "../../lib/api/client";
import {
  deletePersonalRecord,
  getManualRecords,
  type ManualRecord,
  type ManualRecordPage,
} from "../../lib/api/personal-records";
import { announce } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { spacing, typography, useTheme } from "../../lib/theme";
import { formatSessionDay, formatWeight } from "../../lib/train/session-format";
import { toDisplayWeight } from "../../lib/units";
import { FormCard, Hint, PrimaryButton, TextButton } from "../profile/form";
import { Skeleton } from "../ui/Skeleton";
import { IconButton } from "./ui";

export function ManualPersonalRecords({
  exerciseId,
  canAdd,
  onDelete,
}: {
  exerciseId: string;
  canAdd: boolean;
  onDelete: () => Promise<void>;
}) {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const [page, setPage] = useState<ManualRecordPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const request = useRef(0);
  const pagesShown = useRef(1);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setError(null);
    try {
      let result = await getManualRecords(exerciseId);
      for (let i = 1; i < pagesShown.current && result.next; i++) {
        const older = await getManualRecords(exerciseId, result.next);
        if (current !== request.current) return;
        result = { entries: [...result.entries, ...older.entries], next: older.next };
      }
      if (current === request.current) setPage(result);
    } catch (err) {
      if (current === request.current) setError(friendlyMessage(err));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [exerciseId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function loadMore() {
    if (!page?.next || loading || deleting) return;
    const current = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const older = await getManualRecords(exerciseId, page.next);
      if (current !== request.current) return;
      pagesShown.current += 1;
      setPage({ entries: [...page.entries, ...older.entries], next: older.next });
    } catch (err) {
      if (current === request.current) setError(friendlyMessage(err));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }

  function confirmDelete(record: ManualRecord) {
    Alert.alert(
      "Delete this PR?",
      `${formatWeight(record.weightKg, unit)} × ${record.reps} · ${formatSessionDay(`${record.achievedOn}T12:00:00`)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeleting(true);
            try {
              await deletePersonalRecord(record.id);
              announce("PR deleted.");
              setPage((current) =>
                current
                  ? { ...current, entries: current.entries.filter((entry) => entry.id !== record.id) }
                  : current,
              );
              await Promise.all([load(), onDelete()]);
            } catch (err) {
              Alert.alert("Couldn’t delete the PR", friendlyMessage(err));
            } finally {
              setDeleting(false);
            }
          },
        },
      ],
    );
  }

  if (!canAdd && page?.entries.length === 0 && !error) return null;

  return (
    <FormCard title="PRs you entered">
      {page === null && !error && <Skeleton height={54} radius={12} />}
      {page?.entries.length === 0 && canAdd && (
        <Hint>Tested a lift outside a logged workout? Add it here.</Hint>
      )}
      {page?.entries.map((record) => (
        <View key={record.id} style={styles.row}>
          <View style={styles.detail}>
            <Text style={[typography.bodyLarge, { color: textColor }]}>
              {formatWeight(record.weightKg, unit)} × {record.reps}
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {formatSessionDay(`${record.achievedOn}T12:00:00`)} · est. 1-rep max{" "}
              {toDisplayWeight(record.estimatedOneRepMax, unit)} {unit}
            </Text>
            {record.notes && <Text style={[typography.body, { color: textColor }]}>{record.notes}</Text>}
          </View>
          <IconButton
            icon="trash"
            destructive
            accessibilityLabel={`Delete the PR of ${formatWeight(record.weightKg, unit)} × ${record.reps}`}
            onPress={() => confirmDelete(record)}
            disabled={loading || deleting}
          />
        </View>
      ))}
      {error && <Text style={[typography.body, { color: colors.status.error }]}>{error}</Text>}
      {page?.next ? (
        <TextButton label="Load older PRs" onPress={() => void loadMore()} disabled={loading || deleting} />
      ) : error ? (
        <TextButton label="Try again" onPress={() => void load()} disabled={loading || deleting} />
      ) : null}
      {canAdd && (
        <PrimaryButton
          label="Add a PR"
          onPress={() => router.push({ pathname: "/train/record/new", params: { exerciseId } })}
        />
      )}
    </FormCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  detail: { flex: 1 },
});

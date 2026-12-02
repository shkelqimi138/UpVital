// Workout log feedback shared by Today and Train, including pending saves and synced PRs.
import { useIsFocused } from "expo-router";
import { Alert, StyleSheet, Text, View } from "react-native";
import { announce } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { brand, spacing, typography, useTheme } from "../../lib/theme";
import { useWorkoutOutbox } from "../../lib/train/workout-sync";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";
import { NewPrSheet } from "./NewPrSheet";
import { PillButton } from "./ui";

export function WorkoutSyncNotice({ showPrs }: { showPrs: boolean }) {
  const { outbox, snapshot } = useWorkoutOutbox();
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const isFocused = useIsFocused();
  if (!outbox) return null;

  const entries = snapshot.entries.filter(({ save }) => save.clientId !== snapshot.foregroundId);
  const pending = entries.filter((entry) => !entry.error);
  const failed = entries.filter((entry) => entry.error);
  const reportStorageError = () => announce("Couldn’t update the workout on this phone.", isFocused);

  return (
    <>
      {pending.length > 0 && (
        <Card style={styles.row} accessibilityLiveRegion="polite">
          <Icon name="stopwatch" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, styles.flex, { color: textColor }]}>
            {pending.length === 1
              ? `${pending[0].save.name} is waiting`
              : `${pending.length} workouts are waiting`}{" "}
            to sync.
          </Text>
        </Card>
      )}
      {failed.map(({ save, error }) => (
        <Card key={save.clientId} style={styles.failure}>
          <Text style={[typography.body, styles.bold, { color: textColor }]}>Couldn’t sync {save.name}</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>{error}</Text>
          <View style={styles.row}>
            {save.kind === "session" && (
              <PillButton
                label="Retry"
                accessibilityLabel={`Retry syncing ${save.name}`}
                onPress={() => void outbox.retry(save.clientId).catch(reportStorageError)}
              />
            )}
            <PillButton
              label="Remove"
              accessibilityLabel={`Remove ${save.name} from the queue`}
              onPress={() =>
                Alert.alert("Remove queued workout?", save.name, [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Remove",
                    style: "destructive",
                    onPress: () => void outbox.dismissFailure(save.clientId).catch(reportStorageError),
                  },
                ])
              }
            />
          </View>
        </Card>
      ))}
      <NewPrSheet
        prs={isFocused && showPrs ? (snapshot.celebrations[0] ?? []) : []}
        unit={unit}
        onClose={() => outbox.dismissCelebration()}
      />
    </>
  );
}

export function LoggedNotice({
  name,
  undoing,
  onUndo,
  onEdit,
}: {
  name: string;
  undoing: boolean;
  onUndo: () => void;
  onEdit: () => void;
}) {
  const { textColor } = useTheme();
  return (
    <Card style={styles.row} accessibilityLiveRegion="polite">
      <Icon name="checkmark" size={20} color={brand.green} />
      <Text style={[typography.body, styles.bold, styles.flex, { color: textColor }]}>Logged {name}</Text>
      <PillButton
        label="Undo"
        compact
        accessibilityLabel={`Undo logging ${name}`}
        onPress={onUndo}
        busy={undoing}
      />
      <PillButton
        label="Edit"
        compact
        accessibilityLabel={`Edit the ${name} workout`}
        onPress={onEdit}
        disabled={undoing}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  failure: { gap: spacing.sm },
  flex: { flex: 1 },
  bold: { fontWeight: "700" },
});

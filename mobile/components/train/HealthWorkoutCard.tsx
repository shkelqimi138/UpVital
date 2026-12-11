// A Today card for reviewing, logging or dismissing a workout imported from Apple Health. The
// first card is shown in full; the others are compact rows that open into the full card.
import { StyleSheet, Text, View } from "react-native";
import type { HealthWorkoutSuggestion } from "../../lib/api/today";
import { spacing, typography, useTheme } from "../../lib/theme";
import { healthWorkoutCard } from "../../lib/train/health-workout-card";
import { Card } from "../ui/Card";
import { PillButton, PressableCard } from "./ui";

export function HealthWorkoutCard({
  workout,
  onLog,
  onPick,
  onDismiss,
  disabled,
  compact = false,
  onExpand,
}: {
  workout: HealthWorkoutSuggestion;
  onLog: (label: string, template?: { id: string; name: string }) => void;
  onPick: () => void;
  onDismiss: (label: string) => void;
  disabled: boolean;
  /** Show a one-line row instead; tapping it calls `onExpand`. */
  compact?: boolean;
  onExpand?: () => void;
}) {
  const { colors, shadows, textColor } = useTheme();
  const { label, details, prompt, primary, showOther, accessibilityLabel } = healthWorkoutCard(workout);
  function pressPrimary() {
    if (primary.kind === "picker") onPick();
    else onLog(label, primary.kind === "template" ? primary.template : undefined);
  }

  if (compact && onExpand) {
    return (
      <PressableCard accessibilityLabel={`${accessibilityLabel}. Show options`} onPress={onExpand}>
        <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]} numberOfLines={1}>
          {details}
        </Text>
      </PressableCard>
    );
  }

  return (
    <Card style={[styles.card, shadows.card]}>
      <View accessible accessibilityLabel={accessibilityLabel}>
        <Text style={[typography.listStat, { color: textColor }]}>{label}</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>{details}</Text>
        {prompt && <Text style={[typography.body, { color: textColor }]}>{prompt}</Text>}
      </View>
      <View style={styles.actions}>
        <PillButton
          label={primary.label}
          accessibilityLabel={primary.kind === "picker" ? `Choose a template for ${label}` : primary.label}
          filled
          disabled={disabled}
          onPress={pressPrimary}
        />
      </View>
      <View style={styles.actions}>
        {showOther && (
          <PillButton
            label="Other…"
            accessibilityLabel={`Choose a template for ${label}`}
            disabled={disabled}
            onPress={onPick}
          />
        )}
        <PillButton
          label="Dismiss"
          accessibilityLabel={`Dismiss ${label} from Apple Health`}
          onPress={() => onDismiss(label)}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  actions: { flexDirection: "row", gap: spacing.sm },
  bold: { fontWeight: "600" },
});

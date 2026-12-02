// One exercise of a workout being logged or edited: its sets as rows of reps, weight and a done
// tick, plus add / remove set. Used by the live workout and by the saved-workout screen.
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { brand, radius, spacing, typography, useTheme } from "../../lib/theme";
import {
  addSet,
  removeSet,
  SESSION_LIMITS,
  type SessionExerciseRow,
  type SetRow,
} from "../../lib/train/session-form";
import type { WeightUnit } from "../../lib/units";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";
import { IconButton } from "./ui";

export function SessionExerciseCard({
  row,
  unit,
  onUpdate,
  onRemove,
  onSetTicked,
}: {
  row: SessionExerciseRow;
  unit: WeightUnit;
  /** Applies a change to this exercise. A function of the latest row, not a finished row: a tick
   *  that lands right after typing must not be overwritten by the keystroke's older copy. */
  onUpdate: (key: string, change: (row: SessionExerciseRow) => SessionExerciseRow) => void;
  onRemove: () => void;
  /** Called after a set is ticked done (not when un-ticked) — the live workout starts the rest timer. */
  onSetTicked?: (set: SetRow) => void;
}) {
  const { colors, textColor, shadows } = useTheme();
  const updateSet = (key: string, patch: (set: SetRow) => Partial<SetRow>) =>
    onUpdate(row.key, (r) => ({
      ...r,
      sets: r.sets.map((s) => (s.key === key ? { ...s, ...patch(s) } : s)),
    }));

  // Ticks decided since the last render. A second tap before React re-renders must flip the set
  // back — not tick it again from a stale `set.completed` and restart the rest timer.
  const decided = useRef(new Map<string, boolean>());
  useEffect(() => {
    decided.current.clear();
  });

  function toggle(set: SetRow) {
    const completed = !(decided.current.get(set.key) ?? set.completed);
    decided.current.set(set.key, completed);
    updateSet(set.key, () => ({ completed }));
    if (completed) onSetTicked?.(set);
  }

  return (
    <Card style={[styles.card, shadows.card]}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{row.name}</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>{row.category}</Text>
        </View>
        <IconButton icon="close" destructive accessibilityLabel={`Remove ${row.name}`} onPress={onRemove} />
      </View>

      <View style={styles.setRow} importantForAccessibility="no-hide-descendants">
        <Text style={[typography.micro, styles.setNo, { color: colors.textTertiary }]}>SET</Text>
        <Text style={[typography.micro, styles.cell, { color: colors.textTertiary }]}>REPS</Text>
        <Text style={[typography.micro, styles.cell, { color: colors.textTertiary }]}>
          {unit.toUpperCase()}
        </Text>
        <Text style={[typography.micro, styles.tickHead, { color: colors.textTertiary }]}>DONE</Text>
      </View>

      {row.sets.map((set, i) => {
        const n = i + 1;
        return (
          <View key={set.key} style={styles.setRow}>
            <Text style={[typography.body, styles.setNo, { color: colors.textSecondary }]}>{n}</Text>
            <TextInput
              style={[styles.input, styles.cell, { color: textColor, backgroundColor: colors.cardInset }]}
              value={set.reps}
              onChangeText={(reps) => updateSet(set.key, () => ({ reps }))}
              keyboardType="number-pad"
              selectTextOnFocus
              accessibilityLabel={`${row.name} set ${n} reps`}
            />
            <TextInput
              style={[styles.input, styles.cell, { color: textColor, backgroundColor: colors.cardInset }]}
              value={set.weight}
              onChangeText={(weight) => updateSet(set.key, () => ({ weight }))}
              keyboardType="decimal-pad"
              placeholder="—"
              placeholderTextColor={colors.textTertiary}
              selectTextOnFocus
              accessibilityLabel={`${row.name} set ${n} weight in ${unit}`}
            />
            <Pressable
              onPress={() => toggle(set)}
              hitSlop={6}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: set.completed }}
              accessibilityLabel={`${row.name} set ${n} done`}
              style={({ pressed }) => [
                styles.tick,
                {
                  backgroundColor: set.completed ? brand.greenDeep : colors.cardInset,
                  borderColor: set.completed ? brand.green : colors.border,
                },
                pressed && styles.pressed,
              ]}
            >
              <Icon name="checkmark" size={18} color={set.completed ? "#FFFFFF" : colors.textTertiary} />
            </Pressable>
          </View>
        );
      })}

      <View style={styles.footer}>
        <Pressable
          onPress={() => onUpdate(row.key, addSet)}
          disabled={row.sets.length >= SESSION_LIMITS.sets}
          accessibilityRole="button"
          accessibilityLabel={`Add a set to ${row.name}`}
          hitSlop={8}
          style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}
        >
          <Text style={[typography.body, styles.bold, { color: colors.link }]}>Add set</Text>
        </Pressable>
        {row.sets.length > 1 && (
          <Pressable
            onPress={() => onUpdate(row.key, (r) => removeSet(r, r.sets[r.sets.length - 1].key))}
            accessibilityRole="button"
            accessibilityLabel={`Remove the last set of ${row.name}`}
            hitSlop={8}
            style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}
          >
            <Text style={[typography.body, { color: colors.textSecondary }]}>Remove set</Text>
          </Pressable>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  setRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  setNo: { width: 32, textAlign: "center" },
  cell: { flex: 1, textAlign: "center" },
  tickHead: { width: 44, textAlign: "center" },
  input: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.field,
    fontSize: 15,
  },
  tick: {
    width: 44,
    height: 40,
    borderRadius: radius.field,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: { flexDirection: "row", justifyContent: "space-between", paddingTop: spacing.xs },
  footerButton: { minHeight: 36, justifyContent: "center" },
  bold: { fontWeight: "700" },
  pressed: { opacity: 0.5 },
});

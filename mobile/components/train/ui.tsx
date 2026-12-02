// Small building blocks shared by the Train tab and its screens: selectable chips, a search field,
// a compact number input and a tappable card. They follow the Profile form kit's look
// (components/profile/form.tsx) so the gym screens feel like the rest of the app.
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { brand, radius, spacing, typography, useTheme } from "../../lib/theme";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";

/** A pill that can be on or off (a category filter, a weekday). 44 pt tall touch target. */
export function Chip({
  label,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? brand.greenDeep : colors.pill,
          borderColor: selected ? brand.green : colors.border,
        },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, { color: selected ? "#FFFFFF" : colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

/** A horizontally scrolling row of chips. */
export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder = "Search exercises",
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
}) {
  const { colors, textColor } = useTheme();
  return (
    <View style={[styles.search, { backgroundColor: colors.cardInset }]}>
      <Icon name="search" size={18} color={colors.textTertiary} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        style={[styles.searchInput, { color: textColor }]}
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="while-editing"
        returnKeyType="search"
        accessibilityLabel={placeholder}
      />
    </View>
  );
}

/** A small labelled input for sets / reps / weight inside an exercise row. */
export function NumberField({ label, ...input }: { label: string } & TextInputProps) {
  const { colors, textColor } = useTheme();
  return (
    <View style={styles.numberField}>
      <Text style={[typography.micro, { color: colors.textTertiary }]}>{label}</Text>
      <TextInput
        style={[styles.numberInput, { color: textColor, backgroundColor: colors.cardInset }]}
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel={label}
        selectTextOnFocus
        {...input}
      />
    </View>
  );
}

/** A card that opens something when tapped (a template, a starter). */
export function PressableCard({
  onPress,
  accessibilityLabel,
  children,
}: {
  onPress: () => void;
  accessibilityLabel: string;
  children: ReactNode;
}) {
  const { colors, shadows } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      <Card style={[styles.pressableCard, shadows.card]}>
        <View style={{ flex: 1, gap: spacing.xs }}>{children}</View>
        <Icon name="chevronRight" size={17} color={colors.textTertiary} />
      </Card>
    </Pressable>
  );
}

/** A compact pill button inside a card (Log, Start): filled for the main one, outlined otherwise. */
export function PillButton({
  label,
  onPress,
  accessibilityLabel,
  filled = false,
  compact = false,
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel: string;
  filled?: boolean;
  /** Its own width instead of sharing the row. */
  compact?: boolean;
  busy?: boolean;
  disabled?: boolean;
}) {
  const color = filled ? "#FFFFFF" : brand.green;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: busy || disabled, busy }}
      style={({ pressed }) => [
        styles.pill,
        compact && styles.pillCompact,
        filled
          ? { backgroundColor: brand.greenDeep, borderColor: brand.greenDeep }
          : { borderColor: brand.green },
        (pressed || disabled) && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <Text style={[typography.body, styles.pillText, { color }]}>{label}</Text>
      )}
    </Pressable>
  );
}

/** Small round icon button (move up/down, remove) with a 44 pt touch target. */
export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  disabled = false,
  destructive = false,
}: {
  icon: "arrowUp" | "arrowDown" | "close" | "trash" | "add" | "remove";
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.iconButton, (pressed || disabled) && styles.pressed]}
    >
      <Icon
        name={icon}
        size={18}
        color={destructive ? colors.status.error : disabled ? colors.textTertiary : colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: { fontWeight: "600", fontSize: 13 },
  chipRow: { gap: spacing.sm, paddingVertical: spacing.xs },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.field,
  },
  searchInput: { flex: 1, paddingVertical: spacing.md, fontSize: 15 },
  numberField: { flex: 1, gap: spacing.xs },
  numberInput: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.field,
    fontSize: 15,
    textAlign: "center",
  },
  pressableCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  iconButton: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  pill: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pillCompact: { flex: 0, minWidth: 64 },
  pillText: { fontWeight: "700" },
  pressed: { opacity: 0.5 },
});

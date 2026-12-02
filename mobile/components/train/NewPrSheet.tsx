// "New PR!" — shown after a save that beat your best on one or more exercises. A plain RN Modal
// (slides up from the bottom), so any screen can show it without a route.
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { NewPr } from "../../lib/api/training-sessions";
import { brand, spacing, typography, useTheme } from "../../lib/theme";
import { formatWeight } from "../../lib/train/session-format";
import { toDisplayWeight, type WeightUnit } from "../../lib/units";
import { PrimaryButton } from "../profile/form";
import { Icon } from "../ui/Icon";

export function NewPrSheet({ prs, unit, onClose }: { prs: NewPr[]; unit: WeightUnit; onClose: () => void }) {
  const { colors, textColor, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const visible = prs.length > 0;
  const title = prs.length === 1 ? "New PR!" : `${prs.length} new PRs!`;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityLabel="Close"
        accessibilityRole="button"
      />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.card,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            paddingBottom: insets.bottom + spacing.lg,
          },
        ]}
        accessibilityViewIsModal
      >
        <View style={[styles.badge, { backgroundColor: brand.greenDeep }]}>
          <Icon name="trophy" size={28} color="#FFFFFF" />
        </View>
        <Text
          style={[typography.sectionTitle, styles.center, { color: textColor }]}
          accessibilityRole="header"
        >
          {title}
        </Text>
        {prs.map((pr) => (
          <View key={pr.exerciseId} style={[styles.row, { borderColor: colors.border }]}>
            <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{pr.exerciseName}</Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {formatWeight(pr.weightKg, unit)} × {pr.reps} · est. 1-rep max{" "}
              {toDisplayWeight(pr.estimatedOneRepMax, unit)} {unit}
              {pr.previousEstimatedOneRepMax > 0
                ? ` (was ${toDisplayWeight(pr.previousEstimatedOneRepMax, unit)})`
                : ""}
            </Text>
          </View>
        ))}
        <PrimaryButton label="Nice" onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { padding: spacing.lg, gap: spacing.md },
  badge: {
    alignSelf: "center",
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  row: { gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  bold: { fontWeight: "700" },
});

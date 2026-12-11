// A sheet for choosing which template (yours or a built-in starter) to log with an Apple Health workout.
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, SectionList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getTemplates, type SessionKind, type Template } from "../../lib/api/templates";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { healthWorkoutPickerSections } from "../../lib/train/health-workout-card";
import { LoadError } from "../ui/LoadError";

export function HealthWorkoutTemplatePicker({
  kind,
  visible,
  onClose,
  onDismiss,
  onPick,
}: {
  kind: SessionKind;
  visible: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onPick: (template: Template) => void;
}) {
  const { colors, textColor } = useTheme();
  const insets = useSafeAreaInsets();
  const [sections, setSections] = useState<{ title: string; data: Template[] }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getTemplates().then(
      ({ mine, starters }) => {
        if (!cancelled) setSections(healthWorkoutPickerSections(mine, starters, kind));
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, kind]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.background }]}>
        <View style={styles.header}>
          <Text
            style={[typography.sectionTitle, styles.title, { color: textColor }]}
            accessibilityRole="header"
          >
            Choose a template
          </Text>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close template picker"
            style={styles.close}
          >
            <Text style={[typography.bodyLarge, { color: colors.link }]}>Cancel</Text>
          </Pressable>
        </View>
        {failed ? (
          <View style={styles.padded}>
            <LoadError
              what="your templates"
              onRetry={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            />
          </View>
        ) : sections === null ? (
          <ActivityIndicator
            color={brand.green}
            style={styles.padded}
            accessibilityLabel="Loading templates"
          />
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(item) => item.id}
            stickySectionHeadersEnabled={false}
            renderSectionHeader={({ section }) => (
              <Text
                accessibilityRole="header"
                style={[typography.body, styles.sectionHeader, { color: colors.textSecondary }]}
              >
                {section.title}
              </Text>
            )}
            contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
            ListEmptyComponent={
              <Text style={[typography.body, styles.padded, { color: colors.textSecondary }]}>
                No templates yet. You can create one in Train.
              </Text>
            }
            renderItem={({ item }) => {
              const kindLabel = item.kind === "strength" ? "Strength" : "Timed";
              return (
                <Pressable
                  onPress={() => onPick(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Log as ${item.name}, ${kindLabel}`}
                  style={({ pressed }) => [
                    styles.row,
                    { borderColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[typography.bodyLarge, { color: textColor }]}>{item.name}</Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>{kindLabel}</Text>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
  },
  title: { flex: 1 },
  close: { minHeight: 44, justifyContent: "center" },
  padded: { padding: layout.screenPadding },
  sectionHeader: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
  },
  row: {
    minHeight: 44,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.5 },
});

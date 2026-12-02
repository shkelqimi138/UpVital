// Exercise picker: a page sheet to search the library and pick an exercise for a template (and,
// in later screens, a session). If the exercise isn't there, it can be created on the spot as a
// custom exercise — pick its category, and it's added to the library and picked in one go.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../../lib/api/client";
import { createExercise, getExercises, type Exercise } from "../../lib/api/exercises";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import {
  CUSTOM_CATEGORIES,
  filterExercises,
  groupByCategory,
  hasExerciseNamed,
  sortCategories,
} from "../../lib/train/exercise-search";
import { LoadError } from "../ui/LoadError";
import { Chip, ChipRow, SearchField } from "./ui";

export function ExercisePicker({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (exercise: Exercise) => void;
}) {
  const { colors, textColor } = useTheme();
  const insets = useSafeAreaInsets();
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Set synchronously, so a quick double tap on a category can't send two creates.
  const creatingRef = useRef(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setExercises(await getExercises());
    } catch {
      setLoadFailed(true);
    }
  }, []);

  // Fresh search each time it opens; the list itself is served from the API cache when offline.
  useEffect(() => {
    if (!visible) return;
    setQuery("");
    setCategory(null);
    setCreateError(null);
    void load();
  }, [visible, load]);

  const categories = useMemo(() => sortCategories((exercises ?? []).map((e) => e.category)), [exercises]);
  const sections = useMemo(
    () =>
      groupByCategory(filterExercises(exercises ?? [], query, category)).map((g) => ({
        title: g.category,
        data: g.exercises,
      })),
    [exercises, query, category],
  );

  const typedName = query.trim();
  const canCreate = exercises !== null && typedName.length > 0 && !hasExerciseNamed(exercises, typedName);

  function pick(exercise: Exercise) {
    Keyboard.dismiss(); // the search field mustn't stay focused once the sheet is gone
    onPick(exercise);
    onClose();
  }

  function close() {
    Keyboard.dismiss();
    onClose();
  }

  async function createAndPick(newCategory: string) {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createExercise({ name: typedName.slice(0, 80), category: newCategory });
      pick(created);
    } catch (err) {
      setCreateError(friendlyMessage(err));
      // It may exist after all — e.g. an earlier try timed out but saved, so this one hit "you
      // already have one with that name". Reload, so it shows in the list and can be picked.
      void load();
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={[styles.sheet, { backgroundColor: colors.background }]}>
        <View style={styles.header}>
          <Text style={[typography.sectionTitle, { color: textColor }]} accessibilityRole="header">
            Add exercise
          </Text>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Text style={[typography.bodyLarge, { color: colors.link, fontWeight: "600" }]}>Done</Text>
          </Pressable>
        </View>
        <View style={styles.controls}>
          <SearchField value={query} onChangeText={setQuery} />
          <ChipRow>
            <Chip label="All" selected={category === null} onPress={() => setCategory(null)} />
            {categories.map((c) => (
              <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(c)} />
            ))}
          </ChipRow>
        </View>

        {loadFailed && !exercises ? (
          <View style={styles.padded}>
            <LoadError what="the exercises" onRetry={() => void load()} />
          </View>
        ) : !exercises ? (
          <ActivityIndicator style={styles.padded} color={brand.green} />
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(e) => e.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
            stickySectionHeadersEnabled={false}
            renderSectionHeader={({ section }) => (
              <Text style={[typography.micro, styles.sectionHeader, { color: colors.textTertiary }]}>
                {section.title.toUpperCase()}
              </Text>
            )}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => pick(item)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${item.name}`}
                style={({ pressed }) => [
                  styles.row,
                  { borderColor: colors.border },
                  pressed && styles.pressed,
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[typography.bodyLarge, { color: textColor }]}>{item.name}</Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    {[item.muscle, item.equipment, item.custom ? "Custom" : null].filter(Boolean).join(" · ")}
                  </Text>
                </View>
              </Pressable>
            )}
            ListEmptyComponent={
              !canCreate ? (
                <Text style={[typography.body, styles.padded, { color: colors.textSecondary }]}>
                  No exercises match.
                </Text>
              ) : null
            }
            ListFooterComponent={
              canCreate ? (
                <View style={[styles.create, { borderColor: colors.border }]}>
                  <Text style={[typography.bodyLarge, { color: textColor }]}>
                    Create “{typedName}” as your own exercise
                  </Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    Pick its muscle group to add it:
                  </Text>
                  {creating ? (
                    <ActivityIndicator color={brand.green} />
                  ) : (
                    <View style={styles.wrap}>
                      {CUSTOM_CATEGORIES.map((c) => (
                        <Chip
                          key={c}
                          label={c}
                          selected={false}
                          onPress={() => void createAndPick(c)}
                          accessibilityLabel={`Create ${typedName} in ${c}`}
                        />
                      ))}
                    </View>
                  )}
                  {createError && (
                    <Text style={[typography.body, { color: colors.status.error }]}>{createError}</Text>
                  )}
                </View>
              ) : null
            }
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
    justifyContent: "space-between",
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  controls: { paddingHorizontal: layout.screenPadding, gap: spacing.sm, paddingBottom: spacing.sm },
  padded: { padding: layout.screenPadding },
  sectionHeader: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
    letterSpacing: 0.6,
  },
  row: {
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
  },
  create: {
    margin: layout.screenPadding,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pressed: { opacity: 0.5 },
});

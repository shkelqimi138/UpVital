// Train tab (the gym tracker): your workout templates and the exercise library. Logging and
// history arrive in the next steps; this screen is where templates are built and kept.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PrimaryButton, TextButton } from "../../components/profile/form";
import { Chip, ChipRow, PressableCard, SearchField } from "../../components/train/ui";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SettingsGroup, SettingsRow } from "../../components/ui/SettingsGroup";
import { Skeleton } from "../../components/ui/Skeleton";
import { friendlyMessage } from "../../lib/api/client";
import { getExercises, type Exercise } from "../../lib/api/exercises";
import { getTemplates, type Template } from "../../lib/api/templates";
import { layout, spacing, typography, useTheme } from "../../lib/theme";
import { filterExercises, groupByCategory, sortCategories } from "../../lib/train/exercise-search";
import { templateSummary } from "../../lib/train/template-form";
import { formatWeekdays } from "../../lib/train/weekdays";

type Section = "templates" | "exercises";

const SECTIONS: { value: Section; label: string }[] = [
  { value: "templates", label: "Templates" },
  { value: "exercises", label: "Exercises" },
];

export default function TrainScreen() {
  const { colors, textColor } = useTheme();
  const insets = useSafeAreaInsets();
  const [section, setSection] = useState<Section>("templates");
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  // Each list loads on its own, so one failing request doesn't hide the other section.
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [exercisesError, setExercisesError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [t, e] = await Promise.allSettled([getTemplates(), getExercises()]);
    if (t.status === "fulfilled") {
      setTemplates(t.value.mine);
      setTemplatesError(null);
    } else {
      setTemplatesError(friendlyMessage(t.reason));
    }
    if (e.status === "fulfilled") {
      setExercises(e.value);
      setExercisesError(null);
    } else {
      setExercisesError(friendlyMessage(e.reason));
    }
  }, []);

  // Reload whenever the tab comes back into view, so a template saved in the editor shows up.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function handleRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const data = section === "templates" ? templates : exercises;
  const error = section === "templates" ? templatesError : exercisesError;

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.container, { paddingTop: insets.top + spacing.sm }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <Text style={[typography.screenTitle, { color: textColor }]}>Train</Text>
      <SegmentedControl options={SECTIONS} value={section} onChange={setSection} />
      <OfflineBanner />

      {/* A refresh that failed while older data is on screen: say so instead of failing silently. */}
      {error && data !== null && (
        <Text style={[typography.body, { color: colors.status.error }]} accessibilityLiveRegion="polite">
          Couldn’t refresh — showing what was loaded before. Pull down to try again.
        </Text>
      )}
      {data === null ? (
        error ? (
          <LoadError
            what={section === "templates" ? "your templates" : "the exercises"}
            message={error}
            onRetry={() => void load()}
          />
        ) : (
          <TrainSkeleton />
        )
      ) : section === "templates" ? (
        <TemplatesSection templates={templates!} />
      ) : (
        <ExercisesSection exercises={exercises!} />
      )}
    </ScrollView>
  );
}

function TemplatesSection({ templates }: { templates: Template[] }) {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const openStarters = () => router.push("/train/starters");
  const newTemplate = () => router.push({ pathname: "/train/template/[id]", params: { id: "new" } });

  if (templates.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={[typography.sectionTitle, { color: textColor }]}>No templates yet</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          A template is a workout you repeat — like “Monday Session”: bench press 3×12, triceps 3×12. Save it
          once, then log it with one tap every time you train.
        </Text>
        <PrimaryButton label="Start from a ready-made template" onPress={openStarters} />
        <TextButton label="Build your own" onPress={newTemplate} />
      </View>
    );
  }

  return (
    <View style={styles.list}>
      {templates.map((t) => {
        const days = formatWeekdays(t.weekdays);
        // templateSummary already says "Timed" for a timed template with no length; only add the
        // activity when there is one.
        const line = [t.kind === "timed" ? t.activity : null, templateSummary(t), days || null]
          .filter(Boolean)
          .join(" · ");
        return (
          <PressableCard
            key={t.id}
            onPress={() => router.push({ pathname: "/train/template/[id]", params: { id: t.id } })}
            accessibilityLabel={`${t.name}, ${line}. Edit template`}
          >
            <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{t.name}</Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>{line}</Text>
          </PressableCard>
        );
      })}
      <PrimaryButton label="New template" onPress={newTemplate} />
      <TextButton label="Ready-made templates" onPress={openStarters} />
    </View>
  );
}

function ExercisesSection({ exercises }: { exercises: Exercise[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const categories = useMemo(() => sortCategories(exercises.map((e) => e.category)), [exercises]);
  const groups = useMemo(
    () => groupByCategory(filterExercises(exercises, query, category)),
    [exercises, query, category],
  );

  return (
    <View style={styles.list}>
      <SearchField value={query} onChangeText={setQuery} />
      <ChipRow>
        <Chip label="All" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(c)} />
        ))}
      </ChipRow>
      {groups.length === 0 && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>No exercises match.</Text>
      )}
      {groups.map((g) => (
        <SettingsGroup key={g.category} title={g.category} inset={false}>
          {g.exercises.map((e) => (
            <SettingsRow
              key={e.id}
              title={e.name}
              subtitle={[e.muscle, e.equipment].filter(Boolean).join(" · ") || undefined}
              value={e.custom ? "Custom" : undefined}
              onPress={() => router.push({ pathname: "/train/exercise/[id]", params: { id: e.id } })}
            />
          ))}
        </SettingsGroup>
      ))}
      <PrimaryButton
        label="New exercise"
        onPress={() => router.push({ pathname: "/train/exercise/[id]", params: { id: "new" } })}
      />
    </View>
  );
}

function TrainSkeleton() {
  return (
    <View style={styles.list} accessibilityLabel="Loading your training">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} height={72} radius={20} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: layout.screenPadding, paddingBottom: 40, gap: spacing.md },
  list: { gap: spacing.md },
  empty: { gap: spacing.md, paddingTop: spacing.md },
  bold: { fontWeight: "700" },
});

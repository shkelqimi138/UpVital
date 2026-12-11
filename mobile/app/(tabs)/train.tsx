// Train tab (the gym tracker): your workout templates — log one with a tap or Start it live — your
// history, and the exercise library.
import { useFocusEffect, useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PrimaryButton, TextButton } from "../../components/profile/form";
import { NewPrSheet } from "../../components/train/NewPrSheet";
import {
  LoggedNotice,
  NOTICE_TOAST_SPACE,
  NoticeToasts,
  WorkoutSyncNotice,
} from "../../components/train/WorkoutNotices";
import { Chip, ChipRow, PillButton, PressableCard, SearchField } from "../../components/train/ui";
import { Card } from "../../components/ui/Card";
import { Icon } from "../../components/ui/Icon";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SettingsGroup, SettingsRow } from "../../components/ui/SettingsGroup";
import { BodyWeightCard } from "../../components/train/BodyWeightCard";
import { Skeleton } from "../../components/ui/Skeleton";
import { friendlyMessage } from "../../lib/api/client";
import { getExercises, type Exercise } from "../../lib/api/exercises";
import { getPersonalRecords, type PersonalRecord } from "../../lib/api/personal-records";
import { getTemplates, type Template } from "../../lib/api/templates";
import { getSessions, type SessionSummary } from "../../lib/api/training-sessions";
import { usePreferences } from "../../lib/preferences";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { filterExercises, groupByCategory, sortCategories } from "../../lib/train/exercise-search";
import { elapsedSeconds, type LiveDraft } from "../../lib/train/live-draft";
import { loadLiveDraft, subscribeLiveDraft } from "../../lib/train/live-storage";
import {
  formatDuration,
  formatSessionDay,
  formatTimeOfDay,
  formatWeight,
  localSessionDate,
  sessionSummaryLine,
} from "../../lib/train/session-format";
import { templateSummary } from "../../lib/train/template-form";
import { useTemplateWorkoutActions } from "../../lib/train/use-template-workout-actions";
import { formatWeekdays } from "../../lib/train/weekdays";
import { pendingOneTapTemplateIds } from "../../lib/train/workout-outbox";
import { useWorkoutOutbox } from "../../lib/train/workout-sync";
import { toDisplayWeight, type WeightUnit } from "../../lib/units";

type Section = "templates" | "history" | "exercises" | "progress";

const SECTIONS: { value: Section; label: string }[] = [
  { value: "templates", label: "Templates" },
  { value: "history", label: "History" },
  { value: "exercises", label: "Exercises" },
  { value: "progress", label: "Progress" },
];

const PAGE = 30;

export default function TrainScreen() {
  const isFocused = useIsFocused();
  const { colors, textColor } = useTheme();
  const insets = useSafeAreaInsets();
  const { userId, snapshot, outbox } = useWorkoutOutbox();
  const { weight: unit } = usePreferences();
  const [section, setSection] = useState<Section>("templates");
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [records, setRecords] = useState<PersonalRecord[] | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // How many workouts History has loaded. A reload (back on this tab, pull to refresh, a log)
  // fetches that many again, so older pages you opened don't vanish when you come back.
  const shownRef = useRef(PAGE);
  const historyRequest = useRef(0);
  const libraryRequest = useRef(0);
  // Each list loads on its own, so one failing request doesn't hide the other sections.
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [exercisesError, setExercisesError] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Bumped on pull to refresh, so the Body weight row reloads too.
  const [weightRefresh, setWeightRefresh] = useState(0);
  const [live, setLive] = useState<LiveDraft | null>(null);

  const loadSessions = useCallback(async () => {
    const request = ++historyRequest.current;
    try {
      const all: SessionSummary[] = [];
      let more = true;
      while (more && all.length < shownRef.current) {
        const last = all[all.length - 1];
        const page = await getSessions(last && { startedAt: last.startedAt, id: last.id }, PAGE);
        all.push(...page);
        more = page.length === PAGE;
      }
      if (request !== historyRequest.current) return;
      setSessions(all);
      setHasMore(more);
      setSessionsError(null);
      setMoreError(null);
    } catch (err) {
      if (request === historyRequest.current) setSessionsError(friendlyMessage(err));
    }
  }, []);

  const actions = useTemplateWorkoutActions(load);
  const visiblePrs = isFocused ? actions.prs : [];
  const day = localSessionDate(new Date());
  const pendingTemplateIds = pendingOneTapTemplateIds(snapshot.entries, day);
  const showLive = live && !outbox?.canReplaceDraft(live.clientId);

  const loadLibrary = useCallback(async () => {
    const request = ++libraryRequest.current;
    async function loadList<T>(
      pending: Promise<T>,
      show: (value: T) => void,
      showError: (message: string | null) => void,
    ) {
      try {
        const result = await pending;
        if (request !== libraryRequest.current) return;
        show(result);
        showError(null);
      } catch (err) {
        if (request === libraryRequest.current) showError(friendlyMessage(err));
      }
    }
    await Promise.all([
      loadList(getTemplates(), (result) => setTemplates(result.mine), setTemplatesError),
      loadList(getExercises(), setExercises, setExercisesError),
      loadList(getPersonalRecords(), setRecords, setRecordsError),
    ]);
  }, []);

  // Reload when returning from an editor and when a workout reaches the server while we're here.
  useEffect(() => {
    if (isFocused) {
      void loadLibrary();
      void loadSessions();
    }
  }, [isFocused, loadLibrary, loadSessions, snapshot.revision]);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let readCurrent = true;
      const unsubscribe = subscribeLiveDraft((owner, draft) => {
        if (owner !== userId) return;
        readCurrent = false;
        setLive(draft);
      });
      void loadLiveDraft(userId).then((draft) => {
        if (readCurrent) setLive(draft);
      });
      return () => {
        readCurrent = false;
        unsubscribe();
      };
    }, [userId]),
  );

  async function load() {
    await Promise.all([loadLibrary(), loadSessions()]);
  }

  async function handleRefresh() {
    setRefreshing(true);
    setWeightRefresh((n) => n + 1);
    await load();
    setRefreshing(false);
  }

  async function loadMore() {
    const last = sessions?.[sessions.length - 1];
    if (!last || loadingMore) return;
    const request = historyRequest.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await getSessions({ startedAt: last.startedAt, id: last.id }, PAGE);
      if (request !== historyRequest.current) return;
      setSessions((s) => [...(s ?? []), ...page.filter((p) => !s?.some((x) => x.id === p.id))]);
      setHasMore(page.length === PAGE);
      shownRef.current = Math.max(shownRef.current, (sessions?.length ?? 0) + page.length);
    } catch (err) {
      // Shown by the button, where they're looking — not at the top of a long list.
      if (request === historyRequest.current) setMoreError(friendlyMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  const lists = {
    templates: [templates, templatesError],
    history: [sessions, sessionsError],
    exercises: [exercises, exercisesError],
    progress: [records, recordsError],
  } as const;
  const [data, error] = lists[section];

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + spacing.sm },
          // Always room to scroll the last row above a floating Undo notice; fixed, so the
          // list doesn't jump when the notice goes.
          { paddingBottom: 40 + NOTICE_TOAST_SPACE },
        ]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={[typography.screenTitle, { color: textColor }]}>Train</Text>
        {showLive && <LiveBanner draft={live} onResume={actions.openLive} />}
        <SegmentedControl options={SECTIONS} value={section} onChange={setSection} />
        <OfflineBanner />
        <WorkoutSyncNotice showPrs={visiblePrs.length === 0} />

        {actions.actionError && (
          <Text style={[typography.body, { color: colors.status.error }]} accessibilityLiveRegion="polite">
            {actions.actionError}
          </Text>
        )}

        {/* Above the records, so it shows (and opens) even when they fail to load. */}
        {section === "progress" && <BodyWeightCard unit={unit} refreshKey={weightRefresh} />}

        {/* A refresh that failed while older data is on screen: say so instead of failing silently. */}
        {error && data !== null && (
          <Text style={[typography.body, { color: colors.status.error }]} accessibilityLiveRegion="polite">
            Couldn’t refresh — showing what was loaded before. Pull down to try again.
          </Text>
        )}
        {data === null ? (
          error ? (
            <LoadError
              what={
                section === "templates"
                  ? "your templates"
                  : section === "history"
                    ? "your workouts"
                    : section === "progress"
                      ? "your records"
                      : "the exercises"
              }
              message={error}
              onRetry={() => void load()}
            />
          ) : (
            <TrainSkeleton />
          )
        ) : section === "templates" ? (
          <TemplatesSection
            templates={templates!}
            logging={actions.logging}
            starting={actions.starting}
            pendingTemplateIds={pendingTemplateIds}
            onLog={(t) => void actions.logNow(t)}
            onStart={(t) => void actions.startTemplate(t)}
          />
        ) : section === "history" ? (
          <HistorySection
            sessions={sessions!}
            unit={unit}
            hasMore={hasMore}
            loadingMore={loadingMore}
            moreError={moreError}
            onMore={() => void loadMore()}
          />
        ) : section === "exercises" ? (
          <ExercisesSection exercises={exercises!} />
        ) : (
          <ProgressSection records={records!} unit={unit} />
        )}
      </ScrollView>
      <NoticeToasts>
        {actions.logged && (
          <LoggedNotice
            name={actions.logged.name}
            undoing={actions.undoing}
            onUndo={() => void actions.undoLog()}
            onEdit={actions.editLog}
          />
        )}
      </NoticeToasts>
      <NewPrSheet prs={visiblePrs} unit={unit} onClose={actions.closePrs} />
    </>
  );
}

function LiveBanner({ draft, onResume }: { draft: LiveDraft; onResume: () => void }) {
  const { colors, textColor, shadows } = useTheme();
  // Keeps "N min" moving while you stay on this tab.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = formatDuration(elapsedSeconds(draft, now));
  return (
    <Pressable
      onPress={onResume}
      accessibilityRole="button"
      accessibilityLabel={`Workout in progress: ${draft.form.name}, ${minutes}. Resume`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      <Card style={[styles.banner, shadows.card, { borderColor: brand.green }]}>
        <Icon name="stopwatch" size={22} color={brand.green} />
        <View style={{ flex: 1 }}>
          <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>Workout in progress</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            {draft.form.name} · {minutes}
          </Text>
        </View>
        <Text style={[typography.body, styles.bold, { color: colors.link }]}>Resume</Text>
      </Card>
    </Pressable>
  );
}

function TemplatesSection({
  templates,
  logging,
  starting,
  pendingTemplateIds,
  onLog,
  onStart,
}: {
  templates: Template[];
  logging: string | null;
  starting: string | null;
  pendingTemplateIds: ReadonlySet<string>;
  onLog: (t: Template) => void;
  onStart: (t: Template) => void;
}) {
  const router = useRouter();
  const { colors, textColor, shadows } = useTheme();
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

  const busy = logging !== null || starting !== null;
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
          <Card key={t.id} style={[styles.templateCard, shadows.card]}>
            <Pressable
              onPress={() => router.push({ pathname: "/train/template/[id]", params: { id: t.id } })}
              accessibilityRole="button"
              accessibilityLabel={`${t.name}, ${line}. Edit template`}
              style={({ pressed }) => [styles.templateHeader, pressed && styles.pressed]}
            >
              <View style={{ flex: 1, gap: spacing.xs }}>
                <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{t.name}</Text>
                <Text style={[typography.body, { color: colors.textSecondary }]}>{line}</Text>
              </View>
              <Icon name="chevronRight" size={17} color={colors.textTertiary} />
            </Pressable>
            <View style={styles.actions}>
              <PillButton
                label={pendingTemplateIds.has(t.id) && logging !== t.id ? "Waiting to sync" : "Log"}
                filled
                accessibilityLabel={`Log ${t.name} as done now`}
                onPress={() => onLog(t)}
                busy={logging === t.id}
                disabled={pendingTemplateIds.has(t.id) || (busy && logging !== t.id)}
              />
              <PillButton
                label="Start"
                accessibilityLabel={`Start ${t.name} and tick sets as you go`}
                onPress={() => onStart(t)}
                busy={starting === t.id}
                disabled={busy && starting !== t.id}
              />
            </View>
          </Card>
        );
      })}
      <PrimaryButton label="New template" onPress={newTemplate} />
      <TextButton label="Ready-made templates" onPress={openStarters} />
    </View>
  );
}

function HistorySection({
  sessions,
  unit,
  hasMore,
  loadingMore,
  moreError,
  onMore,
}: {
  sessions: SessionSummary[];
  unit: WeightUnit;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: string | null;
  onMore: () => void;
}) {
  const router = useRouter();
  const { colors, textColor } = useTheme();

  if (sessions.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={[typography.sectionTitle, { color: textColor }]}>No workouts yet</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Tap Log on a template when you’ve trained, or Start it to tick off sets as you go. Your workouts
          show up here.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.list}>
      {sessions.map((s) => {
        const when = `${formatSessionDay(s.startedAt)}, ${formatTimeOfDay(s.startedAt)}`;
        const line = sessionSummaryLine(s, unit);
        return (
          <PressableCard
            key={s.id}
            onPress={() => router.push({ pathname: "/train/session/[id]", params: { id: s.id } })}
            accessibilityLabel={`${s.name}, ${when}${line ? `, ${line}` : ""}. Open workout`}
          >
            <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{s.name}</Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>{when}</Text>
            {line !== "" && <Text style={[typography.body, { color: colors.textSecondary }]}>{line}</Text>}
          </PressableCard>
        );
      })}
      {hasMore && <TextButton label="Show older workouts" onPress={onMore} busy={loadingMore} />}
      {moreError && (
        <Text style={[typography.body, { color: colors.status.error }]} accessibilityLiveRegion="polite">
          {moreError}
        </Text>
      )}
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

/** Your best lift per exercise (highest estimated 1-rep max), grouped by muscle group. */
function ProgressSection({ records, unit }: { records: PersonalRecord[]; unit: WeightUnit }) {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const groups = useMemo(() => {
    const byCategory = new Map<string, PersonalRecord[]>();
    for (const r of records) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
    return sortCategories([...byCategory.keys()]).map((category) => ({
      category,
      records: byCategory.get(category)!,
    }));
  }, [records]);

  if (records.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={[typography.sectionTitle, { color: textColor }]}>No records yet</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Log a workout with weights and your best lift for each exercise shows up here.
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.list}>
      {groups.map((g) => (
        <SettingsGroup key={g.category} title={g.category} inset={false}>
          {g.records.map((r) => (
            <SettingsRow
              key={r.exerciseId}
              title={r.exerciseName}
              subtitle={`${formatWeight(r.weightKg, unit)} × ${r.reps} · ${formatSessionDay(`${r.achievedOn}T12:00:00`)}`}
              value={`${toDisplayWeight(r.estimatedOneRepMax, unit)} ${unit}`}
              accessibilityHint="Estimated 1-rep max. Opens your progress on this exercise."
              onPress={() => router.push({ pathname: "/train/exercise/[id]", params: { id: r.exerciseId } })}
            />
          ))}
        </SettingsGroup>
      ))}
      <Text style={[typography.body, { color: colors.textSecondary }]}>
        The number on the right is your estimated 1-rep max.
      </Text>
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
  pressed: { opacity: 0.5 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  templateCard: { gap: spacing.md },
  templateHeader: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  actions: { flexDirection: "row", gap: spacing.sm },
});

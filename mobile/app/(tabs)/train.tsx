// Train tab (the gym tracker): your workout templates — log one with a tap or Start it live — your
// history, and the exercise library.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PrimaryButton, TextButton } from "../../components/profile/form";
import { NewPrSheet } from "../../components/train/NewPrSheet";
import { Chip, ChipRow, PillButton, PressableCard, SearchField } from "../../components/train/ui";
import { Card } from "../../components/ui/Card";
import { Icon } from "../../components/ui/Icon";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SettingsGroup, SettingsRow } from "../../components/ui/SettingsGroup";
import { Skeleton } from "../../components/ui/Skeleton";
import { friendlyMessage } from "../../lib/api/client";
import { getExercises, type Exercise } from "../../lib/api/exercises";
import { getTemplates, mayHaveSaved, type Template } from "../../lib/api/templates";
import {
  deleteSession,
  getSessions,
  getTemplatePrefill,
  logTemplate,
  type NewPr,
  type SessionSummary,
} from "../../lib/api/training-sessions";
import { useAuth } from "../../lib/auth/auth-context";
import { usePreferences } from "../../lib/preferences";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { filterExercises, groupByCategory, sortCategories } from "../../lib/train/exercise-search";
import { elapsedSeconds, newClientId, type LiveDraft } from "../../lib/train/live-draft";
import { loadLiveDraft } from "../../lib/train/live-storage";
import { formFromDraft } from "../../lib/train/session-form";
import {
  formatDuration,
  formatSessionDay,
  formatTimeOfDay,
  sessionSummaryLine,
} from "../../lib/train/session-format";
import { templateSummary } from "../../lib/train/template-form";
import { useStartLive } from "../../lib/train/use-start-live";
import { formatWeekdays } from "../../lib/train/weekdays";
import type { WeightUnit } from "../../lib/units";

type Section = "templates" | "history" | "exercises";

const SECTIONS: { value: Section; label: string }[] = [
  { value: "templates", label: "Templates" },
  { value: "history", label: "History" },
  { value: "exercises", label: "Exercises" },
];

const PAGE = 30;
/** How long "Logged · Undo · Edit" stays up. */
const LOGGED_NOTICE_MS = 10_000;

export default function TrainScreen() {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { weight: unit } = usePreferences();
  const [section, setSection] = useState<Section>("templates");
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // How many workouts History has loaded. A reload (back on this tab, pull to refresh, a log)
  // fetches that many again, so older pages you opened don't vanish when you come back.
  const shownRef = useRef(PAGE);
  // Each list loads on its own, so one failing request doesn't hide the other sections.
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [exercisesError, setExercisesError] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [live, setLive] = useState<LiveDraft | null>(null);
  // One-tap logging: which template is saving, the result notice, its PRs and any error.
  const [logging, setLogging] = useState<string | null>(null);
  const [logged, setLogged] = useState<{ id: string; name: string } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [prs, setPrs] = useState<NewPr[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const loggingRef = useRef(false);
  // A log whose outcome is unknown (timeout, dropped connection) keeps its clientId per template,
  // so tapping Log again returns that workout instead of saving a second one.
  const pendingLogIds = useRef(new Map<string, string>());
  const { start, starting, openLive } = useStartLive();

  const loadSessions = useCallback(async () => {
    try {
      const all: SessionSummary[] = [];
      let more = true;
      while (more && all.length < shownRef.current) {
        const last = all[all.length - 1];
        const page = await getSessions(last && { startedAt: last.startedAt, id: last.id }, PAGE);
        all.push(...page);
        more = page.length === PAGE;
      }
      setSessions(all);
      setHasMore(more);
      setSessionsError(null);
      setMoreError(null);
    } catch (err) {
      setSessionsError(friendlyMessage(err));
    }
  }, []);

  const load = useCallback(async () => {
    const [t, e] = await Promise.allSettled([getTemplates(), getExercises(), loadSessions()]);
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
  }, [loadSessions]);

  // Reload whenever the tab comes back into view: a template saved in the editor, a workout just
  // finished or edited, a workout still in progress.
  useFocusEffect(
    useCallback(() => {
      void load();
      if (userId) void loadLiveDraft(userId).then(setLive);
    }, [load, userId]),
  );

  // The "Logged" notice goes away by itself — counting from when it's visible, not while the
  // "New PR!" sheet covers it, so Undo is still there after the sheet is closed.
  useEffect(() => {
    if (!logged || prs.length > 0) return;
    const timer = setTimeout(() => setLogged(null), LOGGED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [logged, prs.length]);

  async function handleRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function loadMore() {
    const last = sessions?.[sessions.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await getSessions({ startedAt: last.startedAt, id: last.id }, PAGE);
      setSessions((s) => [...(s ?? []), ...page.filter((p) => !s?.some((x) => x.id === p.id))]);
      setHasMore(page.length === PAGE);
      shownRef.current = Math.max(shownRef.current, (sessions?.length ?? 0) + page.length);
    } catch (err) {
      // Shown by the button, where they're looking — not at the top of a long list.
      setMoreError(friendlyMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  async function logNow(t: Template) {
    // A timed template with no usual length: ask how long it was.
    if (t.kind === "timed" && !t.defaultDurationMinutes) {
      router.push({ pathname: "/train/session/[id]", params: { id: "new", templateId: t.id } });
      return;
    }
    if (loggingRef.current) return;
    loggingRef.current = true;
    setLogging(t.id);
    setActionError(null);
    setLogged(null);
    const clientId = pendingLogIds.current.get(t.id) ?? newClientId();
    pendingLogIds.current.set(t.id, clientId);
    try {
      const saved = await logTemplate(t.id, { clientId });
      pendingLogIds.current.delete(t.id);
      setLogged({ id: saved.id, name: t.name });
      setPrs(saved.newPrs);
      void loadSessions();
    } catch (err) {
      if (!mayHaveSaved(err)) pendingLogIds.current.delete(t.id);
      setActionError(friendlyMessage(err));
    } finally {
      loggingRef.current = false;
      setLogging(null);
    }
  }

  async function undoLog() {
    if (!logged || undoing) return;
    setUndoing(true);
    setActionError(null);
    try {
      await deleteSession(logged.id);
      setLogged(null);
      void loadSessions();
    } catch (err) {
      setActionError(friendlyMessage(err));
    } finally {
      setUndoing(false);
    }
  }

  async function startTemplate(t: Template) {
    setActionError(null);
    const message = await start(t.id, async (u) => formFromDraft(await getTemplatePrefill(t.id), u, false));
    if (message) setActionError(message);
  }

  const data = section === "templates" ? templates : section === "history" ? sessions : exercises;
  const error =
    section === "templates" ? templatesError : section === "history" ? sessionsError : exercisesError;

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[styles.container, { paddingTop: insets.top + spacing.sm }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={[typography.screenTitle, { color: textColor }]}>Train</Text>
        {live && <LiveBanner draft={live} onResume={openLive} />}
        <SegmentedControl options={SECTIONS} value={section} onChange={setSection} />
        <OfflineBanner />

        {logged && (
          <LoggedNotice
            name={logged.name}
            undoing={undoing}
            onUndo={() => void undoLog()}
            onEdit={() => {
              setLogged(null);
              router.push({ pathname: "/train/session/[id]", params: { id: logged.id } });
            }}
          />
        )}
        {actionError && (
          <Text style={[typography.body, { color: colors.status.error }]} accessibilityLiveRegion="polite">
            {actionError}
          </Text>
        )}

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
            logging={logging}
            starting={starting}
            onLog={(t) => void logNow(t)}
            onStart={(t) => void startTemplate(t)}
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
        ) : (
          <ExercisesSection exercises={exercises!} />
        )}
      </ScrollView>
      <NewPrSheet prs={prs} unit={unit} onClose={() => setPrs([])} />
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

function LoggedNotice({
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
    <Card style={styles.banner} accessibilityLiveRegion="polite">
      <Icon name="checkmark" size={20} color={brand.green} />
      <Text style={[typography.body, styles.bold, { flex: 1, color: textColor }]} accessibilityRole="text">
        Logged {name}
      </Text>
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

function TemplatesSection({
  templates,
  logging,
  starting,
  onLog,
  onStart,
}: {
  templates: Template[];
  logging: string | null;
  starting: string | null;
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
                label="Log"
                filled
                accessibilityLabel={`Log ${t.name} as done now`}
                onPress={() => onLog(t)}
                busy={logging === t.id}
                disabled={busy && logging !== t.id}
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

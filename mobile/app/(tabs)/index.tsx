// Today is the gym home: scheduled workouts, this week's count, and the latest session.
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackupReminder } from "../../components/auth/BackupReminder";
import { GuestMergeCard } from "../../components/auth/GuestMergeCard";
import { HealthWorkoutCard } from "../../components/train/HealthWorkoutCard";
import { HealthWorkoutTemplatePicker } from "../../components/train/HealthWorkoutTemplatePicker";
import { NewPrSheet } from "../../components/train/NewPrSheet";
import {
  DismissedNotice,
  LoggedNotice,
  NOTICE_TOAST_SPACE,
  NoticeToasts,
  WorkoutSyncNotice,
} from "../../components/train/WorkoutNotices";
import { PillButton, PressableCard } from "../../components/train/ui";
import { Card } from "../../components/ui/Card";
import { Icon } from "../../components/ui/Icon";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { Skeleton } from "../../components/ui/Skeleton";
import { ApiError, friendlyMessage } from "../../lib/api/client";
import { getToday, type HealthWorkoutSuggestion, type TodayOverview } from "../../lib/api/today";
import { dismissHealthWorkout } from "../../lib/api/workouts";
import { useAuth } from "../../lib/auth/auth-context";
import { subscribeToHealthImports } from "../../lib/health/sync";
import { useAnnouncedState, useScreenActiveRef } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { formatSessionDay, localSessionDate, sessionSummaryLine } from "../../lib/train/session-format";
import { useTemplateWorkoutActions } from "../../lib/train/use-template-workout-actions";
import { healthWorkoutIdForSave, pendingOneTapTemplateIds } from "../../lib/train/workout-outbox";
import { shouldRetryDismiss } from "../../lib/train/health-dismiss";
import {
  readPendingDismissals,
  removePendingDismissals,
  savePendingDismissal,
} from "../../lib/train/health-dismiss-store";
import { HEALTH_WORKOUT_UNAVAILABLE } from "../../lib/train/workout-save-errors";
import { useWorkoutOutbox } from "../../lib/train/workout-sync";
import { workoutLabel } from "../../lib/health/workout-labels";

/** How long "Dismissed … · Undo" stays before the dismiss is sent. */
const DISMISS_UNDO_MS = 5_000;
type PendingDismiss = { workoutId: string; label: string; userId: string };

export default function TodayScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const screenActive = useScreenActiveRef();
  const insets = useSafeAreaInsets();
  const { colors, shadows, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const { isGuest } = useAuth();
  const { outbox, snapshot, userId } = useWorkoutOutbox();
  const [overview, setOverview] = useState<TodayOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [picker, setPicker] = useState<{ workout: HealthWorkoutSuggestion; visible: boolean } | null>(null);
  const [hiddenHealthIds, setHiddenHealthIds] = useState<ReadonlySet<string>>(() => new Set());
  const [dismissError, setDismissError] = useAnnouncedState(screenActive);
  const [expandedHealthId, setExpandedHealthId] = useState<string | null>(null);
  const [pendingDismiss, setPendingDismiss] = useState<PendingDismiss | null>(null);
  const pendingDismissRef = useRef<PendingDismiss | null>(null);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const healthActions = useRef(new Set<string>());
  const request = useRef(0);

  const load = useCallback(async () => {
    const version = ++request.current;
    try {
      const data = await getToday();
      if (version !== request.current) return;
      setOverview(data);
      setError(null);
      outbox?.reconcileHealthWorkouts(new Set(data.fromHealth?.map((workout) => workout.workoutId)));
    } catch (err) {
      if (version === request.current) setError(friendlyMessage(err));
    }
  }, [outbox]);
  const actions = useTemplateWorkoutActions(load);

  useEffect(() => {
    if (!isFocused) return;
    void load();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => app.remove();
  }, [isFocused, load, snapshot.revision]);

  useEffect(() => {
    if (!isFocused || isGuest || !userId) return;
    return subscribeToHealthImports((importUserId) => {
      if (importUserId === userId) void load();
    });
  }, [isFocused, isGuest, userId, load]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function openSession(id: string) {
    router.push({ pathname: "/train/session/[id]", params: { id } });
  }

  function closePicker() {
    if (!picker) return;
    // Wait for the iOS sheet to finish closing before showing any PRs from the save.
    setPicker(Platform.OS === "ios" ? { ...picker, visible: false } : null);
  }

  async function logHealth(
    workout: HealthWorkoutSuggestion,
    label: string,
    template?: { id: string; name: string },
  ) {
    const { workoutId } = workout;
    if (healthActions.current.has(workoutId)) return;
    flushDismiss();
    healthActions.current.add(workoutId);
    setDismissError(null);
    try {
      await actions.logHealthWorkout(workout, label, template);
    } finally {
      healthActions.current.delete(workoutId);
    }
  }

  // Dismiss hides the card at once but is only sent after the Undo window (or sooner, when the
  // screen loses focus or another card is dismissed or logged).
  function dismissHealth(workout: HealthWorkoutSuggestion, label: string) {
    const { workoutId } = workout;
    if (!userId || isGuest || healthActions.current.has(workoutId)) return;
    if (pendingDismissRef.current?.workoutId === workoutId) return;
    flushDismiss();
    setHiddenHealthIds((ids) => new Set([...ids, workoutId]));
    setDismissError(null);
    const pending = { workoutId, label, userId };
    pendingDismissRef.current = pending;
    setPendingDismiss(pending);
    dismissTimer.current = setTimeout(flushDismiss, DISMISS_UNDO_MS);
  }

  function undoDismiss() {
    const pending = pendingDismissRef.current;
    if (!pending) return;
    clearDismiss();
    setHiddenHealthIds((ids) => new Set([...ids].filter((id) => id !== pending.workoutId)));
  }

  function clearDismiss() {
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    dismissTimer.current = null;
    pendingDismissRef.current = null;
    setPendingDismiss(null);
  }

  function flushDismiss() {
    const pending = pendingDismissRef.current;
    if (!pending) return;
    clearDismiss();
    void sendDismiss(pending);
  }

  async function sendDismiss({ workoutId, userId: owner }: PendingDismiss) {
    healthActions.current.add(workoutId);
    try {
      await dismissHealthWorkout(workoutId, owner);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404 && err.code === "health_workout_not_found") {
        setDismissError(HEALTH_WORKOUT_UNAVAILABLE);
      } else if (shouldRetryDismiss(err)) {
        // Offline, signed out or another account now: keep it for that account and send it the
        // next time Today opens for them. The card stays hidden meanwhile.
        await savePendingDismissal(owner, workoutId);
      } else {
        setHiddenHealthIds((ids) => new Set([...ids].filter((id) => id !== workoutId)));
        setDismissError(friendlyMessage(err));
      }
    } finally {
      healthActions.current.delete(workoutId);
      void load();
    }
  }

  // Send dismisses saved earlier for this account (see sendDismiss) when Today opens.
  useEffect(() => {
    if (!isFocused || isGuest || !userId) return;
    let cancelled = false;
    void (async () => {
      const ids = await readPendingDismissals(userId);
      if (cancelled || ids.length === 0) return;
      setHiddenHealthIds((hidden) => new Set([...hidden, ...ids]));
      const done: string[] = [];
      for (const workoutId of ids) {
        try {
          await dismissHealthWorkout(workoutId, userId);
          done.push(workoutId);
        } catch (err) {
          if (!shouldRetryDismiss(err) || (err instanceof ApiError && err.status === 404)) {
            done.push(workoutId);
          } else break;
        }
      }
      await removePendingDismissals(userId, done);
      if (!cancelled) void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [isFocused, isGuest, userId, load]);

  // Send a waiting dismiss when leaving the screen (or it unmounts, e.g. on sign-out).
  const flushDismissRef = useRef(flushDismiss);
  flushDismissRef.current = flushDismiss;
  useEffect(() => {
    if (!isFocused) return;
    return () => flushDismissRef.current();
  }, [isFocused]);

  const day = localSessionDate(new Date());
  const currentPlan = overview?.date.slice(0, 10) === day;
  const done = new Map(overview?.doneToday.map((session) => [session.templateId, session.id]));
  const pending = pendingOneTapTemplateIds(snapshot.entries, day);
  const last = overview?.lastSession;
  const visiblePrs = isFocused && !picker ? actions.prs : [];
  const queuedHealthIds = new Set(snapshot.entries.map(({ save }) => healthWorkoutIdForSave(save)));
  const healthWorkouts =
    isGuest || !userId
      ? []
      : (overview?.fromHealth ?? []).filter(
          ({ workoutId }) =>
            actions.logging !== workoutId &&
            !hiddenHealthIds.has(workoutId) &&
            !queuedHealthIds.has(workoutId) &&
            !snapshot.resolvedHealthWorkoutIds.has(workoutId),
        );

  // One Health card is shown in full: the one tapped open, else the first.
  const expandedHealth = healthWorkouts.some(({ workoutId }) => workoutId === expandedHealthId)
    ? expandedHealthId
    : healthWorkouts[0]?.workoutId;

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + spacing.sm },
          // Always room to scroll the last card above a floating Undo notice; fixed, so the
          // page doesn't jump when the notice goes.
          { paddingBottom: spacing.s26 + NOTICE_TOAST_SPACE },
        ]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      >
        <View style={styles.heading}>
          <Text style={[typography.screenTitle, { color: textColor }]} accessibilityRole="header">
            Today
          </Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            {new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
          </Text>
        </View>

        <OfflineBanner />
        <WorkoutSyncNotice showPrs={!picker && visiblePrs.length === 0} />
        <BackupReminder refreshKey={snapshot.revision} />
        <GuestMergeCard onDone={() => void load()} />
        {actions.actionError && (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.status.error }]}>
            {actions.actionError}
          </Text>
        )}
        {dismissError && (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.status.error }]}>
            {dismissError}
          </Text>
        )}
        {error && overview && (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.status.error }]}>
            Couldn’t refresh Today. Pull down to try again.
          </Text>
        )}

        {!overview ? (
          error ? (
            <LoadError what="Today" message={error} onRetry={() => void load()} />
          ) : (
            <>
              <Skeleton height={138} radius={20} />
              <Skeleton height={76} radius={20} />
              <Skeleton height={76} radius={20} />
            </>
          )
        ) : (
          <>
            {healthWorkouts.length > 0 && (
              <View style={styles.section}>
                <Text style={[typography.sectionTitle, { color: textColor }]} accessibilityRole="header">
                  From Apple Health
                </Text>
                {healthWorkouts.map((workout) => (
                  <HealthWorkoutCard
                    key={workout.workoutId}
                    workout={workout}
                    disabled={actions.logging !== null || actions.starting !== null}
                    onLog={(label, template) => void logHealth(workout, label, template)}
                    onPick={() => {
                      // The picker would cover the Undo, so send a waiting dismiss now.
                      flushDismiss();
                      setPicker({ workout, visible: true });
                    }}
                    onDismiss={(label) => dismissHealth(workout, label)}
                    compact={workout.workoutId !== expandedHealth}
                    onExpand={() => setExpandedHealthId(workout.workoutId)}
                  />
                ))}
              </View>
            )}
            <View style={styles.section}>
              <Text style={[typography.sectionTitle, { color: textColor }]} accessibilityRole="header">
                Planned workouts
              </Text>
              {currentPlan && overview.suggested.length ? (
                overview.suggested.map((template) => {
                  const savedId = done.get(template.id);
                  const description =
                    template.kind === "strength"
                      ? "Strength"
                      : [
                          template.activity ?? "Timed",
                          template.defaultDurationMinutes && `${template.defaultDurationMinutes} min`,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                  return (
                    <Card key={template.id} style={[styles.plan, shadows.card]}>
                      <View style={styles.row}>
                        <View style={[styles.icon, { backgroundColor: colors.cardInset }]}>
                          <Icon
                            name={template.kind === "strength" ? "dumbbell" : "stopwatch"}
                            color={brand.green}
                            size={22}
                          />
                        </View>
                        <View style={styles.flex}>
                          <Text style={[typography.listStat, { color: textColor }]}>{template.name}</Text>
                          <Text style={[typography.body, { color: colors.textSecondary }]}>
                            {description}
                          </Text>
                        </View>
                      </View>
                      {savedId ? (
                        <Pressable
                          onPress={() => openSession(savedId)}
                          accessibilityRole="button"
                          style={styles.status}
                        >
                          <Icon name="checkmark" size={19} color={brand.green} />
                          <Text style={[typography.body, { color: colors.link }]}>
                            Logged today · View workout
                          </Text>
                        </Pressable>
                      ) : pending.has(template.id) && actions.logging !== template.id ? (
                        <Text style={[typography.body, { color: colors.textSecondary }]}>
                          Waiting to sync
                        </Text>
                      ) : (
                        <View style={styles.actions}>
                          <PillButton
                            label="Log"
                            filled
                            accessibilityLabel={`Log ${template.name}`}
                            onPress={() => void actions.logNow(template)}
                            busy={actions.logging === template.id}
                            disabled={actions.logging !== null || actions.starting !== null}
                          />
                          <PillButton
                            label="Start"
                            accessibilityLabel={`Start ${template.name}`}
                            onPress={() => void actions.startTemplate(template)}
                            busy={actions.starting === template.id}
                            disabled={actions.logging !== null || actions.starting !== null}
                          />
                        </View>
                      )}
                    </Card>
                  );
                })
              ) : (
                <Card style={styles.plan}>
                  <Text style={[typography.bodyLarge, { color: textColor }]}>
                    {currentPlan ? "No workouts planned today" : "Today’s plan hasn’t synced yet"}
                  </Text>
                  <PillButton
                    label="Browse templates"
                    accessibilityLabel="Browse workout templates in Train"
                    onPress={() => router.navigate("/(tabs)/train")}
                  />
                </Card>
              )}
            </View>

            <Card style={[styles.row, shadows.card]}>
              <View style={[styles.icon, { backgroundColor: colors.cardInset }]}>
                <Icon name="calendar" color={brand.green} size={22} />
              </View>
              <Text style={[typography.bodyLarge, styles.flex, { color: textColor }]}>
                {currentPlan ? "Workouts this week" : "Weekly workouts at last sync"}
              </Text>
              <Text style={[typography.cardStat, { color: textColor }]}>{overview.sessionsThisWeek}</Text>
            </Card>

            <View style={styles.section}>
              <Text style={[typography.sectionTitle, { color: textColor }]} accessibilityRole="header">
                Last session
              </Text>
              {last ? (
                <PressableCard accessibilityLabel={`View ${last.name}`} onPress={() => openSession(last.id)}>
                  <Text style={[typography.listStat, { color: textColor }]}>{last.name}</Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    {[formatSessionDay(last.startedAt), sessionSummaryLine(last, unit)]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </PressableCard>
              ) : (
                <Card>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    No workouts logged yet.
                  </Text>
                </Card>
              )}
            </View>
          </>
        )}
      </ScrollView>
      <NoticeToasts>
        {pendingDismiss && <DismissedNotice label={pendingDismiss.label} onUndo={undoDismiss} />}
        {actions.logged && (
          <LoggedNotice
            name={actions.logged.name}
            undoing={actions.undoing}
            onUndo={() => void actions.undoLog()}
            onEdit={actions.editLog}
          />
        )}
      </NoticeToasts>
      {!isGuest && picker && (
        <HealthWorkoutTemplatePicker
          kind={picker.workout.kind}
          visible={isFocused && picker.visible}
          onClose={closePicker}
          onDismiss={() => setPicker(null)}
          onPick={(template) => {
            if (!picker.visible) return;
            closePicker();
            void logHealth(picker.workout, workoutLabel(picker.workout.workoutType), template);
          }}
        />
      )}
      <NewPrSheet prs={visiblePrs} unit={unit} onClose={actions.closePrs} />
    </>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.s26, gap: spacing.lg },
  heading: { gap: spacing.xs },
  section: { gap: spacing.sm },
  plan: { gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  actions: { flexDirection: "row", gap: spacing.sm },
  status: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 44 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1 },
});

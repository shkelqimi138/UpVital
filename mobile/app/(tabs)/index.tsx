// Today is the gym home: scheduled workouts, this week's count, and the latest session.
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackupReminder } from "../../components/auth/BackupReminder";
import { GuestMergeCard } from "../../components/auth/GuestMergeCard";
import { NewPrSheet } from "../../components/train/NewPrSheet";
import { LoggedNotice, WorkoutSyncNotice } from "../../components/train/WorkoutNotices";
import { PillButton, PressableCard } from "../../components/train/ui";
import { Card } from "../../components/ui/Card";
import { Icon } from "../../components/ui/Icon";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { Skeleton } from "../../components/ui/Skeleton";
import { friendlyMessage } from "../../lib/api/client";
import { getToday, type TodayOverview } from "../../lib/api/today";
import { usePreferences } from "../../lib/preferences";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { formatSessionDay, localSessionDate, sessionSummaryLine } from "../../lib/train/session-format";
import { useTemplateWorkoutActions } from "../../lib/train/use-template-workout-actions";
import { pendingOneTapTemplateIds } from "../../lib/train/workout-outbox";
import { useWorkoutOutbox } from "../../lib/train/workout-sync";

export default function TodayScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { colors, shadows, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const { snapshot } = useWorkoutOutbox();
  const [overview, setOverview] = useState<TodayOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const version = ++request.current;
    try {
      const data = await getToday();
      if (version !== request.current) return;
      setOverview(data);
      setError(null);
    } catch (err) {
      if (version === request.current) setError(friendlyMessage(err));
    }
  }, []);
  const actions = useTemplateWorkoutActions(load);

  useEffect(() => {
    if (!isFocused) return;
    void load();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => app.remove();
  }, [isFocused, load, snapshot.revision]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function openSession(id: string) {
    router.push({ pathname: "/train/session/[id]", params: { id } });
  }

  const day = localSessionDate(new Date());
  const currentPlan = overview?.date.slice(0, 10) === day;
  const done = new Map(overview?.doneToday.map((session) => [session.templateId, session.id]));
  const pending = pendingOneTapTemplateIds(snapshot.entries, day);
  const last = overview?.lastSession;
  const visiblePrs = isFocused ? actions.prs : [];

  return (
    <>
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[styles.container, { paddingTop: insets.top + spacing.sm }]}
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
        <WorkoutSyncNotice showPrs={visiblePrs.length === 0} />
        <BackupReminder refreshKey={snapshot.revision} />
        <GuestMergeCard onDone={() => void load()} />
        {actions.logged && (
          <LoggedNotice
            name={actions.logged.name}
            undoing={actions.undoing}
            onUndo={() => void actions.undoLog()}
            onEdit={actions.editLog}
          />
        )}
        {actions.actionError && (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.status.error }]}>
            {actions.actionError}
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

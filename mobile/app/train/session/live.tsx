// Train → live workout (Start). The clock runs from Start; tick each set as you finish it and a
// 90 s rest timer starts, with a lock-screen alert when it's over. Everything is kept on the phone
// as you go (lib/train/live-storage.ts), so leaving this screen or closing the app doesn't lose
// the workout — Train shows "Resume". Finish saves it; Discard throws it away.
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
  TextButton,
} from "../../../components/profile/form";
import { ExercisePicker } from "../../../components/train/ExercisePicker";
import { SessionExerciseCard } from "../../../components/train/SessionExerciseCard";
import { Card } from "../../../components/ui/Card";
import { friendlyMessage } from "../../../lib/api/client";
import type { Exercise } from "../../../lib/api/exercises";
import { useAuth } from "../../../lib/auth/auth-context";
import { announce, useAnnouncedState, useScreenActiveRef } from "../../../lib/hooks/announce";
import { useConfirmDiscard } from "../../../lib/hooks/use-confirm-discard";
import { usePreferences } from "../../../lib/preferences";
import { brand, spacing, typography, useTheme } from "../../../lib/theme";
import { elapsedSeconds, REST_SECONDS, restSecondsLeft, type LiveDraft } from "../../../lib/train/live-draft";
import { clearLiveDraft, loadLiveDraft, saveLiveDraft } from "../../../lib/train/live-storage";
import { setPendingPrs } from "../../../lib/train/pending-prs";
import { cancelRestAlert, ensureRestAlertPermission, scheduleRestAlert } from "../../../lib/train/rest-timer";
import {
  completedSetCount,
  convertSessionFormUnit,
  exerciseRowFor,
  nextUpAfter,
  SESSION_LIMITS,
  sessionInputFromForm,
  type SessionExerciseRow,
  type SessionForm,
  type SetRow,
} from "../../../lib/train/session-form";
import { formatClock, formatTimeOfDay } from "../../../lib/train/session-format";
import { getWorkoutOutbox } from "../../../lib/train/workout-sync";

export default function LiveWorkoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, textColor } = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { weight: unit } = usePreferences();
  const screenActive = useScreenActiveRef();
  const [draft, setDraft] = useState<LiveDraft | null>(null);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useAnnouncedState(screenActive);
  // Set once the workout is saved or discarded, so nothing writes it back to the phone after.
  const doneRef = useRef(false);
  const draftRef = useRef<LiveDraft | null>(null);
  draftRef.current = draft;
  // The rest that's current; a notification scheduled for an older one is cancelled when it lands.
  const restTokenRef = useRef<number | null>(null);
  // What the rest alert says is next, kept for "+30 s".
  const nextUpRef = useRef<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadLiveDraft(userId).then((d) => {
      if (cancelled) return;
      if (!d) {
        setMissing(true);
        return;
      }
      setDraft(d);
      // First strength Start: ask for notifications now, so the rest alert can reach the lock
      // screen. A timed workout has no rest timer, so it doesn't ask.
      if (d.form.kind === "strength") void ensureRestAlertPermission();
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Weights follow the Units preference (also when it changed since the workout was started).
  useEffect(() => {
    setDraft((d) =>
      d && d.unit !== unit ? { ...d, unit, form: convertSessionFormUnit(d.form, d.unit, unit) } : d,
    );
  }, [unit, draft?.unit]);

  // Keep every change on the phone.
  useEffect(() => {
    if (draft && userId && !doneRef.current) void saveLiveDraft(userId, draft, true);
  }, [draft, userId]);

  // The clocks. Both are worked out from stored timestamps, so time in the background counts.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);

  const setForm = useCallback(
    (update: (f: SessionForm) => SessionForm) => setDraft((d) => (d ? { ...d, form: update(d.form) } : d)),
    [],
  );

  // Leaving keeps the workout (Train offers Resume), so Back never asks. Our own back button still
  // gets the screen out when it was opened by a link with nothing behind it.
  const { leave, screenOptions } = useConfirmDiscard(false, "/(tabs)/train");

  async function beginRest(seconds: number, nextUp: string | null) {
    const current = draftRef.current;
    if (!current) return;
    const endsAt = Date.now() + seconds * 1000;
    restTokenRef.current = endsAt;
    nextUpRef.current = nextUp;
    const old = current.restNotificationId;
    setDraft((d) => (d ? { ...d, restEndsAt: endsAt, restNotificationId: null } : d));
    setNow(Date.now());
    void cancelRestAlert(old);
    const id = await scheduleRestAlert(seconds, nextUp);
    if (restTokenRef.current !== endsAt) {
      void cancelRestAlert(id); // a newer rest (or Skip) came first
      return;
    }
    setDraft((d) => (d ? { ...d, restNotificationId: id } : d));
  }

  function endRest() {
    restTokenRef.current = null;
    const old = draftRef.current?.restNotificationId ?? null;
    setDraft((d) => (d ? { ...d, restEndsAt: null, restNotificationId: null } : d));
    void cancelRestAlert(old);
  }

  function onSetTicked(set: SetRow) {
    const current = draftRef.current;
    if (!current) return;
    // Ticking right after typing the weight would leave the number pad over the rest bar.
    Keyboard.dismiss();
    void beginRest(REST_SECONDS, nextUpAfter(current.form, set.key));
  }

  function updateRow(key: string, change: (row: SessionExerciseRow) => SessionExerciseRow) {
    setForm((f) => ({ ...f, exercises: f.exercises.map((r) => (r.key === key ? change(r) : r)) }));
  }

  function removeRow(row: SessionExerciseRow) {
    const remove = () => setForm((f) => ({ ...f, exercises: f.exercises.filter((r) => r.key !== row.key) }));
    if (!row.sets.some((s) => s.completed)) {
      remove();
      return;
    }
    Alert.alert(`Remove ${row.name}?`, "The sets you ticked for it won’t be saved.", [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: remove },
    ]);
  }

  function addExercise(exercise: Exercise) {
    setForm((f) => ({ ...f, exercises: [...f.exercises, exerciseRowFor(exercise)] }));
  }

  async function save() {
    const current = draftRef.current;
    if (!current || !userId || savingRef.current) return;
    const result = sessionInputFromForm(current.form, unit, { durationSeconds: elapsedSeconds(current) });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await getWorkoutOutbox(userId).submit({
        kind: "session",
        name: result.value.name,
        templateId: result.value.templateId ?? null,
        startedAt: current.startedAt,
        clientId: current.clientId,
        input: { ...result.value, source: "live" },
      });
      doneRef.current = true;
      restTokenRef.current = null;
      await clearLiveDraft(userId, current.clientId);
      // Went back while it saved: it's saved — don't pull them away from the screen they're on.
      if (!screenActive.current) return;
      if (!saved) {
        announce("Workout saved on this phone and waiting to sync.");
        leave();
        return;
      }
      setPendingPrs(saved.id, saved.newPrs);
      router.replace({ pathname: "/train/session/[id]", params: { id: saved.id } });
    } catch (err) {
      setError(friendlyMessage(err));
      savingRef.current = false;
      setSaving(false);
    }
  }

  function confirmFinish() {
    Keyboard.dismiss();
    setError(null);
    const current = draftRef.current;
    if (!current) return;
    const result = sessionInputFromForm(current.form, unit, { durationSeconds: elapsedSeconds(current) });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    Alert.alert("Finish workout?", "It’s saved to your history.", [
      { text: "Keep going", style: "cancel" },
      { text: "Finish", onPress: () => void save() },
    ]);
  }

  function confirmDiscard() {
    if (savingRef.current) return;
    Keyboard.dismiss();
    Alert.alert("Discard this workout?", "Nothing from it will be saved.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: async () => {
          const current = draftRef.current;
          doneRef.current = true;
          restTokenRef.current = null;
          if (userId && current) await clearLiveDraft(userId, current.clientId);
          leave();
        },
      },
    ]);
  }

  if (!draft) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title: "Workout", ...screenOptions }} />
        {missing && (
          <>
            <Hint>There’s no workout in progress. Start one from a template on the Train tab.</Hint>
            <TextButton label="Go to Train" onPress={() => router.replace("/(tabs)/train")} />
          </>
        )}
      </ProfilePage>
    );
  }

  const { form } = draft;
  const elapsed = elapsedSeconds(draft, now);
  const restLeft = restSecondsLeft(draft, now);
  const resting = draft.restEndsAt !== null && restLeft > 0;
  const ticked = completedSetCount(form);

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: form.name, ...screenOptions }} />
      <ProfilePage>
        <Card style={styles.clockCard}>
          <Text
            style={[typography.bigStat, styles.clock, { color: textColor }]}
            accessibilityLabel={`Workout time ${formatClock(elapsed)}`}
          >
            {formatClock(elapsed)}
          </Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            Started {formatTimeOfDay(draft.startedAt)}
            {form.kind === "strength" ? ` · ${ticked} set${ticked === 1 ? "" : "s"} done` : ""}
          </Text>
        </Card>

        {form.kind === "timed" ? (
          <Hint>The clock is running. Tap Finish when you’re done — the time is saved with the workout.</Hint>
        ) : (
          <>
            {form.exercises.length === 0 && <Hint>No exercises — add one to start ticking sets.</Hint>}
            {form.exercises.map((row) => (
              <SessionExerciseCard
                key={row.key}
                row={row}
                unit={unit}
                onUpdate={updateRow}
                onRemove={() => removeRow(row)}
                onSetTicked={onSetTicked}
              />
            ))}
            <TextButton
              label="Add exercise"
              onPress={() => {
                Keyboard.dismiss();
                setPickerOpen(true);
              }}
              disabled={form.exercises.length >= SESSION_LIMITS.exercises}
            />
          </>
        )}

        <FormCard title="Notes">
          <Field
            label="How did it go? (optional)"
            value={form.notes}
            onChangeText={(notes) => setForm((f) => ({ ...f, notes }))}
            maxLength={SESSION_LIMITS.notes}
            multiline
          />
        </FormCard>

        <PrimaryButton label="Finish workout" onPress={confirmFinish} busy={saving} />
        <FormMessage error={error} />
        <TextButton label="Discard workout" destructive onPress={confirmDiscard} disabled={saving} />
        {/* Room for the rest bar, so it never covers the last buttons. */}
        {resting && <View style={{ height: 96 }} />}
      </ProfilePage>

      {resting && (
        <View
          style={[
            styles.restBar,
            { backgroundColor: brand.greenDeep, paddingBottom: insets.bottom + spacing.sm },
          ]}
          accessibilityLiveRegion="polite"
        >
          <View style={{ flex: 1 }}>
            <Text style={[typography.micro, styles.restLabel]}>REST</Text>
            <Text
              style={[typography.cardStat, styles.restText]}
              accessibilityLabel={`Rest ${formatClock(restLeft)} left`}
            >
              {formatClock(restLeft)}
            </Text>
          </View>
          <RestButton label="+30 s" onPress={() => void beginRest(restLeft + 30, nextUpRef.current)} />
          <RestButton label="Skip" onPress={endRest} />
        </View>
      )}

      <ExercisePicker visible={pickerOpen} onClose={() => setPickerOpen(false)} onPick={addExercise} />
    </View>
  );
}

function RestButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label === "Skip" ? "Skip rest" : "Add 30 seconds of rest"}
      hitSlop={6}
      style={({ pressed }) => [styles.restButton, pressed && { opacity: 0.6 }]}
    >
      <Text style={[typography.body, styles.restText, styles.bold]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  clockCard: { alignItems: "center", gap: spacing.xs },
  clock: { fontVariant: ["tabular-nums"] },
  restBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  restLabel: { color: "rgba(255,255,255,0.8)" },
  restText: { color: "#FFFFFF", fontVariant: ["tabular-nums"] },
  restButton: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  bold: { fontWeight: "700" },
});

// Train → a saved workout: see what you did and fix it (sets, reps, weights, length, notes), do
// it again, or delete it. With id "new" and a templateId it's a manual log instead — a timed
// template with no usual length opens here to ask how long it was.
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Keyboard, StyleSheet, Text, View } from "react-native";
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
import { NewPrSheet } from "../../../components/train/NewPrSheet";
import { SessionExerciseCard } from "../../../components/train/SessionExerciseCard";
import { LoadError } from "../../../components/ui/LoadError";
import { Skeleton } from "../../../components/ui/Skeleton";
import { ApiError, friendlyMessage } from "../../../lib/api/client";
import type { Exercise } from "../../../lib/api/exercises";
import {
  deleteSession,
  getSession,
  getTemplatePrefill,
  updateSession,
  type NewPr,
  type Session,
} from "../../../lib/api/training-sessions";
import { useAuth } from "../../../lib/auth/auth-context";
import { announce, useAnnouncedState, useScreenActiveRef } from "../../../lib/hooks/announce";
import { useConfirmDiscard } from "../../../lib/hooks/use-confirm-discard";
import { usePreferences } from "../../../lib/preferences";
import { spacing, typography, useTheme } from "../../../lib/theme";
import { newClientId } from "../../../lib/train/live-draft";
import { setPendingPrs, takePendingPrs } from "../../../lib/train/pending-prs";
import {
  convertSessionFormUnit,
  exerciseRowFor,
  formFromDraft,
  formFromSession,
  isSessionFormDirty,
  repeatFormFromSession,
  SESSION_LIMITS,
  sessionInputFromForm,
  type SessionExerciseRow,
  type SessionForm,
} from "../../../lib/train/session-form";
import { formatSessionDay, formatTimeOfDay } from "../../../lib/train/session-format";
import { useStartLive } from "../../../lib/train/use-start-live";
import { getWorkoutOutbox } from "../../../lib/train/workout-sync";

const SOURCE_LABEL: Record<Session["source"], string> = {
  live: "Live workout",
  one_tap: "Logged with one tap",
  manual: "Logged by hand",
};

export default function SessionScreen() {
  const { id, templateId } = useLocalSearchParams<{ id: string; templateId?: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const { colors } = useTheme();
  const { weight: unit } = usePreferences();
  const { session: authSession } = useAuth();
  const screenActive = useScreenActiveRef();
  const [session, setSession] = useState<Session | null>(null);
  const [form, setForm] = useState<SessionForm | null>(null);
  const [baseline, setBaseline] = useState<SessionForm | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useAnnouncedState(screenActive);
  const [prs, setPrs] = useState<NewPr[]>([]);
  // Leave once the PR sheet is closed (an edit that set a PR).
  const leaveAfterPrsRef = useRef(false);
  // One id per manual log, so a retry after a timeout can't log it twice.
  const clientIdRef = useRef(newClientId());
  const unitRef = useRef(unit);
  const { start, starting } = useStartLive();

  const dirty = form !== null && baseline !== null && isSessionFormDirty(form, baseline);
  const { leave, screenOptions } = useConfirmDiscard(dirty, "/(tabs)/train");

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      let loaded: SessionForm;
      if (isNew) {
        if (!templateId) {
          setNotFound(true);
          return;
        }
        loaded = formFromDraft(await getTemplatePrefill(templateId), unitRef.current, true);
      } else {
        const s = await getSession(id);
        setSession(s);
        loaded = formFromSession(s, unitRef.current);
      }
      setForm(loaded);
      setBaseline(loaded);
    } catch (err) {
      // A 404 (deleted on another device, or a bad link) won't load on retry either.
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else setLoadFailed(true);
    }
  }, [id, isNew, templateId]);

  useEffect(() => {
    void load();
  }, [load]);

  // PRs from the save that opened this screen (finishing a workout, a manual log).
  useEffect(() => {
    if (isNew) return;
    const waiting = takePendingPrs(id);
    if (waiting.length > 0) setPrs(waiting);
  }, [id, isNew]);

  useEffect(() => {
    if (unitRef.current === unit) return;
    const from = unitRef.current;
    unitRef.current = unit;
    setForm((f) => (f ? convertSessionFormUnit(f, from, unit) : f));
    setBaseline((b) => (b ? convertSessionFormUnit(b, from, unit) : b));
  }, [unit]);

  const update = (patch: Partial<SessionForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const updateRow = (key: string, change: (row: SessionExerciseRow) => SessionExerciseRow) =>
    setForm((f) => (f ? { ...f, exercises: f.exercises.map((r) => (r.key === key ? change(r) : r)) } : f));
  const removeRow = (row: SessionExerciseRow) =>
    setForm((f) => (f ? { ...f, exercises: f.exercises.filter((r) => r.key !== row.key) } : f));
  // Logging after the fact: an added exercise counts as done.
  const addExercise = (exercise: Exercise) =>
    setForm((f) => (f ? { ...f, exercises: [...f.exercises, exerciseRowFor(exercise, true)] } : f));

  async function handleSave() {
    if (!form || savingRef.current) return;
    const userId = authSession?.user.id;
    if (!userId) return;
    Keyboard.dismiss();
    setError(null);
    const result = sessionInputFromForm(form, unit);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (isNew) {
        const saved = await getWorkoutOutbox(userId).submit({
          kind: "session",
          clientId: clientIdRef.current,
          name: result.value.name,
          templateId: result.value.templateId ?? null,
          startedAt: new Date().toISOString(),
          input: { ...result.value, source: "manual" },
        });
        // Went back while it saved: it's saved — don't pull them away from the screen they're on.
        if (!screenActive.current) return;
        if (!saved) {
          announce("Workout saved on this phone and waiting to sync.");
          leave();
          return;
        }
        // Show the saved workout (with its PRs) in place of this form.
        setPendingPrs(saved.id, saved.newPrs);
        router.replace({ pathname: "/train/session/[id]", params: { id: saved.id } });
        return;
      }
      // Only what this screen edits; the server keeps the rest (kind, template link, start time).
      const { name, durationSeconds, notes, exercises } = result.value;
      const saved = await updateSession(id, { name, durationSeconds, notes, exercises });
      setBaseline(form);
      if (saved.newPrs.length > 0) {
        leaveAfterPrsRef.current = true;
        setPrs(saved.newPrs);
        savingRef.current = false;
        setSaving(false);
      } else {
        leave();
      }
    } catch (err) {
      setError(friendlyMessage(err));
      savingRef.current = false;
      setSaving(false);
    }
  }

  function confirmDelete() {
    Keyboard.dismiss();
    Alert.alert("Delete this workout?", "It’s removed from your history, along with any PRs it set.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteSession(id);
            leave();
          } catch (err) {
            setError(friendlyMessage(err));
            setDeleting(false);
          }
        },
      },
    ]);
  }

  async function doAgain() {
    if (!session) return;
    setError(null);
    const message = await start(`repeat-${session.id}`, async (u) => repeatFormFromSession(session, u));
    if (message) setError(message);
  }

  function closePrs() {
    setPrs([]);
    if (leaveAfterPrsRef.current) leave();
  }

  const title = isNew ? "Log workout" : (session?.name ?? "Workout");
  const health = session?.health;
  const healthMetrics = health
    ? [
        health.avgHeartRate === null ? null : `Avg heart rate ${Math.round(health.avgHeartRate)} bpm`,
        health.maxHeartRate === null ? null : `Max heart rate ${Math.round(health.maxHeartRate)} bpm`,
        health.calories === null ? null : `${Math.round(health.calories)} kcal`,
      ].filter(Boolean)
    : [];

  if (notFound) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title, ...screenOptions }} />
        <Hint>
          {isNew
            ? "This template isn’t in your list any more."
            : "This workout isn’t in your history any more — it may have been deleted on another device."}
        </Hint>
      </ProfilePage>
    );
  }

  if (!form) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title, ...screenOptions }} />
        {loadFailed ? (
          <LoadError what={isNew ? "this template" : "this workout"} onRetry={() => void load()} />
        ) : (
          <View style={styles.skeleton}>
            <Skeleton height={56} radius={16} />
            <Skeleton height={180} radius={20} />
          </View>
        )}
      </ProfilePage>
    );
  }

  return (
    <ProfilePage>
      <Stack.Screen options={{ title, ...screenOptions }} />
      {session && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {formatSessionDay(session.startedAt)}, {formatTimeOfDay(session.startedAt)} ·{" "}
          {SOURCE_LABEL[session.source]}
        </Text>
      )}
      {health && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {["From Apple Health", ...healthMetrics].join(" · ")}
        </Text>
      )}

      <FormCard title="Workout">
        <Field
          label="Name"
          value={form.name}
          onChangeText={(name) => update({ name })}
          maxLength={SESSION_LIMITS.name}
          returnKeyType="done"
        />
        <Field
          label={form.kind === "timed" ? "Length (minutes)" : "Length (minutes, optional)"}
          placeholder="e.g. 60"
          keyboardType="number-pad"
          value={form.minutes}
          onChangeText={(minutes) => update({ minutes })}
        />
      </FormCard>

      {form.kind === "strength" && (
        <>
          {form.exercises.length === 0 && <Hint>No exercises yet.</Hint>}
          {form.exercises.map((row) => (
            <SessionExerciseCard
              key={row.key}
              row={row}
              unit={unit}
              onUpdate={updateRow}
              onRemove={() => removeRow(row)}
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
          label="Notes (optional)"
          value={form.notes}
          onChangeText={(notes) => update({ notes })}
          maxLength={SESSION_LIMITS.notes}
          multiline
        />
      </FormCard>

      <PrimaryButton
        label={isNew ? "Log workout" : "Save changes"}
        onPress={handleSave}
        busy={saving}
        disabled={deleting || (!isNew && !dirty)}
      />
      <FormMessage error={error} />
      {!isNew && (
        <>
          <TextButton
            label="Do this workout again"
            onPress={() => void doAgain()}
            busy={starting !== null}
            disabled={saving || deleting || dirty}
          />
          <TextButton
            label="Delete workout"
            destructive
            onPress={confirmDelete}
            busy={deleting}
            disabled={saving}
          />
        </>
      )}

      <ExercisePicker visible={pickerOpen} onClose={() => setPickerOpen(false)} onPick={addExercise} />
      <NewPrSheet prs={prs} unit={unit} onClose={closePrs} />
    </ProfilePage>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: spacing.md },
});

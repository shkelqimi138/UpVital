// Train → exercise. `id` "new" creates a custom exercise; a built-in exercise opens read-only (with
// how to do it); one of your own opens editable, with Remove. Both show your progress and PRs.
// Removing only takes it out of your library — workouts and templates that already use it keep it.
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Keyboard, StyleSheet, Text, View } from "react-native";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
  ReadOnlyRow,
  TextButton,
} from "../../../components/profile/form";
import { ExerciseProgress } from "../../../components/train/ExerciseProgress";
import { Chip } from "../../../components/train/ui";
import { LoadError } from "../../../components/ui/LoadError";
import { Skeleton } from "../../../components/ui/Skeleton";
import { useAnnouncedState, useScreenActiveRef } from "../../../lib/hooks/announce";
import { friendlyMessage } from "../../../lib/api/client";
import { useConfirmDiscard } from "../../../lib/hooks/use-confirm-discard";
import {
  createExercise,
  deleteExercise,
  getExercises,
  updateExercise,
  type Exercise,
} from "../../../lib/api/exercises";
import { spacing, typography, useTheme } from "../../../lib/theme";
import { CUSTOM_CATEGORIES } from "../../../lib/train/exercise-search";

type FormState = { name: string; category: string; muscle: string; equipment: string; instructions: string };

const EMPTY: FormState = { name: "", category: "", muscle: "", equipment: "", instructions: "" };

export default function ExerciseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const { textColor } = useTheme();
  const screenActive = useScreenActiveRef();
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  // What the form held when it opened, for the "unsaved changes" check.
  const [baseline, setBaseline] = useState<FormState>(EMPTY);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useAnnouncedState(screenActive);

  const load = useCallback(async () => {
    if (isNew) return;
    setLoadFailed(false);
    try {
      const found = (await getExercises()).find((e) => e.id === id);
      if (!found) {
        setNotFound(true);
        return;
      }
      setExercise(found);
      const loaded = {
        name: found.name,
        category: found.category,
        muscle: found.muscle ?? "",
        equipment: found.equipment ?? "",
        instructions: found.instructions ?? "",
      };
      setForm(loaded);
      setBaseline(loaded);
    } catch {
      setLoadFailed(true);
    }
  }, [id, isNew]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const editable = isNew || exercise?.custom === true;
  const dirty = editable && JSON.stringify(form) !== JSON.stringify(baseline);
  // Stays on while a save runs: leaving then would lose the edits if that save fails.
  const { leave, screenOptions } = useConfirmDiscard(dirty, "/(tabs)/train");

  async function handleSave() {
    Keyboard.dismiss();
    setError(null);
    if (!form.name.trim()) {
      setError("Give the exercise a name.");
      return;
    }
    if (!form.category) {
      setError("Pick a muscle group.");
      return;
    }
    const input = {
      name: form.name.trim(),
      category: form.category,
      muscle: form.muscle.trim() || null,
      equipment: form.equipment.trim() || null,
      instructions: form.instructions.trim() || null,
    };
    setSaving(true);
    try {
      if (isNew) await createExercise(input);
      else await updateExercise(id, input);
      leave();
    } catch (err) {
      setError(friendlyMessage(err));
      setSaving(false);
    }
  }

  function confirmRemove() {
    Keyboard.dismiss();
    Alert.alert(
      "Remove this exercise?",
      "It leaves your library. Workouts and templates that already use it keep it.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            setRemoving(true);
            try {
              await deleteExercise(id);
              leave();
            } catch (err) {
              setError(friendlyMessage(err));
              setRemoving(false);
            }
          },
        },
      ],
    );
  }

  if (notFound) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title: "Exercise" }} />
        <Hint>This exercise isn’t in your library any more. Your history with it stays.</Hint>
        <ExerciseProgress exerciseId={id} canAdd={false} />
      </ProfilePage>
    );
  }

  if (!isNew && !exercise) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title: "Exercise" }} />
        {loadFailed ? (
          <LoadError what="this exercise" onRetry={() => void load()} />
        ) : (
          <Skeleton height={160} radius={16} />
        )}
      </ProfilePage>
    );
  }

  // Built-in: read-only.
  if (exercise && !exercise.custom) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title: exercise.name }} />
        <FormCard>
          <ReadOnlyRow label="Muscle group" value={exercise.category} />
          {exercise.muscle && <ReadOnlyRow label="Target" value={exercise.muscle} />}
          {exercise.equipment && <ReadOnlyRow label="Equipment" value={exercise.equipment} />}
        </FormCard>
        <ExerciseProgress exerciseId={exercise.id} canAdd />
        {exercise.instructions && (
          <FormCard title="How to do it">
            <Text style={[typography.bodyLarge, { color: textColor }]}>{exercise.instructions}</Text>
          </FormCard>
        )}
      </ProfilePage>
    );
  }

  return (
    <ProfilePage>
      <Stack.Screen options={{ title: isNew ? "New exercise" : "Edit exercise", ...screenOptions }} />
      <FormCard>
        <Field
          label="Name"
          placeholder="e.g. Cable Curl"
          value={form.name}
          onChangeText={(name) => update({ name })}
          maxLength={80}
        />
      </FormCard>
      <FormCard title="Muscle group">
        <View style={styles.wrap}>
          {CUSTOM_CATEGORIES.map((c) => (
            <Chip key={c} label={c} selected={form.category === c} onPress={() => update({ category: c })} />
          ))}
          {/* Keep the exercise's own category selectable when it isn't in the standard list (e.g.
              "Olympic"), even after another one is tapped. */}
          {baseline.category && !CUSTOM_CATEGORIES.includes(baseline.category) && (
            <Chip
              label={baseline.category}
              selected={form.category === baseline.category}
              onPress={() => update({ category: baseline.category })}
            />
          )}
        </View>
      </FormCard>
      <FormCard title="Details (optional)">
        <Field
          label="Target muscle"
          placeholder="e.g. Biceps"
          value={form.muscle}
          onChangeText={(muscle) => update({ muscle })}
          maxLength={40}
        />
        <Field
          label="Equipment"
          placeholder="e.g. Cable"
          value={form.equipment}
          onChangeText={(equipment) => update({ equipment })}
          maxLength={40}
        />
        <Field
          label="How to do it"
          placeholder="Notes on form, setup…"
          value={form.instructions}
          onChangeText={(instructions) => update({ instructions })}
          maxLength={1000}
          multiline
        />
      </FormCard>
      <PrimaryButton label="Save exercise" onPress={handleSave} busy={saving} disabled={removing} />
      <FormMessage error={error} />
      {!isNew && <ExerciseProgress exerciseId={id} canAdd />}
      {!isNew && (
        <TextButton
          label="Remove exercise"
          destructive
          onPress={confirmRemove}
          busy={removing}
          disabled={saving}
        />
      )}
    </ProfilePage>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});

// Train → exercise → "Add a PR": a lift tested outside a logged workout (weight, reps, day, notes).
// It joins the exercise's progress chart and your records; delete it from the exercise screen.
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Keyboard } from "react-native";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
} from "../../../components/profile/form";
import { friendlyMessage } from "../../../lib/api/client";
import { getExercises } from "../../../lib/api/exercises";
import { addPersonalRecord } from "../../../lib/api/personal-records";
import { announce, useAnnouncedState, useScreenActiveRef } from "../../../lib/hooks/announce";
import { useConfirmDiscard } from "../../../lib/hooks/use-confirm-discard";
import { usePreferences } from "../../../lib/preferences";
import { PR_LIMITS, emptyPrForm, prInputFromForm, type PrForm } from "../../../lib/train/progress";
import { localSessionDate } from "../../../lib/train/session-format";

export default function NewRecordScreen() {
  const { exerciseId } = useLocalSearchParams<{ exerciseId: string }>();
  const { weight: unit } = usePreferences();
  const screenActive = useScreenActiveRef();
  const [today] = useState(() => localSessionDate(new Date()));
  const [form, setForm] = useState<PrForm>(() => emptyPrForm(today));
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useAnnouncedState(screenActive);
  const dirty =
    !saving && (form.weight !== "" || form.reps !== "1" || form.date !== today || form.notes !== "");
  const { leave, screenOptions } = useConfirmDiscard(dirty, "/(tabs)/train");

  useEffect(() => {
    getExercises()
      .then((all) => setName(all.find((e) => e.id === exerciseId)?.name ?? null))
      .catch(() => {});
  }, [exerciseId]);

  const update = (patch: Partial<PrForm>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (saving || !exerciseId) return;
    Keyboard.dismiss();
    const result = prInputFromForm(exerciseId, form, unit, localSessionDate(new Date()));
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await addPersonalRecord(result.value);
      if (!screenActive.current) return;
      announce("PR added.");
      leave();
    } catch (err) {
      setError(friendlyMessage(err));
      setSaving(false);
    }
  }

  return (
    <ProfilePage>
      <Stack.Screen options={{ title: "Add a PR", ...screenOptions }} />
      <Hint>
        {name ? `${name}: a` : "A"} lift you did outside a logged workout. It counts towards your records and
        progress chart.
      </Hint>
      <FormCard>
        <Field
          label={`Weight (${unit})`}
          value={form.weight}
          onChangeText={(weight) => update({ weight })}
          keyboardType="decimal-pad"
          placeholder="0"
          accessibilityLabel={`Weight in ${unit}`}
        />
        <Field
          label="Reps"
          value={form.reps}
          onChangeText={(reps) => update({ reps })}
          keyboardType="number-pad"
          accessibilityLabel="Reps"
        />
        <Field
          label="Date (YYYY-MM-DD)"
          value={form.date}
          onChangeText={(date) => update({ date })}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
          accessibilityLabel="Date, as year, month and day"
        />
        <Field
          label="Notes (optional)"
          value={form.notes}
          onChangeText={(notes) => update({ notes })}
          maxLength={PR_LIMITS.notes}
          multiline
        />
      </FormCard>
      <FormMessage error={error} />
      <PrimaryButton label="Save PR" onPress={() => void save()} busy={saving} />
    </ProfilePage>
  );
}

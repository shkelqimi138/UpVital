// Train → template editor. `id` is "new" to build a template, or one of your templates to edit
// it: name, strength or timed, the weekdays it's planned for (Today suggests it on those days),
// and — for strength — the exercises with their sets, reps and weight in your unit (kg or lb).
import { Stack, useLocalSearchParams } from "expo-router";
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
import { Chip, IconButton, NumberField } from "../../../components/train/ui";
import { LoadError } from "../../../components/ui/LoadError";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { Skeleton } from "../../../components/ui/Skeleton";
import { useAnnouncedState, useScreenActiveRef } from "../../../lib/hooks/announce";
import { ApiError, friendlyMessage } from "../../../lib/api/client";
import { useConfirmDiscard } from "../../../lib/hooks/use-confirm-discard";
import type { Exercise } from "../../../lib/api/exercises";
import {
  createTemplate,
  deleteTemplate,
  getTemplates,
  updateTemplate,
  type SessionKind,
} from "../../../lib/api/templates";
import { usePreferences } from "../../../lib/preferences";
import { spacing, typography, useTheme } from "../../../lib/theme";
import {
  convertFormUnit,
  emptyTemplateForm,
  formFromTemplate,
  isFormDirty,
  moveRow,
  rowForExercise,
  TEMPLATE_LIMITS,
  templateInputFromForm,
  type ExerciseRow,
  type TemplateForm,
} from "../../../lib/train/template-form";
import { toggleWeekday, WEEKDAYS } from "../../../lib/train/weekdays";

const KINDS: { value: SessionKind; label: string }[] = [
  { value: "strength", label: "Strength" },
  { value: "timed", label: "Timed" },
];

export default function TemplateEditorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const screenActive = useScreenActiveRef();
  const [form, setForm] = useState<TemplateForm | null>(isNew ? emptyTemplateForm() : null);
  // What the form looked like when it opened — the "unsaved changes" check compares against it.
  const [baseline, setBaseline] = useState<TemplateForm | null>(isNew ? emptyTemplateForm() : null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useAnnouncedState(screenActive);
  // The unit the form's weights are currently shown in (see the unit effect below).
  const unitRef = useRef(unit);
  // Guarding against a duplicate when a "create" fails in a way that may still have saved it
  // (timeout, dropped connection, 5xx): the ids that existed when this screen opened, and whether
  // the last create's outcome is unknown. The next Save looks for that template before creating.
  const knownIdsRef = useRef<Set<string> | null>(null);
  /** Name sent with a create whose outcome is unknown (null = none pending). */
  const uncertainNameRef = useRef<string | null>(null);
  const createdIdRef = useRef<string | null>(null);

  const dirty = form !== null && baseline !== null && isFormDirty(form, baseline);
  const { leave, screenOptions } = useConfirmDiscard(dirty && !saving && !deleting);

  // Loads once per template. Not keyed on the unit: a unit change converts the open form in place
  // (below) instead of reloading it over the user's edits.
  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const { mine } = await getTemplates();
      knownIdsRef.current = new Set(mine.map((t) => t.id));
      if (isNew) return;
      const template = mine.find((t) => t.id === id);
      if (!template) {
        setNotFound(true);
        return;
      }
      const loaded = formFromTemplate(template, unitRef.current);
      setForm(loaded);
      setBaseline(loaded);
    } catch {
      if (!isNew) setLoadFailed(true);
    }
  }, [id, isNew]);

  useEffect(() => {
    void load();
  }, [load]);

  // The Units preference changed while the form is open: re-express the weights, keep the edits.
  useEffect(() => {
    if (unitRef.current === unit) return;
    const from = unitRef.current;
    unitRef.current = unit;
    setForm((f) => (f ? convertFormUnit(f, from, unit) : f));
    setBaseline((b) => (b ? convertFormUnit(b, from, unit) : b));
  }, [unit]);

  const update = (patch: Partial<TemplateForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const updateRow = (key: string, patch: Partial<ExerciseRow>) =>
    setForm((f) =>
      f ? { ...f, exercises: f.exercises.map((r) => (r.key === key ? { ...r, ...patch } : r)) } : f,
    );

  function addExercise(exercise: Exercise) {
    setForm((f) => (f ? { ...f, exercises: [...f.exercises, rowForExercise(exercise)] } : f));
  }

  /** The template a create that "failed" may have saved anyway: new since this screen opened,
   *  with the same name. Null when there isn't one (or the list can't be read). */
  async function findUncertainCreate(name: string): Promise<string | null> {
    try {
      const { mine } = await getTemplates();
      const known = knownIdsRef.current;
      return mine.find((t) => t.name === name && known !== null && !known.has(t.id))?.id ?? null;
    } catch {
      return null;
    }
  }

  async function handleSave() {
    if (!form) return;
    // Close the keyboard before leaving: a field that's still focused when the screen pops can
    // leave iOS restoring focus to a view that's gone.
    Keyboard.dismiss();
    setError(null);
    const result = templateInputFromForm(form, unit);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaving(true);
    try {
      let targetId = isNew ? createdIdRef.current : id;
      if (isNew && !targetId && uncertainNameRef.current !== null) {
        // Look for it under the name that attempt used, even if the name was edited since.
        targetId = createdIdRef.current = await findUncertainCreate(uncertainNameRef.current);
      }
      if (targetId) {
        await updateTemplate(targetId, result.value);
      } else {
        uncertainNameRef.current = result.value.name;
        createdIdRef.current = await createTemplate(result.value);
        uncertainNameRef.current = null;
      }
      leave();
    } catch (err) {
      // A create that timed out or lost its connection may still have been saved on the server
      // (uncertainNameRef stays set). A clear rejection (4xx) means it wasn't, so forget it.
      if (err instanceof ApiError && (err.kind === "client" || err.kind === "auth")) {
        uncertainNameRef.current = null;
      }
      setError(friendlyMessage(err));
      setSaving(false);
    }
  }

  function confirmDelete() {
    Keyboard.dismiss();
    Alert.alert("Delete this template?", "Workouts you already logged with it stay in your history.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteTemplate(id);
            leave();
          } catch (err) {
            setError(friendlyMessage(err));
            setDeleting(false);
          }
        },
      },
    ]);
  }

  const title = isNew ? "New template" : "Edit template";

  if (notFound) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title }} />
        <Hint>This template isn’t in your list any more — it may have been deleted on another device.</Hint>
      </ProfilePage>
    );
  }

  if (!form) {
    return (
      <ProfilePage>
        <Stack.Screen options={{ title }} />
        {loadFailed ? (
          <LoadError what="this template" onRetry={() => void load()} />
        ) : (
          <View style={styles.skeleton}>
            <Skeleton height={56} radius={16} />
            <Skeleton height={140} radius={16} />
          </View>
        )}
      </ProfilePage>
    );
  }

  return (
    <ProfilePage>
      {/* Our own back button (asks before discarding) and no swipe-back while there are changes. */}
      <Stack.Screen options={{ title, ...screenOptions }} />
      <FormCard title="Name">
        <Field
          label="Template name"
          placeholder="e.g. Monday Session"
          value={form.name}
          onChangeText={(name) => update({ name })}
          maxLength={TEMPLATE_LIMITS.name}
          returnKeyType="done"
        />
      </FormCard>

      <FormCard title="Type">
        <SegmentedControl options={KINDS} value={form.kind} onChange={(kind) => update({ kind })} />
        <Hint>
          {form.kind === "strength"
            ? "Exercises with sets, reps and weight — like bench press 3×12."
            : "A session you just time — like kickboxing for an hour."}
        </Hint>
      </FormCard>

      <FormCard title="Planned days">
        <View style={styles.days}>
          {WEEKDAYS.map((d) => (
            <Chip
              key={d.day}
              label={d.letter}
              selected={form.weekdays.includes(d.day)}
              onPress={() => update({ weekdays: toggleWeekday(form.weekdays, d.day) })}
              accessibilityLabel={d.long}
            />
          ))}
        </View>
        <Hint>Today shows this template on these days. Leave them all off if you train when you like.</Hint>
      </FormCard>

      {form.kind === "timed" ? (
        <FormCard title="Session">
          <Field
            label="Activity"
            placeholder="e.g. Kickboxing"
            value={form.activity}
            onChangeText={(activity) => update({ activity })}
            maxLength={TEMPLATE_LIMITS.activity}
          />
          <Field
            label="Usual length (minutes)"
            placeholder="e.g. 60"
            keyboardType="number-pad"
            value={form.minutes}
            onChangeText={(minutes) => update({ minutes })}
          />
        </FormCard>
      ) : (
        <FormCard title="Exercises">
          {form.exercises.length === 0 && <Hint>No exercises yet.</Hint>}
          {form.exercises.map((row, index) => (
            <View
              key={row.key}
              style={[
                styles.row,
                index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
              ]}
            >
              <View style={styles.rowHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{row.name}</Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>{row.category}</Text>
                </View>
                <IconButton
                  icon="arrowUp"
                  accessibilityLabel={`Move ${row.name} up`}
                  disabled={index === 0}
                  onPress={() => update({ exercises: moveRow(form.exercises, index, -1) })}
                />
                <IconButton
                  icon="arrowDown"
                  accessibilityLabel={`Move ${row.name} down`}
                  disabled={index === form.exercises.length - 1}
                  onPress={() => update({ exercises: moveRow(form.exercises, index, 1) })}
                />
                <IconButton
                  icon="close"
                  destructive
                  accessibilityLabel={`Remove ${row.name}`}
                  onPress={() => update({ exercises: form.exercises.filter((r) => r.key !== row.key) })}
                />
              </View>
              <View style={styles.numbers}>
                <NumberField
                  label="SETS"
                  keyboardType="number-pad"
                  value={row.sets}
                  onChangeText={(sets) => updateRow(row.key, { sets })}
                  accessibilityLabel={`${row.name} sets`}
                />
                <NumberField
                  label="REPS"
                  keyboardType="number-pad"
                  value={row.reps}
                  onChangeText={(reps) => updateRow(row.key, { reps })}
                  accessibilityLabel={`${row.name} reps`}
                />
                <NumberField
                  label={unit.toUpperCase()}
                  keyboardType="decimal-pad"
                  placeholder="—"
                  value={row.weight}
                  onChangeText={(weight) => updateRow(row.key, { weight })}
                  accessibilityLabel={`${row.name} weight in ${unit}`}
                />
              </View>
            </View>
          ))}
          <TextButton
            label="Add exercise"
            onPress={() => {
              // Otherwise iOS hands focus back to the last field when the picker closes and the
              // page jumps back up to it.
              Keyboard.dismiss();
              setPickerOpen(true);
            }}
            disabled={form.exercises.length >= TEMPLATE_LIMITS.exercises}
          />
          <Hint>
            Weight is optional — leave it empty for bodyweight. Once you’ve logged an exercise, one-tap
            logging uses your last weights.
          </Hint>
        </FormCard>
      )}

      <PrimaryButton label="Save template" onPress={handleSave} busy={saving} disabled={deleting} />
      <FormMessage error={error} />
      {!isNew && (
        <TextButton
          label="Delete template"
          destructive
          onPress={confirmDelete}
          busy={deleting}
          disabled={saving}
        />
      )}

      <ExercisePicker visible={pickerOpen} onClose={() => setPickerOpen(false)} onPick={addExercise} />
    </ProfilePage>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: spacing.md },
  days: { flexDirection: "row", justifyContent: "space-between", gap: spacing.xs },
  row: { gap: spacing.sm, paddingTop: spacing.md },
  rowHeader: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  numbers: { flexDirection: "row", gap: spacing.sm },
  bold: { fontWeight: "700" },
});

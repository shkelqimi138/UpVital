// Train → Progress → Body weight: your weight over time (3 months / 1 year / all), the change, a
// "Log weight" form, and your entries in that range. Entries logged here can be deleted; Apple
// Health ones can't.
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Alert, Keyboard, StyleSheet, Text, View } from "react-native";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
  TextButton,
} from "../../components/profile/form";
import { ProgressChart } from "../../components/train/ProgressChart";
import { Chip, ChipRow, IconButton } from "../../components/train/ui";
import { LoadError } from "../../components/ui/LoadError";
import { OfflineBanner } from "../../components/ui/OfflineBanner";
import { Skeleton } from "../../components/ui/Skeleton";
import { ApiError, friendlyMessage } from "../../lib/api/client";
import { deleteWeight, getWeightHistory, logWeight, type WeightEntry } from "../../lib/api/weight";
import { announce, useAnnouncedState, useScreenActiveRef } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { spacing, typography, useTheme } from "../../lib/theme";
import {
  RANGE_DAYS,
  changeWords,
  entryKg,
  prepareWeightAttempt,
  weightChange,
  weightChartPoints,
  weightDays,
  weightDaysInRange,
  weightInputFromForm,
  type WeightAttempt,
} from "../../lib/train/body-weight";
import { newClientId } from "../../lib/train/live-draft";
import { PROGRESS_RANGES, rangePeriod, rangeStart, type ProgressRange } from "../../lib/train/progress";
import { formatSessionDay, formatWeight, localSessionDate } from "../../lib/train/session-format";

/** Entries the list shows at first, and how many more each "Show more" adds. */
const LIST_PAGE = 30;

/** The form as typed. `date` stays null until you edit it and means "today" when you save, so a
 *  screen left open overnight doesn't log the morning's weight to the day before. */
type LogForm = { weight: string; date: string | null };
const EMPTY_FORM: LogForm = { weight: "", date: null };

export default function BodyWeightScreen() {
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const screenActive = useScreenActiveRef();
  const [range, setRange] = useState<ProgressRange>("3m");
  // The range on show now, for the reload after a save or delete: you can switch while it runs.
  const rangeRef = useRef<ProgressRange>("3m");
  // Only the range on show is fetched (All can be years of daily Apple Health weigh-ins).
  const [loaded, setLoaded] = useState<{ range: ProgressRange; entries: WeightEntry[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listLimit, setListLimit] = useState(LIST_PAGE);
  const [form, setForm] = useState<LogForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // The last save that didn't get an answer: saving the same weight and day again reuses its id.
  const attemptRef = useRef<WeightAttempt | null>(null);
  const [formError, setFormError] = useAnnouncedState(screenActive);
  const [deleting, setDeleting] = useState<string | null>(null);
  const request = useRef(0);

  // `fresh` skips the offline cache: after a save or delete, a reload that fails says so instead
  // of quietly showing the list from before.
  const load = useCallback(async (r: ProgressRange, fresh = false) => {
    const version = ++request.current;
    try {
      const entries = await getWeightHistory(RANGE_DAYS[r], { cache: !fresh });
      if (version !== request.current) return;
      setLoaded({ range: r, entries });
      setLoadError(null);
    } catch (err) {
      if (version === request.current) setLoadError(friendlyMessage(err));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(range);
    }, [load, range]),
  );

  const today = localSessionDate(new Date());
  const entries = loaded?.range === range ? loaded.entries : null;
  const days = useMemo(() => weightDays(entries ?? []), [entries]);
  const shown = useMemo(() => weightDaysInRange(days, range, today), [days, range, today]);
  const points = useMemo(() => weightChartPoints(shown, unit), [shown, unit]);
  // The list covers the same days as the chart, newest first.
  const listed = useMemo(() => {
    const start = rangeStart(range, today);
    return (entries ?? []).filter((e) => start === null || localSessionDate(new Date(e.date)) >= start);
  }, [entries, range, today]);
  const change = weightChange(shown, unit);
  const period = rangePeriod(range);

  function pickRange(r: ProgressRange) {
    rangeRef.current = r;
    setRange(r);
    setListLimit(LIST_PAGE);
    setLoadError(null); // an error for the last range isn't this one's
  }

  async function save() {
    if (savingRef.current) return;
    Keyboard.dismiss();
    const now = new Date();
    const result = weightInputFromForm(
      { weight: form.weight, date: form.date ?? localSessionDate(now) },
      unit,
      now,
    );
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    savingRef.current = true;
    setFormError(null);
    setSaving(true);
    try {
      const attempt = prepareWeightAttempt(attemptRef.current, result.value, newClientId);
      attemptRef.current = attempt;
      await logWeight({ ...attempt.input, clientId: attempt.clientId });
      attemptRef.current = null;
      // Cleared even if you've left the screen meanwhile, so coming back doesn't offer the same
      // weight to save again.
      setForm(EMPTY_FORM);
      if (screenActive.current) announce("Weight logged.");
      await load(rangeRef.current, true);
    } catch (err) {
      setFormError(friendlyMessage(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function confirmDelete(e: WeightEntry) {
    Alert.alert("Delete this entry?", `${formatWeight(entryKg(e), unit)} · ${formatSessionDay(e.date)}`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setDeleting(e.id);
          try {
            try {
              await deleteWeight(e.id);
            } catch (err) {
              // Already gone (deleted on another device): the same outcome as deleting it here.
              if (!(err instanceof ApiError && err.status === 404)) throw err;
            }
            // Off the list now, whether or not the reload below gets through.
            setLoaded((l) => l && { ...l, entries: l.entries.filter((x) => x.id !== e.id) });
            if (screenActive.current) announce("Entry deleted.");
            await load(rangeRef.current, true);
          } catch (err) {
            // Not over another screen if you've gone back meanwhile; the entry is still listed here.
            if (screenActive.current) Alert.alert("Couldn’t delete the entry", friendlyMessage(err));
          } finally {
            setDeleting(null);
          }
        },
      },
    ]);
  }

  return (
    <ProfilePage>
      <OfflineBanner />
      {loaded === null ? (
        loadError ? (
          <LoadError what="your weight" message={loadError} onRetry={() => void load(range)} />
        ) : (
          <Skeleton height={260} radius={16} />
        )
      ) : (
        <FormCard title="Body weight">
          <ChipRow>
            {PROGRESS_RANGES.map((r) => (
              <Chip
                key={r.value}
                label={r.label}
                selected={range === r.value}
                onPress={() => pickRange(r.value)}
              />
            ))}
          </ChipRow>
          {entries === null ? (
            !loadError && <Skeleton height={200} radius={12} />
          ) : shown.length === 0 ? (
            <Hint>
              {range === "all"
                ? "Log your weight below, or sync it from Apple Health, to see it here."
                : `Nothing in ${period}. Try All.`}
            </Hint>
          ) : shown.length === 1 ? (
            <Hint>
              {range === "all"
                ? `One day so far: ${points[0].line} ${unit}. Log it again to see a trend.`
                : `One day in ${period}: ${points[0].line} ${unit}. Log it again to see a trend, or try All.`}
            </Hint>
          ) : (
            <>
              <ProgressChart
                data={points}
                showYear={range === "all"}
                label={`Body weight over ${period}, from ${points[0].line} to ${points[points.length - 1].line} ${unit}`}
              />
              {change !== null && (
                <Text style={[typography.body, { color: colors.textSecondary }]}>
                  Weight {changeWords(change, unit)} over {period}.
                </Text>
              )}
            </>
          )}
          {loadError && (
            <>
              <Text style={[typography.body, { color: colors.status.error }]}>
                {entries === null ? `Couldn’t load ${period}.` : "Couldn’t refresh."} {loadError}
              </Text>
              <TextButton label="Try again" onPress={() => void load(range)} />
            </>
          )}
        </FormCard>
      )}

      <FormCard title="Log weight">
        {/* returnKeyType "done": the iOS number pad has no Done key and covers Save, so React Native
            adds its own Done bar above it. Not InputAccessoryView: in the New Architecture its bar
            can stay missing for the rest of the session after the screen is closed mid-keyboard. */}
        <Field
          label={`Weight (${unit})`}
          value={form.weight}
          onChangeText={(weight) => setForm((f) => ({ ...f, weight }))}
          keyboardType="decimal-pad"
          placeholder="0"
          accessibilityLabel={`Weight in ${unit}`}
          returnKeyType="done"
        />
        <Field
          label="Date (YYYY-MM-DD)"
          value={form.date ?? today}
          onChangeText={(date) => setForm((f) => ({ ...f, date }))}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
          accessibilityLabel="Date, as year, month and day"
          returnKeyType="done"
        />
        <FormMessage error={formError} />
        <PrimaryButton label="Save weight" onPress={() => void save()} busy={saving} />
      </FormCard>

      {listed.length > 0 && (
        <FormCard title="Entries">
          {listed.slice(0, listLimit).map((e) => {
            const manual = e.data_source === "manual";
            return (
              <View key={e.id} style={styles.row}>
                <View style={styles.flex}>
                  <Text style={[typography.bodyLarge, { color: textColor }]}>
                    {formatWeight(entryKg(e), unit)}
                  </Text>
                  <Text style={[typography.body, { color: colors.textSecondary }]}>
                    {formatSessionDay(e.date)} · {manual ? "Logged here" : "Apple Health"}
                  </Text>
                </View>
                {manual && (
                  <IconButton
                    icon="trash"
                    destructive
                    accessibilityLabel={`Delete ${formatWeight(entryKg(e), unit)}, ${formatSessionDay(e.date)}`}
                    onPress={() => confirmDelete(e)}
                    disabled={deleting !== null}
                  />
                )}
              </View>
            );
          })}
          {listed.length > listLimit && (
            <TextButton label="Show more" onPress={() => setListLimit((n) => n + LIST_PAGE)} />
          )}
          {range !== "all" && <Hint>Showing {period}. Pick All above for older entries.</Hint>}
          {listed.some((e) => e.data_source !== "manual") && (
            <Hint>Apple Health entries are managed in the Health app.</Hint>
          )}
        </FormCard>
      )}
    </ProfilePage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1 },
});

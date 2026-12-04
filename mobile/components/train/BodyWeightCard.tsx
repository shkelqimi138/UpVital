// The "Body weight" row at the top of Train → Progress: latest weight and the change over the last
// 3 months. Opens the body-weight screen (app/train/weight.tsx).
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { getWeightEntries, getWeightHistory } from "../../lib/api/weight";
import {
  RANGE_DAYS,
  entryKg,
  weightChange,
  weightDays,
  weightDaysInRange,
  weightSummaryLine,
  type WeightDay,
  type WeightSummary,
} from "../../lib/train/body-weight";
import { formatWeight, localSessionDate } from "../../lib/train/session-format";
import type { WeightUnit } from "../../lib/units";
import { SettingsGroup, SettingsRow } from "../ui/SettingsGroup";

/** What the row has loaded, in kg: the latest weight and the last 3 months' days. */
type Loaded = { latestKg: number | null; days: WeightDay[] };

/** `refreshKey`: the Train tab bumps it on pull to refresh, so the row reloads with the rest. */
export function BodyWeightCard({ unit, refreshKey }: { unit: WeightUnit; refreshKey: number }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const version = ++request.current;
    try {
      let recent = await getWeightHistory(RANGE_DAYS["3m"]);
      // Nothing in 3 months: still show the latest weight ever logged.
      if (recent.length === 0) recent = (await getWeightEntries()).slice(0, 1);
      if (version !== request.current) return;
      setLoaded({
        latestKg: recent.length > 0 ? entryKg(recent[0]) : null,
        days: weightDaysInRange(weightDays(recent), "3m", localSessionDate(new Date())),
      });
    } catch {
      // Keeps what it showed before. The row still opens the screen, which shows the error with
      // Try again.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Only on a new refreshKey, not on mount (focus has just loaded it).
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastRefresh.current) return;
    lastRefresh.current = refreshKey;
    void load();
  }, [refreshKey, load]);

  // Worked out here, so a change of unit shows at once, without reloading.
  const summary: WeightSummary = loaded && {
    latestKg: loaded.latestKg,
    change: weightChange(loaded.days, unit),
  };

  return (
    <SettingsGroup inset={false}>
      <SettingsRow
        title="Body weight"
        subtitle={weightSummaryLine(summary, unit)}
        value={summary?.latestKg != null ? formatWeight(summary.latestKg, unit) : undefined}
        accessibilityHint="Opens your body weight: chart, log and entries."
        onPress={() => router.push("/train/weight")}
      />
    </SettingsGroup>
  );
}

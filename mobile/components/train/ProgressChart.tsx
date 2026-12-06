// The line chart for progress over time: estimated 1-rep max on the exercise screen (logged workouts
// on the line, PRs entered by hand as rings off it) and body weight (Train → Progress → Body weight).
import { matchFont } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { CartesianChart, Line, Scatter } from "victory-native";
import { brand, useTheme } from "../../lib/theme";
import { DAY_MS } from "../../lib/train/progress";

/** One chart day, placed by its calendar-day number so gaps between days show. `line` points are
 *  joined; `ring` points are drawn as rings, not joined. */
export type TrendPoint = { day: number; date: string; line: number | null; ring: number | null };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDay(day: number, showYear: boolean): string {
  if (!Number.isInteger(day)) return "";
  const d = new Date(day * DAY_MS);
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return showYear ? `${date} ${d.getUTCFullYear()}` : date;
}

export function ProgressChart({
  data,
  label,
  showYear = false,
}: {
  data: TrendPoint[];
  label: string;
  showYear?: boolean;
}) {
  const { subtleColor } = useTheme();
  const font = useMemo(
    () =>
      Platform.OS === "web"
        ? null
        : matchFont({ fontFamily: Platform.OS === "ios" ? "Helvetica" : "sans-serif", fontSize: 11 }),
    [],
  );
  const values = data.flatMap((p) => [p.line, p.ring]).filter((v): v is number => v !== null);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Some room above and below the line, so a flat stretch doesn't sit on the edge.
  const pad = Math.max((high - low) * 0.15, 2.5);
  // Ticks can land in the side padding, before the first day or after the last; leave those blank
  // so the axis never names a day with no data.
  const firstDay = Math.min(...data.map((p) => p.day));
  const lastDay = Math.max(...data.map((p) => p.day));

  return (
    <View style={styles.wrap} accessible accessibilityLabel={label}>
      <CartesianChart
        data={data}
        xKey="day"
        yKeys={["line", "ring"]}
        padding={{ left: 4, bottom: 4, right: 12, top: 8 }}
        domain={{ y: [Math.max(0, low - pad), high + pad] }}
        domainPadding={{ left: 8, right: 8 }}
        xAxis={
          font
            ? {
                font,
                tickCount: Math.min(showYear ? 3 : 4, data.length),
                labelColor: subtleColor,
                formatXLabel: (day: number) =>
                  day < firstDay || day > lastDay ? "" : shortDay(day, showYear),
              }
            : undefined
        }
        yAxis={font ? [{ font, tickCount: 4, labelColor: subtleColor }] : undefined}
      >
        {({ points }) => (
          <>
            <Line points={points.line} color={brand.green} strokeWidth={2} connectMissingData />
            <Scatter points={points.line} radius={3} color={brand.green} />
            <Scatter points={points.ring} radius={4} color={brand.green} style="stroke" strokeWidth={2} />
          </>
        )}
      </CartesianChart>
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { height: 200 } });

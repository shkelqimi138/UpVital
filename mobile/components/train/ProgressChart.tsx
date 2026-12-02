// The estimated 1-rep max line chart on the exercise screen (Train → exercise → Progress). Logged
// workouts are joined by the line; PRs entered by hand are rings off the line.
import { matchFont } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { CartesianChart, Line, Scatter } from "victory-native";
import { brand, useTheme } from "../../lib/theme";
import { dayFromYmd, type ChartPoint } from "../../lib/train/progress";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDay(ymd: string | undefined): string {
  if (!ymd) return "";
  const d = dayFromYmd(ymd);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function ProgressChart({ data, label }: { data: ChartPoint[]; label: string }) {
  const { subtleColor } = useTheme();
  const font = useMemo(
    () =>
      Platform.OS === "web"
        ? null
        : matchFont({ fontFamily: Platform.OS === "ios" ? "Helvetica" : "sans-serif", fontSize: 11 }),
    [],
  );
  const values = data.flatMap((p) => [p.e1rm, p.byHand]).filter((v): v is number => v !== null);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Some room above and below the line, so a flat stretch doesn't sit on the edge.
  const pad = Math.max((high - low) * 0.15, 2.5);

  return (
    <View style={styles.wrap} accessible accessibilityLabel={label}>
      <CartesianChart
        data={data}
        xKey="index"
        yKeys={["e1rm", "byHand"]}
        padding={{ left: 4, bottom: 4, right: 12, top: 8 }}
        domain={{ y: [Math.max(0, low - pad), high + pad] }}
        domainPadding={{ left: 8, right: 8 }}
        xAxis={
          font
            ? {
                font,
                tickCount: Math.min(4, data.length),
                labelColor: subtleColor,
                formatXLabel: (i) => shortDay(data[Math.round(i)]?.date),
              }
            : undefined
        }
        yAxis={font ? [{ font, tickCount: 4, labelColor: subtleColor }] : undefined}
      >
        {({ points }) => (
          <>
            <Line points={points.e1rm} color={brand.green} strokeWidth={2} connectMissingData />
            <Scatter points={points.e1rm} radius={3} color={brand.green} />
            <Scatter points={points.byHand} radius={4} color={brand.green} style="stroke" strokeWidth={2} />
          </>
        )}
      </CartesianChart>
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { height: 200 } });

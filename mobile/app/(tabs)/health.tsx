// Health tab: everything from Apple Health. Two sections behind a switcher — Metrics (the tracked
// health metrics) and Activity (Day Strain, hourly effort, Apple Health workouts), which was its own
// tab until the gym tracker's Train tab took that slot.
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { AccountGate } from "../../components/auth/AccountGate";
import { ActivityOverview } from "../../components/health/ActivityOverview";
import { HealthConnection } from "../../components/health/HealthConnection";
import { HealthMetrics } from "../../components/health/HealthMetrics";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useAuth } from "../../lib/auth/auth-context";
import { spacing, typography, useTheme } from "../../lib/theme";

type Section = "metrics" | "activity";

const SECTIONS: { value: Section; label: string }[] = [
  { value: "metrics", label: "Metrics" },
  { value: "activity", label: "Activity" },
];

export default function HealthScreen() {
  const { isGuest, session } = useAuth();
  if (isGuest) {
    return (
      <AccountGate
        title="Health"
        icon="heart"
        message="Connect Apple Health to see your sleep, heart rate, steps and daily scores. Your workouts stay with you."
      />
    );
  }
  return <HealthSections userId={session?.user.id} />;
}

function HealthSections({ userId }: { userId?: string }) {
  const { textColor } = useTheme();
  const [section, setSection] = useState<Section>("metrics");
  // A section is mounted the first time it's shown and then kept (just hidden), so switching back
  // keeps its data, scroll position and own controls instead of reloading everything.
  const [opened, setOpened] = useState<Record<Section, boolean>>({ metrics: true, activity: false });

  function choose(next: Section) {
    setSection(next);
    setOpened((o) => (o[next] ? o : { ...o, [next]: true }));
  }

  const title = <Text style={[typography.screenTitle, { color: textColor }]}>Health</Text>;
  const switcher = (
    <View style={styles.switcher}>
      <SegmentedControl options={SECTIONS} value={section} onChange={choose} />
    </View>
  );

  return (
    <View style={styles.fill}>
      {opened.metrics && (
        <View style={[styles.fill, section !== "metrics" && styles.hidden]}>
          <HealthMetrics
            key={userId}
            userId={userId}
            title={title}
            switcher={
              <>
                {switcher}
                {Platform.OS === "ios" && userId && <HealthConnection userId={userId} />}
              </>
            }
          />
        </View>
      )}
      {opened.activity && (
        <View style={[styles.fill, section !== "activity" && styles.hidden]}>
          <ActivityOverview title={title} switcher={switcher} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: "none" },
  switcher: { marginBottom: spacing.md },
});

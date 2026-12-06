// "Back up your workouts" card for guests: on Profile (always) and on Today (once, after a few saved
// workouts, with "Not now"). Opens sign-up or login (app/(auth), a sheet for guests).
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { brand, radius, spacing, typography, useTheme } from "../../lib/theme";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";

export function BackupCard({ onDismiss }: { onDismiss?: () => void }) {
  const router = useRouter();
  const { colors, textColor } = useTheme();

  return (
    <Card>
      <View style={styles.header}>
        <Icon name="shield" size={20} color={brand.green} />
        <Text style={[typography.bodyLarge, styles.title, { color: textColor }]}>Back up your workouts</Text>
      </View>
      <Text style={[typography.body, { color: colors.textSecondary }]}>
        Sign up so your workouts and PRs stay safe if you delete the app or change phones.
      </Text>
      <Pressable
        style={[styles.primary, { backgroundColor: brand.greenDeep }]}
        onPress={() => router.push("/(auth)/signup")}
        accessibilityRole="button"
      >
        <Text style={[typography.bodyLarge, styles.primaryText]}>Sign up</Text>
      </Pressable>
      <View style={styles.links}>
        <Pressable onPress={() => router.push("/(auth)")} accessibilityRole="button" hitSlop={8}>
          <Text style={[typography.body, styles.link, { color: colors.link }]}>I have an account</Text>
        </Pressable>
        {onDismiss && (
          <Pressable onPress={onDismiss} accessibilityRole="button" hitSlop={8}>
            <Text style={[typography.body, styles.link, { color: colors.textSecondary }]}>Not now</Text>
          </Pressable>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.xs },
  title: { fontWeight: "700" },
  primary: { borderRadius: radius.md, paddingVertical: 12, alignItems: "center", marginTop: spacing.md },
  primaryText: { color: "#FFFFFF", fontWeight: "600" },
  links: { flexDirection: "row", justifyContent: "space-between", marginTop: spacing.md },
  link: { fontWeight: "600" },
});

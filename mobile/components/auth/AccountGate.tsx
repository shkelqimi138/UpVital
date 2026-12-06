// Full-screen "Log in or sign up to continue" shown to guests on the Health and Coach tabs, which need
// a real account. Opens the sign-up and login screens (app/(auth), shown as a sheet for guests).
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brand, layout, radius, spacing, typography, useTheme } from "../../lib/theme";
import { Icon, type IconName } from "../ui/Icon";

export function AccountGate({ title, icon, message }: { title: string; icon: IconName; message: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, textColor } = useTheme();

  return (
    <View
      style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top + spacing.sm }]}
    >
      <Text style={[typography.screenTitle, { color: textColor }]} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.center}>
        <View style={[styles.iconTile, { backgroundColor: colors.pill }]}>
          <Icon name={icon} size={32} color={brand.green} />
        </View>
        <Text style={[typography.bodyLarge, styles.heading, { color: textColor }]}>
          Log in or sign up to continue
        </Text>
        <Text style={[typography.body, styles.message, { color: colors.textSecondary }]}>{message}</Text>
        <Pressable
          style={[styles.primary, { backgroundColor: brand.greenDeep }]}
          onPress={() => router.push("/(auth)/signup")}
          accessibilityRole="button"
        >
          <Text style={[typography.bodyLarge, styles.primaryText]}>Sign up</Text>
        </Pressable>
        <Pressable
          style={styles.secondary}
          onPress={() => router.push("/(auth)")}
          accessibilityRole="button"
          hitSlop={8}
        >
          <Text style={[typography.bodyLarge, styles.secondaryText, { color: colors.link }]}>Log in</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: layout.screenPadding },
  center: { flex: 1, justifyContent: "center", alignItems: "center", gap: spacing.md, paddingBottom: 80 },
  iconTile: { width: 64, height: 64, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  heading: { fontWeight: "700", textAlign: "center" },
  message: { textAlign: "center", maxWidth: 320 },
  primary: {
    alignSelf: "stretch",
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  primaryText: { color: "#FFFFFF", fontWeight: "600" },
  secondary: { paddingVertical: spacing.sm },
  secondaryText: { fontWeight: "600" },
});

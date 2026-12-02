// Train → ready-made templates: the built-in starters (Chest + Triceps, Back + Biceps, …).
// Adding one copies it into your templates and opens it, so you can rename it, give it a day
// and adjust the exercises.
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { FormMessage, Hint, ProfilePage } from "../../components/profile/form";
import { Card } from "../../components/ui/Card";
import { LoadError } from "../../components/ui/LoadError";
import { Skeleton } from "../../components/ui/Skeleton";
import { useAnnouncedState, useScreenActiveRef } from "../../lib/hooks/announce";
import { friendlyMessage } from "../../lib/api/client";
import { copyTemplate, getTemplates, type Template } from "../../lib/api/templates";
import { brand, spacing, typography, useTheme } from "../../lib/theme";
import { templateSummary } from "../../lib/train/template-form";

export default function StartersScreen() {
  const router = useRouter();
  const { colors, textColor, shadows } = useTheme();
  const screenActive = useScreenActiveRef();
  const [starters, setStarters] = useState<Template[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useAnnouncedState(screenActive);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setStarters((await getTemplates()).starters);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(starter: Template) {
    setError(null);
    setAdding(starter.id);
    try {
      const id = await copyTemplate(starter.id);
      // Replace, so Back from the editor returns to Train rather than to this list.
      router.replace({ pathname: "/train/template/[id]", params: { id } });
    } catch (err) {
      setError(friendlyMessage(err));
      setAdding(null);
    }
  }

  return (
    <ProfilePage>
      <Hint>Pick one to add it to your templates. You can rename it and change the exercises after.</Hint>
      <FormMessage error={error} />
      {loadFailed ? (
        <LoadError what="the ready-made templates" onRetry={() => void load()} />
      ) : !starters ? (
        [0, 1, 2].map((i) => <Skeleton key={i} height={110} radius={20} />)
      ) : (
        starters.map((s) => (
          <Card key={s.id} style={[styles.card, shadows.card]}>
            <View style={styles.cardHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.bodyLarge, styles.bold, { color: textColor }]}>{s.name}</Text>
                <Text style={[typography.body, { color: colors.textSecondary }]}>
                  {[s.description, templateSummary(s)].filter(Boolean).join(" · ")}
                </Text>
              </View>
              <Pressable
                onPress={() => void add(s)}
                disabled={adding !== null}
                accessibilityRole="button"
                accessibilityLabel={`Add ${s.name} to my templates`}
                hitSlop={8}
                style={({ pressed }) => [styles.add, { borderColor: brand.green }, pressed && styles.pressed]}
              >
                {adding === s.id ? (
                  <ActivityIndicator color={brand.green} />
                ) : (
                  <Text style={[typography.body, styles.bold, { color: brand.green }]}>Add</Text>
                )}
              </Pressable>
            </View>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {s.exercises.map((e) => e.name).join(", ")}
            </Text>
          </Card>
        ))
      )}
    </ProfilePage>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  add: {
    minWidth: 64,
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  bold: { fontWeight: "700" },
  pressed: { opacity: 0.5 },
});

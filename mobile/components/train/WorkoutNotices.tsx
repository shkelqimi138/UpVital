// Workout log feedback shared by Today and Train, including pending saves and synced PRs.
import { useIsFocused } from "expo-router";
import { Children, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Animated, StyleSheet, Text, View } from "react-native";
import { announce } from "../../lib/hooks/announce";
import { usePreferences } from "../../lib/preferences";
import { brand, layout, spacing, typography, useTheme } from "../../lib/theme";
import { healthWorkoutIdForSave } from "../../lib/train/workout-outbox";
import { useWorkoutOutbox } from "../../lib/train/workout-sync";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";
import { NewPrSheet } from "./NewPrSheet";
import { PillButton } from "./ui";

export function WorkoutSyncNotice({ showPrs }: { showPrs: boolean }) {
  const { outbox, snapshot } = useWorkoutOutbox();
  const { colors, textColor } = useTheme();
  const { weight: unit } = usePreferences();
  const isFocused = useIsFocused();
  const { healthWorkoutNotice } = snapshot;
  useEffect(() => {
    if (!isFocused || !outbox || !healthWorkoutNotice) return;
    announce(healthWorkoutNotice.message);
    const timer = setTimeout(() => outbox.dismissHealthWorkoutNotice(healthWorkoutNotice), 10_000);
    return () => clearTimeout(timer);
  }, [isFocused, outbox, healthWorkoutNotice]);
  if (!outbox) return null;

  const entries = snapshot.entries.filter(({ save }) => save.clientId !== snapshot.foregroundId);
  const pending = entries.filter((entry) => !entry.error);
  const failed = entries.filter((entry) => entry.error);
  const reportStorageError = () => announce("Couldn’t update the workout on this phone.", isFocused);

  return (
    <>
      {healthWorkoutNotice && (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textSecondary }]}>
          {healthWorkoutNotice.message}
        </Text>
      )}
      {pending.length > 0 && (
        <Card style={styles.row} accessibilityLiveRegion="polite">
          <Icon name="stopwatch" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, styles.flex, { color: textColor }]}>
            {pending.length === 1
              ? `${pending[0].save.name} is waiting`
              : `${pending.length} workouts are waiting`}{" "}
            to sync.
          </Text>
        </Card>
      )}
      {failed.map(({ save, error }) => (
        <Card key={save.clientId} style={styles.failure}>
          <Text style={[typography.body, styles.bold, { color: textColor }]}>Couldn’t sync {save.name}</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>{error}</Text>
          <View style={styles.row}>
            {(save.kind === "session" || healthWorkoutIdForSave(save)) && (
              <PillButton
                label="Retry"
                accessibilityLabel={`Retry syncing ${save.name}`}
                onPress={() => void outbox.retry(save.clientId).catch(reportStorageError)}
              />
            )}
            <PillButton
              label="Remove"
              accessibilityLabel={`Remove ${save.name} from the queue`}
              onPress={() =>
                Alert.alert("Remove queued workout?", save.name, [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Remove",
                    style: "destructive",
                    onPress: () => void outbox.dismissFailure(save.clientId).catch(reportStorageError),
                  },
                ])
              }
            />
          </View>
        </Card>
      ))}
      <NewPrSheet
        prs={isFocused && showPrs ? (snapshot.celebrations[0] ?? []) : []}
        unit={unit}
        onClose={() => outbox.dismissCelebration()}
      />
    </>
  );
}

/** Height one floating notice takes, so screens can leave room to scroll past it. */
export const NOTICE_TOAST_SPACE = 76;

/** How long a notice takes to fade out. Taps during the fade are swallowed, so a late Undo
 *  doesn't land on the card underneath. */
const TOAST_FADE_MS = 400;

/** Floats short-lived Undo notices over the bottom of the screen, so the page doesn't jump when
 *  they come and go. Always render it after the ScrollView, with the notices as children (or
 *  none). When they go, the last ones fade out without taking taps. */
export function NoticeToasts({ children }: { children: ReactNode }) {
  const shown = Children.toArray(children).length > 0;
  const kept = useRef<ReactNode>(null);
  if (shown) kept.current = children;
  const opacity = useRef(new Animated.Value(1)).current;
  const [, setFaded] = useState(0);

  useEffect(() => {
    if (shown) {
      opacity.stopAnimation();
      opacity.setValue(1);
      return;
    }
    if (!kept.current) return;
    const fade = Animated.timing(opacity, { toValue: 0, duration: TOAST_FADE_MS, useNativeDriver: true });
    fade.start(({ finished }) => {
      if (!finished) return;
      kept.current = null;
      setFaded((n) => n + 1);
    });
    return () => fade.stop();
  }, [shown, opacity]);

  if (!shown && !kept.current) return null;
  return (
    <Animated.View
      // box-only while fading: the fading notice takes the tap and nothing happens.
      pointerEvents={shown ? "box-none" : "box-only"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[styles.toasts, { opacity }]}
    >
      {shown ? children : kept.current}
    </Animated.View>
  );
}

function UndoToast({
  icon,
  message,
  undoLabel,
  undoing,
  onUndo,
  children,
}: {
  icon: "checkmark" | "close";
  message: string;
  undoLabel: string;
  undoing: boolean;
  onUndo: () => void;
  children?: ReactNode;
}) {
  const { colors, shadows, textColor } = useTheme();
  const isFocused = useIsFocused();
  // iOS ignores accessibilityLiveRegion, so tell VoiceOver directly that Undo is available.
  useEffect(() => {
    if (isFocused) announce(`${message}. Undo available for 5 seconds.`, true);
    // Announce once per notice, not again when focus comes back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
  return (
    <Card
      // Its own lighter surface and a visible edge, so it doesn't read as part of the card below.
      style={[styles.row, styles.toast, shadows.card, { backgroundColor: colors.cardInset }]}
      accessibilityLiveRegion="polite"
    >
      <Icon name={icon} size={20} color={icon === "checkmark" ? brand.green : colors.textSecondary} />
      <Text style={[typography.body, styles.bold, styles.flex, { color: textColor }]} numberOfLines={2}>
        {message}
      </Text>
      <PillButton label="Undo" compact accessibilityLabel={undoLabel} onPress={onUndo} busy={undoing} />
      {children}
    </Card>
  );
}

export function LoggedNotice({
  name,
  undoing,
  onUndo,
  onEdit,
}: {
  name: string;
  undoing: boolean;
  onUndo: () => void;
  onEdit: () => void;
}) {
  return (
    <UndoToast
      icon="checkmark"
      message={`Logged ${name}`}
      undoLabel={`Undo logging ${name}`}
      undoing={undoing}
      onUndo={onUndo}
    >
      <PillButton
        label="Edit"
        compact
        accessibilityLabel={`Edit the ${name} workout`}
        onPress={onEdit}
        disabled={undoing}
      />
    </UndoToast>
  );
}

export function DismissedNotice({ label, onUndo }: { label: string; onUndo: () => void }) {
  return (
    <UndoToast
      icon="close"
      message={`Dismissed ${label}`}
      undoLabel={`Undo dismissing ${label}`}
      undoing={false}
      onUndo={onUndo}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  toast: { borderWidth: 1, borderColor: "rgba(255,255,255,0.22)" },
  toasts: {
    position: "absolute",
    left: layout.screenPadding,
    right: layout.screenPadding,
    bottom: spacing.md,
    gap: spacing.sm,
  },
  failure: { gap: spacing.sm },
  flex: { flex: 1 },
  bold: { fontWeight: "700" },
});

// Asks "Discard changes?" before a form screen with unsaved edits is left.
//
// Why a custom back button: on iOS the native-stack header back button and swipe-back dismiss the
// screen natively, before any JS `beforeRemove` listener can stop them — the prompt would appear
// over the previous screen. SDK 57's expo-router doesn't export the hook that would block the
// native dismissal (usePreventRemove), so the screen instead gets our own back button (which asks
// first) and swipe-back turned off while there are unsaved changes. Put `screenOptions` on the
// screen's <Stack.Screen>, and call `leave()` (not router.back()) after a successful save.
import { useRouter } from "expo-router";
import { useCallback, useMemo, useRef } from "react";
import { Alert, Keyboard, Pressable, StyleSheet } from "react-native";
import { Icon } from "../../components/ui/Icon";
import { useTheme } from "../theme";

function BackButton({ onPress }: { onPress: () => void }) {
  const { textColor } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Back"
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon name="chevronLeft" size={26} color={textColor} />
    </Pressable>
  );
}

export function useConfirmDiscard(dirty: boolean) {
  const router = useRouter();
  const leavingRef = useRef(false);

  const leave = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    router.back();
  }, [router]);

  const requestLeave = useCallback(() => {
    Keyboard.dismiss();
    if (!dirty) {
      leave();
      return;
    }
    Alert.alert("Discard changes?", "You have changes that aren’t saved yet.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: leave },
    ]);
  }, [dirty, leave]);

  const screenOptions = useMemo(
    () => ({
      headerLeft: () => <BackButton onPress={requestLeave} />,
      // A native swipe can't be stopped to ask, so it's off while there's something to lose.
      gestureEnabled: !dirty,
    }),
    [requestLeave, dirty],
  );

  return { leave, screenOptions };
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.5 },
});

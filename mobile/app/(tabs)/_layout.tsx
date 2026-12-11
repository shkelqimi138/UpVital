// Expo Router bottom-tab layout defining the app's main tabs
import { Tabs } from "expo-router";
import { useEffect, useRef } from "react";
import { useAuth } from "../../lib/auth/auth-context";
import { AppState, Platform } from "react-native";
import { Icon } from "../../components/ui/Icon";
import { setHealthBackgroundSyncEnabled } from "../../lib/health/background-task";
import {
  isConnected,
  startHealthChangeObserver,
  subscribeToHealthConnectionChanges,
  syncNow,
} from "../../lib/health/sync";
import { syncDeviceTimezone } from "../../lib/api/profile";
import { registerForPushNotifications } from "../../lib/push";
import { brand, spacing, tabBar, typography, useTheme } from "../../lib/theme";

export default function TabsLayout() {
  const appState = useRef(AppState.currentState);
  const { colors } = useTheme();
  // Guests have no Apple Health connection or daily insight push (the server refuses both).
  const { isGuest, session } = useAuth();
  const userId = session?.user.id;

  useEffect(() => {
    syncDeviceTimezone().catch(() => {});
    if (!isGuest) registerForPushNotifications().catch(() => {});
  }, [isGuest]);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    if (isGuest || !userId) {
      setHealthBackgroundSyncEnabled(false);
      return;
    }

    syncNow().catch(() => {});
    let revision = 0;
    let observing: boolean | undefined;
    let stopObserver: (() => void) | undefined;
    async function updateObservation() {
      const check = ++revision;
      const connected = await isConnected(userId);
      if (check !== revision || connected === observing) return;
      observing = connected;
      setHealthBackgroundSyncEnabled(connected);
      stopObserver?.();
      stopObserver = connected ? startHealthChangeObserver() : undefined;
    }
    const update = () => void updateObservation().catch(() => {});
    const unsubscribe = subscribeToHealthConnectionChanges(update);
    update();

    const subscription = AppState.addEventListener("change", (nextState) => {
      if (appState.current !== "active" && nextState === "active") {
        syncNow().catch(() => {});
      }
      appState.current = nextState;
    });

    return () => {
      revision++;
      unsubscribe();
      subscription.remove();
      setHealthBackgroundSyncEnabled(false);
      stopObserver?.();
    };
  }, [isGuest, userId]);

  // Five tabs: Today / Train / Health / Coach / Profile. Train (the gym tracker) took Activity's
  // slot; Activity's content now lives in the Health tab behind its Metrics / Activity switcher.
  return (
    // Keyed by user: a login from the guest sheet remounts the tabs, so nothing from the guest
    // (e.g. its templates on Today) stays on screen or can be saved to the new account. Only the
    // tabs: remounting the whole stack would break a password-reset link mid-exchange.
    <Tabs
      key={session?.user.id}
      screenOptions={{
        tabBarActiveTintColor: brand.green,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarLabelStyle: typography.tabLabel,
        tabBarStyle: {
          height: tabBar.height,
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          paddingTop: spacing.sm,
        },
        // Every screen in the handoff renders its own large title, so the stack header
        // would show the name twice.
        headerShown: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Today",
          tabBarIcon: ({ color }) => <Icon name="home" size={tabBar.iconSize} color={color} />,
        }}
      />
      <Tabs.Screen
        name="train"
        options={{
          title: "Train",
          tabBarIcon: ({ color }) => <Icon name="dumbbell" size={tabBar.iconSize} color={color} />,
        }}
      />
      <Tabs.Screen
        name="health"
        options={{
          title: "Health",
          tabBarIcon: ({ color }) => <Icon name="health" size={tabBar.iconSize} color={color} />,
        }}
      />
      <Tabs.Screen
        name="insight"
        options={{
          title: "Coach",
          tabBarIcon: ({ color }) => <Icon name="coach" size={tabBar.iconSize} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Profile",
          tabBarIcon: ({ color }) => <Icon name="profile" size={tabBar.iconSize} color={color} />,
        }}
      />
    </Tabs>
  );
}

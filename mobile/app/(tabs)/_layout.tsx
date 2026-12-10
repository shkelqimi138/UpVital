// Expo Router bottom-tab layout defining the app's main tabs
import { Tabs } from "expo-router";
import { useEffect, useRef } from "react";
import { useAuth } from "../../lib/auth/auth-context";
import { AppState, Platform } from "react-native";
import { Icon } from "../../components/ui/Icon";
import { registerHealthBackgroundTask } from "../../lib/health/background-task";
import {
  enableHealthBackgroundDelivery,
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
    if (Platform.OS !== "ios" || isGuest || !userId) return;

    syncNow().catch(() => {});
    let active = true;
    let stopObserver: (() => void) | undefined;
    async function updateObservation() {
      const connected = await isConnected(userId);
      if (!active) return;
      if (!connected) {
        stopObserver?.();
        stopObserver = undefined;
      } else if (!stopObserver) {
        registerHealthBackgroundTask().catch(() => {});
        enableHealthBackgroundDelivery().catch(() => {});
        stopObserver = startHealthChangeObserver();
      }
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
      active = false;
      unsubscribe();
      subscription.remove();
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

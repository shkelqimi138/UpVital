// Root layout: providers, welcome gate, auth-protected routes and app-wide setup
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { DarkTheme, Stack, ThemeProvider, useRootNavigationState, useRouter, useSegments } from "expo-router";
import * as Notifications from "expo-notifications";
import { LogBox } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useEffect, useState } from "react";
import { WelcomeScreen } from "../components/auth/WelcomeScreen";
import { AuthProvider, useAuth } from "../lib/auth/auth-context";
import { loadPreferences } from "../lib/preferences";
import { isSetupDone } from "../lib/setup/setup-state";
import { useWorkoutOutboxSync } from "../lib/train/workout-sync";

// victory-native@41 still builds its chart line with the deprecated mutable
// Skia `SkPath.addPath()` (in useLinePath) — a dev-only LogBox warning we can't
// fix from our side. Ignore just this string so it stops spamming the dev overlay;
// remove once victory-native migrates to PathBuilder. (Our own Skia paths already use
// the new API — see RingGauge.tsx.)
LogBox.ignoreLogs([/SkPath\.addPath\(\) is deprecated/]);

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function RootLayoutNav() {
  const { session, loading, signedIn, isGuest } = useAuth();
  const router = useRouter();
  const [route] = useSegments();
  const navigationKey = useRootNavigationState()?.key;
  // Intro/welcome gate: shows on every cold start (full + Continue on first launch,
  // brief auto-splash after), then reveals the normal auth/tabs stack.
  const [welcomeDone, setWelcomeDone] = useState(false);

  // Units are kept per account on this device: load the signed-in user's (defaults when signed
  // out) whenever the session changes. The welcome screen covers the first load.
  const userId = signedIn ? (session?.user.id ?? null) : null;
  useWorkoutOutboxSync(userId, session?.access_token);
  useEffect(() => {
    if (!loading) void loadPreferences(userId);
  }, [loading, userId]);

  // The index handles normal startup. Recheck the persisted marker on app routes, including
  // deep links and the transition from setup to Today after Finish writes it.
  useEffect(() => {
    if (!welcomeDone || loading || !navigationKey || !signedIn || !route) return;
    if (["(auth)", "reset-password", "confirmed", "setup"].includes(route)) return;

    let active = true;
    void isSetupDone().then((done) => {
      if (active && !done) router.replace("/setup");
    });
    return () => {
      active = false;
    };
  }, [loading, navigationKey, route, router, signedIn, userId, welcomeDone]);

  if (!welcomeDone) {
    return <WelcomeScreen onDone={() => setWelcomeDone(true)} />;
  }

  if (loading) {
    return null;
  }

  return (
    // Keyed by user: a login or logout remounts every screen, so nothing from the previous
    // account (e.g. a guest's templates on Today) stays on screen or can be saved to the new one.
    <Stack key={session?.user.id ?? "signed-out"} screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="setup/index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="profile/data-privacy"
          options={{ headerShown: true, title: "Data & privacy", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/units"
          options={{ headerShown: true, title: "Units", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/personal-info"
          options={{ headerShown: true, title: "Personal info", headerBackButtonDisplayMode: "minimal" }}
        />
        {/* Train tab (gym tracker) screens. The editor and exercise screens set their own title. */}
        <Stack.Screen
          name="train/starters"
          options={{
            headerShown: true,
            title: "Ready-made templates",
            headerBackButtonDisplayMode: "minimal",
          }}
        />
        <Stack.Screen
          name="train/template/[id]"
          options={{ headerShown: true, title: "Template", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="train/exercise/[id]"
          options={{ headerShown: true, title: "Exercise", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="train/record/new"
          options={{ headerShown: true, title: "Add a PR", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="train/weight"
          options={{ headerShown: true, title: "Body weight", headerBackButtonDisplayMode: "minimal" }}
        />
        {/* Logging: the live workout (Start) and a saved / manually logged workout. */}
        <Stack.Screen
          name="train/session/live"
          options={{ headerShown: true, title: "Workout", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="train/session/[id]"
          options={{ headerShown: true, title: "Workout", headerBackButtonDisplayMode: "minimal" }}
        />
      </Stack.Protected>
      {/* Login / sign-up: a sheet over the app for guests (opened from Health, Coach and Profile;
          swipe down to close), the whole screen for signed-out users. A real login
          removes it. */}
      <Stack.Protected guard={!signedIn || isGuest}>
        <Stack.Screen name="(auth)" options={{ presentation: isGuest ? "modal" : "card" }} />
      </Stack.Protected>
      <Stack.Screen name="reset-password" />
      <Stack.Screen name="confirmed" />
      <Stack.Protected guard={signedIn && !isGuest}>
        <Stack.Screen
          name="profile/password"
          options={{ headerShown: true, title: "Password", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/email"
          options={{ headerShown: true, title: "Email", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/apple-health"
          options={{ headerShown: true, title: "Apple Health", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/insight-time"
          options={{ headerShown: true, title: "Daily insight time", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/goals"
          options={{ headerShown: true, title: "Goals", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="profile/caffeine-log"
          options={{ headerShown: true, title: "Caffeine log", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="health-trends"
          options={{ headerShown: true, title: "Trends", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="coach-chat"
          options={{ headerShown: true, title: "Coach", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen
          name="workouts/[id]"
          options={{ headerShown: true, title: "Workout", headerBackButtonDisplayMode: "minimal" }}
        />
        <Stack.Screen name="recovery-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="metric-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="sleep-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="stress-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="body-fat-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="biological-age-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="caffeine-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="air-quality-detail" options={{ presentation: "transparentModal" }} />
        <Stack.Screen name="share-insights" options={{ presentation: "transparentModal" }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={DarkTheme}>
        <BottomSheetModalProvider>
          <AuthProvider>
            <RootLayoutNav />
          </AuthProvider>
        </BottomSheetModalProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

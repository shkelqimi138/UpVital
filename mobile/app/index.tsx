// Root entry point: starts a guest session when needed and opens first-launch setup or Today.
import { Redirect, useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useState } from "react";
import { GuestStart } from "../components/auth/GuestStart";
import { useAuth } from "../lib/auth/auth-context";
import { isSetupDone } from "../lib/setup/setup-state";

export default function AppEntry() {
  const { session, signedIn } = useAuth();
  const focused = useIsFocused();
  const [setupDone, setSetupDone] = useState<boolean | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let active = true;
      void isSetupDone().then((done) => {
        if (active) setSetupDone(done);
      });
      return () => {
        active = false;
        setSetupDone(null);
      };
    }, [signedIn]),
  );

  // The stack may keep this screen behind an auth or recovery route.
  if (!focused) return null;
  if (!session) return <GuestStart />;
  if (!signedIn) return <Redirect href="/(auth)" />;
  if (setupDone === null) return null;
  return <Redirect href={setupDone ? "/(tabs)" : "/setup"} />;
}

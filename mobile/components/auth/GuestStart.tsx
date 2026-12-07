// Shown when the app has no session (first launch, or after logging out): silently creates the hidden
// guest account (a Supabase anonymous sign-in) so workouts can be logged without signing up. Only stays
// on screen when that fails, e.g. no internet on the very first launch. Used by app/index.tsx.
import { Link } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { authErrorMessage } from "../../lib/auth/auth-errors";
import { getCaptchaToken } from "../../lib/auth/captcha";
import { supabase } from "../../lib/auth/supabase";
import { ScreenBackground } from "../ui/ScreenBackground";
import { Captcha, CAPTCHA_ENABLED, type CaptchaHandle } from "./Captcha";

// Force-dark over the hero image, matching the welcome and auth screens.
const TEXT = "#FFFFFF";
const SUBTLE = "rgba(255,255,255,0.72)";
const GREEN = "#12854A";

/** With no internet the captcha never loads; after this long, show "Try again" instead of the spinner. */
const LOAD_TIMEOUT_MS = 15000;

export function GuestStart() {
  const captchaRef = useRef<CaptchaHandle>(null);
  const mounted = useRef(true);
  const started = useRef(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Reload even if the old widget had previously reported ready: iOS can kill its WebView.
  const captchaGeneration = useRef(0);
  const [captchaKey, setCaptchaKey] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = useCallback(async () => {
    if (started.current || inFlight.current) return;
    started.current = true;
    inFlight.current = true;
    setError(null);
    try {
      // A saved login whose refresh failed (e.g. Supabase briefly unreachable) is still on the
      // phone. Retry it, and never create a new guest over it: that would cut off its workouts.
      const { data: saved, error: restoreError } = await supabase.auth.getSession();
      if (restoreError) throw restoreError;
      if (saved.session) return; // restored: onAuthStateChange publishes it
      const captchaToken = await getCaptchaToken(captchaRef);
      if (!mounted.current) return;
      const { error: signInError } = await supabase.auth.signInAnonymously({ options: { captchaToken } });
      if (signInError) throw signInError;
      // Success: onAuthStateChange publishes the session and the entry screen opens the app.
    } catch (err) {
      if (mounted.current) setError(authErrorMessage(err));
    } finally {
      inFlight.current = false;
    }
  }, []);

  // Without a captcha there's nothing to wait for; with one, start once the widget has loaded.
  useEffect(() => {
    if (!CAPTCHA_ENABLED) void start();
  }, [start]);

  // The captcha hasn't loaded in time (usually no internet on the very first launch).
  useEffect(() => {
    if (!CAPTCHA_ENABLED || started.current) return;
    const timer = setTimeout(() => {
      if (!started.current && captchaKey === captchaGeneration.current) {
        setError("Check your internet connection and try again.");
      }
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [captchaKey]);

  function retry() {
    if (inFlight.current) return;
    started.current = false;
    if (CAPTCHA_ENABLED) {
      setError(null);
      setCaptchaKey(++captchaGeneration.current);
    } else {
      void start();
    }
  }

  return (
    <ScreenBackground source={require("../../assets/bg-auth.png")} scrim={0.4}>
      <View style={styles.container}>
        {error ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              Couldn't get started
            </Text>
            <Text style={styles.body} accessibilityLiveRegion="polite">
              {error}
            </Text>
            <Pressable style={styles.button} onPress={retry} accessibilityRole="button">
              <Text style={styles.buttonText}>Try again</Text>
            </Pressable>
            <Link href="/(auth)" style={styles.loginLink}>
              Log in
            </Link>
          </>
        ) : (
          <>
            <ActivityIndicator color={TEXT} />
            <Text style={styles.body}>Getting things ready…</Text>
          </>
        )}
        {/* Usually invisible; shows a challenge here only if Cloudflare asks for one. */}
        <Captcha
          key={captchaKey}
          ref={captchaRef}
          onReady={() => {
            if (captchaKey === captchaGeneration.current) void start();
          }}
        />
      </View>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center", padding: 32, gap: 16 },
  title: { color: TEXT, fontSize: 22, fontWeight: "700", textAlign: "center" },
  body: { color: SUBTLE, fontSize: 16, lineHeight: 22, textAlign: "center" },
  button: {
    backgroundColor: GREEN,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 32,
    marginTop: 8,
  },
  buttonText: { color: TEXT, fontSize: 17, fontWeight: "600" },
  loginLink: { color: TEXT, fontSize: 16, fontWeight: "600", padding: 8 },
});

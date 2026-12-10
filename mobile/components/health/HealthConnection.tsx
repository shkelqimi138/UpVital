// Connect controls and personal-data review at the top of Health → Metrics.
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { friendlyMessage } from "../../lib/api/client";
import { getProfile, updateProfile } from "../../lib/api/profile";
import { healthAdapter } from "../../lib/health";
import { connectAppleHealth, isConnected, type HistoryChoice } from "../../lib/health/sync";
import { spacing } from "../../lib/theme";
import { FormMessage, PrimaryButton } from "../profile/form";
import { HealthPermissionModal } from "../ui/HealthPermissionModal";
import { HealthReview } from "./HealthReview";

export function HealthConnection({ userId }: { userId: string }) {
  const [state, setState] = useState<{ connected: boolean; needsHeight: boolean } | null>(null);
  const [visible, setVisible] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiConsent, setAiConsent] = useState(false);
  const [permissionChange, setPermissionChange] = useState(0);
  const busy = useRef(false);

  const checkConnection = useCallback(async () => {
    const connected = await isConnected(userId);
    const needsHeight =
      connected && (await healthAdapter.needsHeightPermission?.().catch(() => false)) === true;
    return { connected, needsHeight };
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      checkConnection()
        .then((connection) => {
          if (focused) setState(connection);
        })
        .catch(() => {});
      return () => {
        focused = false;
      };
    }, [checkConnection]),
  );

  function openConnect() {
    setError(null);
    setVisible(true);
    getProfile({ userId })
      .then((profile) => setAiConsent(profile.aiConsent))
      .catch(() => {});
  }

  async function connect(history: HistoryChoice, aiChoice: boolean | null) {
    if (busy.current) return;
    busy.current = true;
    setConnecting(true);
    setError(null);
    try {
      await connectAppleHealth(userId, history);
      setVisible(false);
      setState({ connected: true, needsHeight: false });
      setPermissionChange((previous) => previous + 1);
      if (aiChoice !== null) void updateProfile({ aiConsent: aiChoice }, userId).catch(() => {});
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      busy.current = false;
      setConnecting(false);
    }
  }

  if (!state) return null;
  if (state.connected && !state.needsHeight) {
    return <HealthReview key={permissionChange} userId={userId} />;
  }
  return (
    <View style={{ marginBottom: spacing.md, gap: spacing.sm }}>
      {state.connected ? (
        <>
          <PrimaryButton
            label="Connect Apple Health for height"
            onPress={() => void connect("60d", null)}
            busy={connecting}
          />
          <FormMessage error={error} />
          <HealthReview userId={userId} />
        </>
      ) : (
        <>
          <PrimaryButton label="Connect Apple Health" onPress={openConnect} />
          <HealthPermissionModal
            visible={visible}
            connecting={connecting}
            error={error}
            aiConsentInitial={aiConsent}
            onConnect={connect}
            onCancel={() => {
              if (!busy.current) setVisible(false);
            }}
          />
        </>
      )}
    </View>
  );
}

// "Move this phone's workouts into your account?" on Today and Profile, after a guest logged in to
// an account that already existed (Phase 4b). Move / Don't move, with Try again when it fails. A
// guest that saved nothing is deleted quietly, without the card. Logic: lib/auth/guest-merge.ts.
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { friendlyMessage } from "../../lib/api/client";
import { useAuth } from "../../lib/auth/auth-context";
import {
  bindGuestStash,
  clearGuestStash,
  finishGuestMerge,
  useGuestStashes,
} from "../../lib/auth/guest-merge";
import { guestsForAccount } from "../../lib/auth/guest-merge-rules";
import { brand, radius, spacing, typography, useTheme } from "../../lib/theme";
import { Card } from "../ui/Card";
import { Icon } from "../ui/Icon";

/** `onDone` runs after a successful Move, so the screen can reload. */
export function GuestMergeCard({ onDone }: { onDone?: () => void }) {
  const { session, signedIn, isGuest } = useAuth();
  const stashes = useGuestStashes();
  const accountId = signedIn && !isGuest ? session?.user.id : undefined;
  const waiting = accountId ? guestsForAccount(stashes, accountId) : [];
  const stash = waiting[0];
  const remaining = waiting.length - 1;
  const upgradedGuestId = stashes.find((entry) => entry.guestId === accountId)?.guestId;
  const recoveryGuestId = stashes.find((entry) => !entry.accountId)?.guestId;
  const { colors, textColor } = useTheme();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ guestId: string; message: string } | null>(null);
  const quietTried = useRef<string | null>(null);
  const guestId = stash?.guestId;
  const error = failure && failure.guestId === guestId ? failure.message : null;

  useEffect(() => {
    if (upgradedGuestId) void clearGuestStash(upgradedGuestId).catch(() => {});
  }, [upgradedGuestId]);

  useEffect(() => {
    if (accountId && recoveryGuestId && recoveryGuestId !== accountId) {
      void bindGuestStash(recoveryGuestId, accountId).catch(() => {});
    }
  }, [accountId, recoveryGuestId]);

  // A guest that saved nothing is deleted quietly; the server checks again it's really empty and
  // otherwise says so, and the card appears.
  useEffect(() => {
    if (!accountId || !guestId || stash?.hasData || quietTried.current === guestId) return;
    quietTried.current = guestId;
    void finishGuestMerge("discardIfEmpty", accountId, guestId).catch((err) => {
      setFailure({ guestId, message: friendlyMessage(err) });
    });
  }, [accountId, guestId, stash?.hasData]);

  if (!stash || !guestId || !accountId || (!stash.hasData && !error && !busy)) return null;
  const quietCleanup = !stash.hasData;
  // The move went through; only the chosen profile values are still to be saved.
  const savingProfile = !!stash.pendingProfile;

  async function run(choice: "move" | "discard" | "discardIfEmpty") {
    setBusy(true);
    setFailure(null);
    try {
      await finishGuestMerge(choice, accountId!, guestId!);
      if (choice === "move") onDone?.();
    } catch (err) {
      setFailure({ guestId: guestId!, message: friendlyMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  function confirmDiscard() {
    Alert.alert(
      "Delete this phone's workouts?",
      "The workouts, templates, PRs and weigh-ins saved on this phone before you logged in will be deleted. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => void run("discard") },
      ],
    );
  }

  return (
    <Card>
      <View style={styles.header}>
        <Icon name="shield" size={20} color={brand.green} />
        <Text style={[typography.bodyLarge, styles.title, { color: textColor }]}>
          {quietCleanup
            ? "Finish guest cleanup"
            : savingProfile
              ? "Finish saving your profile"
              : "Move this phone's workouts?"}
        </Text>
      </View>
      <Text style={[typography.body, { color: colors.textSecondary }]}>
        {quietCleanup
          ? "The earlier guest is still waiting to be removed."
          : savingProfile
            ? "Your workouts are in your account. The height, date of birth or units you picked still need saving."
            : "You logged in to an existing account. The workouts, templates, PRs and weigh-ins you saved on this phone before can move into it."}
      </Text>
      {remaining > 0 && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {remaining === 1 ? "1 more batch after this" : `${remaining} more batches after this`}
        </Text>
      )}
      {error && (
        <Text
          style={[typography.body, styles.error, { color: colors.status.error }]}
          accessibilityLiveRegion="polite"
        >
          {error}
        </Text>
      )}
      <Pressable
        style={[styles.primary, { backgroundColor: brand.greenDeep, opacity: busy ? 0.6 : 1 }]}
        onPress={() => void run(quietCleanup ? "discardIfEmpty" : "move")}
        disabled={busy}
        accessibilityRole="button"
      >
        <Text style={[typography.bodyLarge, styles.primaryText]}>
          {busy ? "Working…" : error || savingProfile || quietCleanup ? "Try again" : "Move to my account"}
        </Text>
      </Pressable>
      {!savingProfile && !quietCleanup && (
        <Pressable
          onPress={confirmDiscard}
          disabled={busy}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.link}
        >
          <Text style={[typography.body, styles.linkText, { color: colors.textSecondary }]}>Don't move</Text>
        </Pressable>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.xs },
  title: { fontWeight: "700" },
  error: { marginTop: spacing.sm },
  primary: { borderRadius: radius.md, paddingVertical: 12, alignItems: "center", marginTop: spacing.md },
  primaryText: { color: "#FFFFFF", fontWeight: "600" },
  link: { alignSelf: "center", marginTop: spacing.md },
  linkText: { fontWeight: "600" },
});

// Profile → Data & privacy: export my data, delete my health data, delete my account.
import * as AppleAuthentication from "expo-apple-authentication";
import { useState } from "react";
import { Alert, Share } from "react-native";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
  TextButton,
} from "../../components/profile/form";
import { useAccount } from "../../components/profile/use-account";
import { deleteAccount, wipeMyData } from "../../lib/api/account";
import { useAnnouncedState, useScreenActiveRef } from "../../lib/hooks/announce";
import { clearApiCache, friendlyMessage } from "../../lib/api/client";
import { normalizeEmail } from "../../lib/auth/disposable-emails";
import { forgetPreferences } from "../../lib/preferences";
import { fetchExportJson } from "../../lib/api/export";
import { reimportAfterWipe } from "../../lib/health/sync";
import { useAuth } from "../../lib/auth/auth-context";
import { discardGuestsForAccount } from "../../lib/auth/guest-merge";
import { supabase } from "../../lib/auth/supabase";
import { getWorkoutOutbox } from "../../lib/train/workout-sync";

export default function DataPrivacyScreen() {
  const { email, isAppleAccount } = useAccount();
  // Guests have no email to type: one confirm deletes the guest account and everything in it.
  const { isGuest, session } = useAuth();
  // Form messages are spoken to VoiceOver while this screen is on display.
  const screenActive = useScreenActiveRef();
  const [exporting, setExporting] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [deleteEmailInput, setDeleteEmailInput] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useAnnouncedState(screenActive);

  async function handleExport() {
    setExporting(true);
    try {
      const json = await fetchExportJson();
      await Share.share({ message: json, title: "UpVital data export" });
    } catch (err) {
      Alert.alert("Export failed", friendlyMessage(err));
    } finally {
      setExporting(false);
    }
  }

  function handleDeleteData() {
    Alert.alert(
      "Delete all your health data?",
      "This removes every health sample, workout, score and insight, but keeps your account and settings. Your next sync re-imports from Apple Health. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete data",
          style: "destructive",
          onPress: async () => {
            setWiping(true);
            try {
              await wipeMyData();
              // So the next sync really re-imports (it otherwise only fetches what's new).
              await reimportAfterWipe();
              Alert.alert("Done", "Your health data has been deleted.");
            } catch (err) {
              Alert.alert("Delete failed", friendlyMessage(err));
            } finally {
              setWiping(false);
            }
          },
        },
      ],
    );
  }

  function handleDeleteGuest() {
    setDeleteError(null);
    Alert.alert(
      "Delete everything?",
      "This permanently deletes your workouts, templates, PRs and body weight. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete everything",
          style: "destructive",
          onPress: async () => {
            // Everything below is tied to this guest, in case someone logs in meanwhile.
            const guestId = session?.user.id;
            const guestToken = session?.access_token;
            if (!guestId || !guestToken) return;
            setDeleting(true);
            try {
              try {
                await deleteAccount("");
              } catch (err) {
                // The reply may have been lost after the server deleted the guest.
                if (!(await guestIsGone(guestToken))) throw err;
                // Local only: the server would refuse a deleted account (401).
                await getWorkoutOutbox(guestId).discard();
                await clearApiCache(guestId);
              }
              await forgetPreferences(guestId);
              // Signing out on this phone starts a fresh, empty guest (app/index.tsx), but only
              // if the app is still on this guest.
              const { data } = await supabase.auth.getSession();
              if (data.session?.user.id === guestId) await supabase.auth.signOut({ scope: "local" });
            } catch (err) {
              setDeleteError(friendlyMessage(err));
              setDeleting(false);
            }
          },
        },
      ],
    );
  }

  function handleDeleteAccount() {
    setDeleteError(null);
    // Type-to-confirm: the entered email must match this account (canonical compare).
    if (normalizeEmail(deleteEmailInput) !== normalizeEmail(email ?? "")) {
      setDeleteError("Type the email address on this account to confirm.");
      return;
    }
    Alert.alert(
      "Delete your account?",
      "This permanently deletes your account, all your data, and any workouts waiting to move into this account. We'll email you a confirmation. " +
        (isAppleAccount
          ? "Apple then asks you to confirm, so UpVital is also removed from your Apple ID. "
          : "") +
        "This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete account",
          style: "destructive",
          onPress: async () => {
            const accountId = session?.user.id;
            if (!accountId) return;
            setDeleting(true);
            // Apple-ID accounts: a fresh Apple code lets the server revoke the Sign in with Apple link
            // (Apple's account-deletion rule).
            let appleCode: string | undefined;
            if (isAppleAccount) {
              try {
                const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
                appleCode = credential.authorizationCode ?? undefined;
              } catch (err: any) {
                // Cancel on Apple's sheet backs out of the deletion; nothing is deleted.
                if (err?.code === "ERR_REQUEST_CANCELED") {
                  setDeleting(false);
                  return;
                }
                // Any other Apple error: the account is still deleted, only the Apple link stays
                // (removable in iOS Settings → Apple ID → Sign in with Apple).
              }
            }
            try {
              await discardGuestsForAccount(accountId);
              await deleteAccount(deleteEmailInput.trim(), appleCode, accountId);
              await forgetPreferences(accountId);
              const { data } = await supabase.auth.getSession();
              if (data.session?.user.id === accountId) await supabase.auth.signOut();
            } catch (err) {
              setDeleteError(friendlyMessage(err));
              setDeleting(false);
            }
          },
        },
      ],
    );
  }

  if (isGuest) {
    return (
      <ProfilePage>
        <PrimaryButton label="Export my data" onPress={handleExport} busy={exporting} />
        <TextButton label="Delete everything" onPress={handleDeleteGuest} busy={deleting} destructive />
        <FormMessage error={deleteError} />
      </ProfilePage>
    );
  }

  return (
    <ProfilePage>
      <PrimaryButton label="Export my data" onPress={handleExport} busy={exporting} />
      <TextButton label="Delete my data" onPress={handleDeleteData} busy={wiping} destructive />
      <FormCard title="Delete account">
        <Hint>Deleting your account is permanent. Type your email ({email ?? "—"}) to confirm.</Hint>
        <Field
          label="Confirm your email to delete the account"
          placeholder="you@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          value={deleteEmailInput}
          onChangeText={setDeleteEmailInput}
        />
      </FormCard>
      <TextButton label="Delete my account" onPress={handleDeleteAccount} busy={deleting} destructive />
      <FormMessage error={deleteError} />
    </ProfilePage>
  );
}

/** True when Supabase Auth says the guest behind this token no longer exists. */
async function guestIsGone(accessToken: string): Promise<boolean> {
  const { error } = await supabase.auth.getUser(accessToken);
  return error?.code === "user_not_found"; // what Auth answers once the user is deleted
}

// API routes to delete the account, wipe health data and send the password-changed email
import { Router } from "express";
import { pool } from "../db";
import { supabaseAdmin } from "../supabase";
import { requireAccount, requireAuth } from "../middleware/auth";
import { canonicalEmail } from "../lib/validate";
import { revokeAppleSignIn } from "../lib/account/apple-revoke";
import { inTransaction, lockWorkoutWrites, RequestError } from "../lib/training/training-store";
import {
  checkMergeSource,
  parseGuestId,
  parseGuestToken,
  unverifiedSub,
  wantsDiscard,
  wantsOnlyIfEmpty,
} from "../lib/account/merge-guest";
import { findMergeReceipt, hasSavedData, mergeOrDiscardGuest } from "../lib/account/merge-guest-store";

const router = Router();

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const ACCOUNT_FROM = process.env.CONTACT_FROM || "UpVital <no-reply@send.upvital.app>";
const ACCOUNT_REPLY_TO = process.env.CONTACT_TO || "support@upvital.app";

// Small branded shell so account emails match the welcome/closure look.
function accountEmailHtml(heading: string, body: string): string {
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a;">
  <div style="max-width:520px;margin:0 auto;padding:32px 24px;">
    <div style="font-size:20px;font-weight:700;color:#16A34A;margin-bottom:24px;">UpVital</div>
    <div style="background:#ffffff;border-radius:12px;padding:28px 24px;">
      <p style="margin:0 0 16px;font-size:16px;font-weight:600;">${heading}</p>
      ${body}
      <p style="margin:20px 0 0;font-size:15px;">— The UpVital team</p>
    </div>
  </div>
</body></html>`;
}

// Best-effort transactional send over Resend's HTTP API (Railway Hobby blocks SMTP). Never throws —
// these run after the account action already succeeded, so a mail failure must not fail the request.
async function sendAccountEmail(email: string, subject: string, html: string, text: string): Promise<void> {
  if (!RESEND_API_KEY) {
    console.warn(`[account] RESEND_API_KEY not set — "${subject}" email skipped.`);
    return;
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: ACCOUNT_FROM,
        to: email,
        reply_to: ACCOUNT_REPLY_TO,
        subject,
        html,
        text,
      }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error(`[account] "${subject}" Resend ${response.status}: ${body}`);
    }
  } catch (err) {
    console.error(`[account] "${subject}" email failed:`, err);
  }
}

async function sendClosureEmail(email: string): Promise<void> {
  const html = accountEmailHtml(
    "Your account has been closed",
    `<p style="margin:0 0 16px;font-size:15px;line-height:22px;">We've permanently deleted your UpVital account and all of the data associated with it — your health data, scores, and profile. This can't be undone.</p>
     <p style="margin:0;font-size:15px;line-height:22px;">If you didn't request this, reply to this email right away and we'll help.</p>`,
  );
  const text = `Your UpVital account has been closed.

We've permanently deleted your UpVital account and all of the data associated with it — your health data, scores, and profile. This can't be undone.

If you didn't request this, reply to this email right away and we'll help.

— The UpVital team`;
  await sendAccountEmail(email, "Your UpVital account has been closed", html, text);
}

async function sendPasswordChangedEmail(email: string): Promise<void> {
  const html = accountEmailHtml(
    "Your password was changed",
    `<p style="margin:0 0 16px;font-size:15px;line-height:22px;">The password for your UpVital account was just changed. If this was you, you're all set — no action needed.</p>
     <p style="margin:0;font-size:15px;line-height:22px;">If this <strong>wasn't</strong> you, reset your password from the app right away and reply to this email so we can help secure your account.</p>`,
  );
  const text = `Your UpVital password was changed.

The password for your UpVital account was just changed. If this was you, you're all set — no action needed.

If this wasn't you, reset your password from the app right away and reply to this email so we can help secure your account.

— The UpVital team`;
  await sendAccountEmail(email, "Your UpVital password was changed", html, text);
}

// Deletes the Supabase Auth user; every app table's FK is `references auth.users(id) on delete
// cascade`, so this removes all of the user's data in one shot. Requires the caller to re-type
// their own email (verified server-side) as a deliberate confirmation. Apple-ID accounts also send
// a fresh Apple authorization code so the Sign in with Apple link is revoked (lib/account/apple-revoke.ts).
// Guests have no email: the app confirms with an alert instead, and no closure email is sent.
router.delete("/account", requireAuth, async (req, res) => {
  const typed = typeof req.body?.email === "string" ? canonicalEmail(req.body.email) : "";
  const appleCode =
    typeof req.body?.appleAuthorizationCode === "string" && req.body.appleAuthorizationCode.length <= 2000
      ? req.body.appleAuthorizationCode
      : null;
  if (req.isGuest) {
    try {
      // Only while it's still a guest: if its sign-up was confirmed since the request began, this
      // is now a real account and must go through the email check below.
      const { rowCount } = await pool.query("delete from auth.users where id = $1 and is_anonymous", [
        req.userId!,
      ]);
      if (!rowCount) {
        res.status(409).json({ error: "Your account was just signed up. Reopen the app and try again." });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("[account] guest delete failed:", err);
      res.status(500).json({ error: "Could not delete your data. Please try again." });
    }
    return;
  }
  if (!typed) {
    res.status(400).json({ error: "Type your email address to confirm account deletion." });
    return;
  }
  try {
    const { data: userData, error: getErr } = await supabaseAdmin.auth.admin.getUserById(req.userId!);
    if (getErr) throw getErr;
    const accountEmail = userData.user?.email ?? null;
    // Canonical on both sides: accounts are stored with Gmail dots/+tags folded (older ones may
    // not be), and people re-type their address either way.
    if (!accountEmail || typed !== canonicalEmail(accountEmail)) {
      res.status(400).json({ error: "The email you entered doesn't match this account." });
      return;
    }

    // Best-effort, before the account goes: the deletion must not depend on Apple being reachable.
    // Revoke first because Apple's code expires within 5 minutes; if the delete below then fails,
    // the account stays and the user's next Apple sign-in simply asks for permission again.
    if (userData.user?.identities?.some((identity) => identity.provider === "apple")) {
      if (appleCode) await revokeAppleSignIn(appleCode);
      else
        console.warn(
          "[account] Apple account deleted without an authorization code; Apple link not revoked.",
        );
    }

    const { error } = await supabaseAdmin.auth.admin.deleteUser(req.userId!);
    if (error) throw error;

    await sendClosureEmail(accountEmail); // best-effort, never fails the request
    res.json({ ok: true });
  } catch (err) {
    console.error("[account] delete failed:", err);
    res.status(500).json({ error: "Could not delete your account. Please try again." });
  }
});

// Wipes the user's data — health data (samples, workouts, computed metrics, insights) and gym data
// (logged sessions, PRs entered by hand, own templates, custom exercises) — but KEEPS the account,
// profile/settings, and push registration. All-or-nothing.
router.post("/account/wipe-data", requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockWorkoutWrites(client, req.userId!);
    await client.query(
      `insert into profiles (id, workout_write_version) values ($1, 1)
       on conflict (id) do update set workout_write_version = profiles.workout_write_version + 1,
                                     health_profile_answers = '{}'`,
      [req.userId],
    );
    await client.query("delete from raw_health_samples where user_id = $1", [req.userId]);
    await client.query("delete from workouts where user_id = $1", [req.userId]);
    await client.query("delete from daily_metrics where user_id = $1", [req.userId]);
    await client.query("delete from daily_insights where user_id = $1", [req.userId]);
    // Gym data. Order matters: sessions, PRs and templates reference custom exercises, so they go
    // first (their exercises/sets rows cascade with them).
    await client.query("delete from training_sessions where user_id = $1", [req.userId]);
    await client.query("delete from personal_records where user_id = $1", [req.userId]);
    await client.query("delete from workout_templates where user_id = $1", [req.userId]);
    await client.query("delete from exercises where user_id = $1", [req.userId]);
    await client.query("commit");
    res.json({ ok: true });
  } catch (err) {
    await client.query("rollback").catch(() => {});
    console.error("[account] wipe-data failed:", err);
    res.status(500).json({ error: "Could not delete your data. Please try again." });
  } finally {
    client.release();
  }
});

// Sends the "your password was changed" security email. The password change itself happens
// client-side against Supabase (updateUser); Supabase only emits its own notification on the
// secure/reauth flow, which we don't use — so the app calls this right after a successful change.
// Best-effort: always 200 so a mail hiccup never looks like the change failed.
router.post("/account/notify-password-change", requireAuth, async (req, res) => {
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(req.userId!);
    const email = data.user?.email;
    if (email) await sendPasswordChangedEmail(email);
  } catch (err) {
    console.error("[account] notify-password-change failed:", err);
  }
  res.json({ ok: true });
});

// Whether this account has any gym data or weigh-ins. A guest calls it before logging in to an
// existing account, so the app only asks "Move this phone's workouts?" when there's something to move.
router.get("/account/has-data", requireAuth, async (req, res) => {
  try {
    res.json({ hasData: await hasSavedData(pool, req.userId!) });
  } catch (err) {
    console.error("[account] has-data failed:", err);
    res.status(500).json({ error: "Could not check your data. Please try again." });
  }
});

// Moves a guest's workouts, templates, PRs and weigh-ins into the account the app has just logged
// in to (Phase 4b: the guest's email or Apple ID already had an account), then deletes the guest.
// The caller is the account; the guest's own access token, which the app kept, proves the guest
// is theirs. Body: { guestAccessToken, guestId, discard?, onlyIfEmpty? }.
//  - discard: delete the guest instead ("Don't move"); with onlyIfEmpty only if it saved nothing.
//  - A guest that's already gone answers the receipt of its merge into this account (a retry
//    after a lost reply), or { merged: false }. guestId finds that receipt when the token can't.
router.post("/account/merge-guest", requireAccount, async (req, res) => {
  const accountId = req.userId!;
  const token = parseGuestToken(req.body);
  const claimedGuestId = parseGuestId(req.body) ?? (token ? unverifiedSub(token) : null);

  async function answerFromReceipt(guestId = claimedGuestId, confirmedGone = false) {
    const receipt = guestId ? await findMergeReceipt(guestId, accountId) : null;
    if (receipt) res.json({ merged: true, alreadyMerged: true, ...receipt });
    else res.json({ merged: false, ...(confirmedGone && wantsDiscard(req.body) ? { discarded: true } : {}) });
  }

  try {
    if (!token) {
      if (!claimedGuestId) {
        res.status(400).json({ error: "Missing guest session.", code: "guest_session_invalid" });
        return;
      }
      await answerFromReceipt();
      return;
    }
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) {
      if (error?.code === "user_not_found") {
        const verifiedGuestId = unverifiedSub(token);
        await answerFromReceipt(verifiedGuestId, !!verifiedGuestId);
        return;
      }
      // Usually an expired token: the app refreshes the guest session and tries again.
      res.status(400).json({ error: "The guest session has expired.", code: "guest_session_invalid" });
      return;
    }
    if (checkMergeSource(data.user, accountId) !== "ok") {
      res.status(400).json({ error: "Only a guest can be moved into this account.", code: "not_a_guest" });
      return;
    }

    const outcome = await inTransaction((client) =>
      mergeOrDiscardGuest(client, data.user.id, accountId, {
        discard: wantsDiscard(req.body),
        onlyIfEmpty: wantsOnlyIfEmpty(req.body),
      }),
    );
    if (outcome.kind === "gone") await answerFromReceipt(data.user.id, true);
    else if (outcome.kind === "kept") res.json({ merged: false, discarded: false, hasData: true });
    else if (outcome.kind === "discarded") res.json({ merged: false, discarded: true });
    else res.json({ merged: true, counts: outcome.counts, ...outcome.receipt });
  } catch (err) {
    if (err instanceof RequestError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error("[account] merge-guest failed:", err);
    res.status(500).json({ error: "Could not move your workouts. Please try again." });
  }
});

export default router;

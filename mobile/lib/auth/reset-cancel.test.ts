// Unit tests for revoking a recovery session and restoring the guest on Cancel.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Session } from "@supabase/supabase-js";
import { cancelRecoverySession, type ResetGuest } from "./reset-cancel";

const savedSession: Session = {
  access_token: "guest-access",
  refresh_token: "guest-refresh",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: 1_800_000_000,
  user: {
    id: "guest",
    aud: "authenticated",
    is_anonymous: true,
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-12-09T00:00:00Z",
  },
};
const { access_token, refresh_token, ...recoverySession } = savedSession;
const guest: ResetGuest = {
  guestId: savedSession.user.id,
  accessToken: access_token,
  refreshToken: refresh_token,
  recoverySession,
};
const noSession = { session: null };

describe("cancelRecoverySession", () => {
  it("signs out only the recovery session before restoring the guest", async () => {
    const calls: string[] = [];
    const restored = await cancelRecoverySession(
      {
        signOut: async ({ scope }) => {
          calls.push(`sign out ${scope}`);
        },
        setSession: async (tokens) => {
          calls.push("restore guest");
          assert.deepEqual(tokens, { access_token, refresh_token });
          return { data: { session: savedSession }, error: null };
        },
      },
      guest,
      async () => assert.fail("A successful restore doesn't need the offline fallback"),
    );
    assert.deepEqual(calls, ["sign out local", "restore guest"]);
    assert.equal(restored, savedSession);
  });

  it("restores the saved guest locally if both requests fail offline", async () => {
    const offline = new Error("Network request failed");
    const saved: Session[] = [];
    const restored = await cancelRecoverySession(
      {
        signOut: async () => ({ error: offline }),
        setSession: async () => ({ data: noSession, error: offline }),
      },
      guest,
      async (session) => {
        saved.push(session);
      },
    );
    assert.deepEqual(saved, [savedSession]);
    assert.deepEqual(restored, savedSession);
  });

  it("attempts the guest restore even if sign-out rejects", async () => {
    const restored = await cancelRecoverySession(
      {
        signOut: async () => {
          throw new Error("Network request failed");
        },
        setSession: async () => ({ data: { session: savedSession }, error: null }),
      },
      guest,
      async () => assert.fail("A successful restore doesn't need the offline fallback"),
    );
    assert.equal(restored, savedSession);
  });

  it("does not restore a guest locally if the server rejects the saved session", async () => {
    const restored = await cancelRecoverySession(
      {
        signOut: async () => {},
        setSession: async () => ({ data: noSession, error: new Error("Invalid refresh token") }),
      },
      guest,
      async () => assert.fail("The saved session was rejected by the server"),
    );
    assert.equal(restored, null);
  });

  it("still signs out when there is no guest to restore", async () => {
    const scopes: string[] = [];
    const restored = await cancelRecoverySession(
      {
        signOut: async ({ scope }) => {
          scopes.push(scope);
        },
        setSession: async () => assert.fail("There is no guest to restore"),
      },
      undefined,
      async () => assert.fail("There is no guest to save"),
    );
    assert.deepEqual(scopes, ["local"]);
    assert.equal(restored, null);
  });
});

// Unit tests for the guest-merge rules (guest-merge-rules.ts). Pure, run with `npm test`.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bindGuestStashToAccount,
  draftForAccount,
  entriesForAccount,
  guestsBlockingLogin,
  guestsForAccount,
  keepGuestStash,
  profileConflicts,
  tokenExpiresSoon,
} from "./guest-merge-rules";
import type { LiveDraft } from "../train/live-draft";
import type { OutboxEntry } from "../train/workout-outbox";

describe("waiting guests", () => {
  const earlier = { guestId: "earlier", accountId: "account-a" };
  const current = { guestId: "current" };

  it("appends a recovery guest behind bound guests and keeps order after login to the same account", () => {
    assert.deepEqual(guestsBlockingLogin([earlier], current.guestId), []);
    const waiting = keepGuestStash([earlier, { ...earlier, guestId: "second" }], current);
    assert.deepEqual(
      waiting.map((entry) => entry.guestId),
      ["earlier", "second", "current"],
    );
    assert.deepEqual(waiting[2], current);
    const bound = bindGuestStashToAccount(waiting, current.guestId, "account-a");
    assert.equal(bound[2].accountId, "account-a");
    assert.equal(guestsForAccount(bound, "account-a")[0], earlier);
  });

  it("makes the recovery guest available to a different account and preserves the earlier binding", () => {
    const waiting = keepGuestStash([earlier], current);
    const bound = bindGuestStashToAccount(waiting, current.guestId, "account-b");
    assert.deepEqual(guestsForAccount(bound, "account-a"), [earlier]);
    assert.deepEqual(guestsForAccount(bound, "account-b"), [{ ...current, accountId: "account-b" }]);
    assert.equal(bindGuestStashToAccount(bound, earlier.guestId, "account-b"), bound);
    assert.deepEqual(guestsBlockingLogin(bound, "new-guest", "account-a"), []);
    assert.deepEqual(guestsBlockingLogin(bound, "new-guest", "account-b"), []);
  });

  it("selects a single account's waiting guests in queue order", () => {
    const other = { guestId: "other", accountId: "account-b" };
    const second = { ...earlier, guestId: "second" };
    const upgraded = { ...earlier, guestId: "account-a" };
    const waiting = [earlier, current, other, upgraded, second];
    assert.deepEqual(guestsForAccount(waiting, "account-a"), [earlier, second]);
    assert.deepEqual(guestsForAccount(waiting, "account-b"), [other]);
    assert.deepEqual(guestsForAccount(waiting, "account-c"), []);
  });

  it("offers only blocking waiting guests for discard and leaves the active guest out", () => {
    const waiting = [earlier, { ...current, accountId: "account-a" }];
    assert.deepEqual(guestsBlockingLogin(waiting, current.guestId, "account-b"), [earlier]);
    assert.deepEqual(guestsBlockingLogin(waiting, current.guestId, "account-a"), []);
    assert.deepEqual(guestsBlockingLogin([earlier, current], "new", "account-a"), [current]);
    assert.deepEqual(guestsBlockingLogin([earlier, current], "new"), [current]);
  });
});

function jwt(claims: object): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
}

describe("tokenExpiresSoon", () => {
  const now = Date.UTC(2026, 11, 7, 12);
  it("is false well before expiry", () => {
    assert.equal(tokenExpiresSoon(jwt({ exp: now / 1000 + 3600 }), now), false);
  });
  it("is true inside the margin or after expiry", () => {
    assert.equal(tokenExpiresSoon(jwt({ exp: now / 1000 + 30 }), now), true);
    assert.equal(tokenExpiresSoon(jwt({ exp: now / 1000 - 10 }), now), true);
  });
  it("is true for a token it can't read", () => {
    assert.equal(tokenExpiresSoon("not-a-jwt", now), true);
    assert.equal(tokenExpiresSoon(jwt({}), now), true);
  });
});

describe("entriesForAccount", () => {
  const session: OutboxEntry = {
    writeVersion: 3,
    save: {
      kind: "session",
      clientId: "c1",
      name: "Push",
      startedAt: "2026-12-07T10:00:00Z",
      templateId: "t1",
      input: {
        name: "Push",
        source: "manual",
        exercises: [
          { exerciseId: "guest-fly", sets: [] },
          { exerciseId: "builtin-bench", sets: [] },
        ],
      } as never,
    },
  };

  it("maps merged exercises to the account's ids and keeps the rest", () => {
    const [moved] = entriesForAccount([session], { "guest-fly": "account-fly" });
    assert.equal(moved.save.kind, "session");
    if (moved.save.kind !== "session") return;
    assert.deepEqual(
      moved.save.input.exercises.map((e) => e.exerciseId),
      ["account-fly", "builtin-bench"],
    );
    assert.equal(moved.save.clientId, "c1");
  });

  it("drops the guest's write version but keeps an error", () => {
    const [moved] = entriesForAccount([{ ...session, error: "rejected" }], {});
    assert.equal("writeVersion" in moved, false);
    assert.equal(moved.error, "rejected");
  });

  it("stamps the account's version and drops ones pinned to an older guest version", () => {
    const fresh: OutboxEntry = { ...session, writeVersion: 3 };
    const stale: OutboxEntry = { ...session, writeVersion: 2, save: { ...session.save, clientId: "c0" } };
    const unpinned: OutboxEntry = { save: { ...session.save, clientId: "c9" } };
    const moved = entriesForAccount(
      [fresh, stale, unpinned],
      {},
      { accountWriteVersion: 7, guestWriteVersion: 3 },
    );
    assert.deepEqual(
      moved.map((e) => [e.save.clientId, e.writeVersion]),
      [
        ["c1", 7],
        ["c9", 7],
      ],
    );
  });
});

describe("draftForAccount", () => {
  it("maps merged exercises in the workout in progress", () => {
    const draft = {
      version: 1,
      clientId: "c2",
      form: { exercises: [{ exerciseId: "guest-fly" }, { exerciseId: "builtin-row" }] },
    } as unknown as LiveDraft;
    const moved = draftForAccount(draft, { "guest-fly": "account-fly" });
    assert.deepEqual(
      moved.form.exercises.map((e) => e.exerciseId),
      ["account-fly", "builtin-row"],
    );
    assert.equal(moved.clientId, "c2");
  });
});

describe("profileConflicts", () => {
  const empty = { heightCm: null, birthdate: null, weightUnit: null, heightUnit: null };

  it("fills values only the guest has", () => {
    const result = profileConflicts(
      { heightCm: 180, birthdate: "1990-01-01", weightUnit: "lb", heightUnit: "ftin" },
      empty,
    );
    assert.deepEqual(result.fill, {
      heightCm: 180,
      birthdate: "1990-01-01",
      weightUnit: "lb",
      heightUnit: "ftin",
    });
    assert.deepEqual(result.ask, []);
  });

  it("asks about each value both have that differs", () => {
    const result = profileConflicts(
      { heightCm: 180, birthdate: "1990-01-01", weightUnit: "kg", heightUnit: "cm" },
      { heightCm: 175, birthdate: "1990-01-01", weightUnit: "kg", heightUnit: "ftin" },
    );
    assert.deepEqual(result.fill, {});
    assert.deepEqual(result.ask, ["heightCm", "heightUnit"]);
  });

  it("keeps the account's values when the guest has none", () => {
    const result = profileConflicts(empty, {
      heightCm: 175,
      birthdate: "1985-05-05",
      weightUnit: "kg",
      heightUnit: "cm",
    });
    assert.deepEqual(result, { fill: {}, ask: [] });
  });
});

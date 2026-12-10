// Unit tests for the merge-guest request checks (merge-guest.ts). The SQL itself is tested against
// a throwaway local Supabase.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkMergeSource,
  parseGuestId,
  parseGuestToken,
  unverifiedSub,
  wantsDiscard,
  wantsOnlyIfEmpty,
} from "./merge-guest";

describe("parseGuestToken", () => {
  it("accepts a token string", () => {
    assert.equal(parseGuestToken({ guestAccessToken: "abc.def.ghi" }), "abc.def.ghi");
  });
  it("rejects missing, empty, non-string and oversized tokens", () => {
    assert.equal(parseGuestToken(undefined), null);
    assert.equal(parseGuestToken(null), null);
    assert.equal(parseGuestToken({}), null);
    assert.equal(parseGuestToken({ guestAccessToken: "" }), null);
    assert.equal(parseGuestToken({ guestAccessToken: 42 }), null);
    assert.equal(parseGuestToken({ guestAccessToken: "x".repeat(4097) }), null);
  });
});

describe("checkMergeSource", () => {
  it("allows a different anonymous user", () => {
    assert.equal(checkMergeSource({ id: "g", is_anonymous: true }, "a"), "ok");
  });
  it("refuses a real account", () => {
    assert.equal(checkMergeSource({ id: "g", is_anonymous: false }, "a"), "not_guest");
    assert.equal(checkMergeSource({ id: "g" }, "a"), "not_guest");
  });
  it("refuses merging into itself", () => {
    assert.equal(checkMergeSource({ id: "a", is_anonymous: true }, "a"), "same_user");
  });
});

describe("wantsDiscard", () => {
  it("is true only for discard: true", () => {
    assert.equal(wantsDiscard({ discard: true }), true);
    assert.equal(wantsDiscard({ discard: "true" }), false);
    assert.equal(wantsDiscard({}), false);
    assert.equal(wantsDiscard(null), false);
  });
});

describe("wantsOnlyIfEmpty", () => {
  it("is true only for onlyIfEmpty: true", () => {
    assert.equal(wantsOnlyIfEmpty({ onlyIfEmpty: true }), true);
    assert.equal(wantsOnlyIfEmpty({ onlyIfEmpty: 1 }), false);
    assert.equal(wantsOnlyIfEmpty({}), false);
  });
});

describe("parseGuestId", () => {
  it("accepts a uuid and lowercases it", () => {
    assert.equal(
      parseGuestId({ guestId: "0EB5E4DB-87F6-4170-AE53-7A96DCE997E1" }),
      "0eb5e4db-87f6-4170-ae53-7a96dce997e1",
    );
  });
  it("rejects anything else", () => {
    assert.equal(parseGuestId({ guestId: "nope" }), null);
    assert.equal(parseGuestId({}), null);
  });
});

describe("unverifiedSub", () => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  it("reads the sub of a JWT", () => {
    const sub = "0eb5e4db-87f6-4170-ae53-7a96dce997e1";
    assert.equal(unverifiedSub(`${b64({ alg: "HS256" })}.${b64({ sub })}.sig`), sub);
  });
  it("is null for garbage or a non-uuid sub", () => {
    assert.equal(unverifiedSub("garbage"), null);
    assert.equal(unverifiedSub(`${b64({})}.${b64({ sub: "x" })}.sig`), null);
  });
});

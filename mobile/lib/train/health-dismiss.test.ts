// Unit tests for the Apple Health dismiss rules (health-dismiss.ts).
// Run with `npm test` (mobile) via tsx.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../api/api-error";
import {
  MAX_PENDING_DISMISSALS,
  addPendingDismissal,
  parsePendingDismissals,
  shouldRetryDismiss,
} from "./health-dismiss";

describe("shouldRetryDismiss", () => {
  it("retries passing failures and gives up on refusals", () => {
    assert.equal(shouldRetryDismiss(new ApiError("offline", "x")), true);
    assert.equal(shouldRetryDismiss(new ApiError("auth", "x")), true);
    assert.equal(shouldRetryDismiss(new ApiError("server", "x", 503)), true);
    assert.equal(shouldRetryDismiss(new ApiError("client", "x", 429)), true);
    assert.equal(shouldRetryDismiss(new ApiError("client", "x", 400)), false);
    assert.equal(shouldRetryDismiss(new Error("boom")), true);
  });
});

describe("pending dismissals list", () => {
  it("reads only string ids and survives garbage", () => {
    assert.deepEqual(parsePendingDismissals(null), []);
    assert.deepEqual(parsePendingDismissals("{bad"), []);
    assert.deepEqual(parsePendingDismissals('{"a":1}'), []);
    assert.deepEqual(parsePendingDismissals('["a", 2, "b"]'), ["a", "b"]);
  });

  it("adds an id once and keeps the newest", () => {
    assert.deepEqual(addPendingDismissal(["a", "b"], "a"), ["b", "a"]);
    const many = Array.from({ length: MAX_PENDING_DISMISSALS }, (_, i) => `w${i}`);
    const next = addPendingDismissal(many, "new");
    assert.equal(next.length, MAX_PENDING_DISMISSALS);
    assert.equal(next.at(-1), "new");
    assert.equal(next[0], "w1");
  });
});

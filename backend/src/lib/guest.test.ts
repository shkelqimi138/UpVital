// Unit tests for the guest-account rules (guest.ts). Run with `npm test` (backend) — no DB, no network.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { ACCOUNT_REQUIRED, isGuestUser, rejectGuests } from "./guest";

describe("isGuestUser", () => {
  it("is true only for anonymous users", () => {
    assert.equal(isGuestUser({ is_anonymous: true }), true);
    assert.equal(isGuestUser({ is_anonymous: false }), false);
    assert.equal(isGuestUser({ is_anonymous: null }), false);
    assert.equal(isGuestUser({}), false);
  });
});

function fakeRes() {
  const res = { statusCode: 200, body: undefined as unknown };
  return Object.assign(res, {
    status(code: number) {
      res.statusCode = code;
      return this;
    },
    json(body: unknown) {
      res.body = body;
      return this;
    },
  });
}

describe("rejectGuests", () => {
  it("answers 403 with the account_required code for a guest", () => {
    const res = fakeRes();
    let nextCalled = false;
    rejectGuests(
      { isGuest: true } as Request,
      res as unknown as Response,
      (() => {
        nextCalled = true;
      }) as NextFunction,
    );
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal((res.body as { code: string }).code, ACCOUNT_REQUIRED);
  });

  it("lets a real account through", () => {
    const res = fakeRes();
    let nextCalled = false;
    rejectGuests(
      { isGuest: false } as Request,
      res as unknown as Response,
      (() => {
        nextCalled = true;
      }) as NextFunction,
    );
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
  });
});

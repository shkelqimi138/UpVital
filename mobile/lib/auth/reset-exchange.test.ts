// Unit tests for the once-per-code reset exchange (reset-exchange.ts). Pure, run with `npm test`.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { oncePerCode } from "./reset-exchange";

describe("oncePerCode", () => {
  it("exchanges a code once and gives every caller the same session", async () => {
    let calls = 0;
    const exchange = oncePerCode(async (code: string) => {
      calls++;
      return { session: `session-${code}`, error: null };
    });
    const [a, b] = await Promise.all([exchange("abc"), exchange("abc")]);
    assert.equal(calls, 1);
    assert.equal(a.session, "session-abc");
    assert.deepEqual(a, b);
    assert.equal((await exchange("abc")).session, "session-abc");
    assert.equal(calls, 1);
  });

  it("runs a new exchange for a new code", async () => {
    const seen: string[] = [];
    const exchange = oncePerCode(async (code: string) => {
      seen.push(code);
      return { session: code, error: null };
    });
    await exchange("one");
    await exchange("two");
    assert.deepEqual(seen, ["one", "two"]);
  });

  it("shares a failure too, without exchanging again", async () => {
    let calls = 0;
    const exchange = oncePerCode<string>(async () => {
      calls++;
      return { session: null, error: new Error("expired") };
    });
    const first = await exchange("old");
    const second = await exchange("old");
    assert.equal(calls, 1);
    assert.equal(first.session, null);
    assert.equal(second.error, first.error);
  });

  it("turns a thrown error into a failed result", async () => {
    const exchange = oncePerCode<string>(async () => {
      throw new Error("network");
    });
    const result = await exchange("x");
    assert.equal(result.session, null);
    assert.match(String(result.error), /network/);
  });
});

// Tests the Keychain handoff queue used when returning to an account with a pending guest.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuestStashStorage } from "./guest-stash-storage";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: async (key: string) => {
      values.delete(key);
    },
  };
}

test("a second guest is kept behind the pending guest, including across app restarts", async () => {
  const secrets = memory();
  const index = memory();
  await secrets.setItem("guest", JSON.stringify("original"));
  const store = createGuestStashStorage<string>("guest", secrets, index);
  assert.deepEqual(await store.read(), ["original"]);
  await store.write(["original", "new"]);
  const restarted = createGuestStashStorage<string>("guest", secrets, index);
  assert.deepEqual(await restarted.read(), ["original", "new"]);
  await restarted.write(["new"]);
  assert.deepEqual(await restarted.read(), ["new"]);
  await restarted.write([]);
  assert.deepEqual(await restarted.read(), []);
});

test("a failed write for the second guest leaves the original guest stored", async () => {
  const secrets = memory();
  const index = memory();
  const store = createGuestStashStorage<string>("guest", secrets, index);
  await store.write(["original"]);

  const failing = createGuestStashStorage<string>("guest", { ...secrets, setItem: async () => {} }, index);
  await assert.rejects(failing.write(["original", "new"]), /Couldn't save/);
  assert.deepEqual(await store.read(), ["original"]);
});

test("failed session activation restores the previous list and superseded guest entry", async () => {
  const secrets = memory();
  const index = memory();
  const previous = [{ guestId: "original", accountId: "account" }, { guestId: "current" }];
  const next = [previous[0], { guestId: "current", accountId: "account" }];
  const store = createGuestStashStorage<(typeof previous)[number]>("guest", secrets, index);
  await store.write(previous);
  await assert.rejects(
    store.activate(previous, next, async () => {
      assert.deepEqual(await store.read(), next);
      throw new Error("Session activation failed");
    }),
    /Session activation failed/,
  );
  const restarted = createGuestStashStorage<(typeof previous)[number]>("guest", secrets, index);
  assert.deepEqual(await restarted.read(), previous);
});

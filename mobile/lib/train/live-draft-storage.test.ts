// Regression tests for Train observing a live draft after the workout screen has been left.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newLiveDraft } from "./live-draft";
import { createLiveDraftStorage } from "./live-draft-storage";
import { formFromDraft } from "./session-form";

const form = formFromDraft(
  {
    templateId: "template-1",
    kind: "timed",
    name: "Run",
    activity: "Running",
    durationSeconds: 900,
    exercises: [],
  },
  "kg",
  false,
);

function setup() {
  const data = new Map<string, string>();
  return createLiveDraftStorage(
    {
      getItem: async (key) => data.get(key) ?? null,
      setItem: async (key, value) => {
        data.set(key, value);
      },
      removeItem: async (key) => {
        data.delete(key);
      },
    },
    async () => {},
  );
}

test("a late Finish clears the banner through its existing subscription", async () => {
  const store = setup();
  const draft = newLiveDraft(form, "kg");
  await store.saveLiveDraft("owner", draft);
  let banner = await store.loadLiveDraft("owner");
  assert.equal(banner?.clientId, draft.clientId);
  const unsubscribe = store.subscribeLiveDraft((owner, current) => {
    if (owner === "owner") banner = current;
  });
  await store.clearLiveDraft("owner", draft.clientId);
  assert.equal(banner, null);
  unsubscribe();
});

test("a late Finish and stale autosave cannot remove or replace a newer draft", async () => {
  const store = setup();
  const first = newLiveDraft(form, "kg");
  const replacement = newLiveDraft(form, "kg");
  await store.saveLiveDraft("owner", first);
  await Promise.all([
    store.saveLiveDraft("owner", replacement),
    store.clearLiveDraft("owner", first.clientId),
    store.saveLiveDraft("owner", first, true),
  ]);
  assert.deepEqual(await store.loadLiveDraft("owner"), replacement);
});

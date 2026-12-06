// Checks how the setup screen retries or skips one save without repeating earlier writes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runSetupSaves, type SetupSave } from "./setup-save";

test("retry resumes at the failed write and marks setup done after the retry succeeds", async () => {
  const calls: string[] = [];
  const lostReply = new Error("Connection lost");
  let attempted = false;
  const tasks: SetupSave[] = [
    { label: "units", optional: false, write: async () => calls.push("units") },
    {
      label: "weight",
      optional: true,
      write: async () => {
        calls.push("weight");
        if (!attempted) {
          attempted = true;
          throw lostReply;
        }
      },
    },
    { label: "done", optional: false, write: async () => calls.push("done") },
  ];
  const failure = await runSetupSaves(tasks, 0);
  assert.ok(failure);
  assert.deepEqual(failure, { label: "weight", optional: true, index: 1, error: lostReply });
  assert.deepEqual(calls, ["units", "weight"]);
  assert.equal(await runSetupSaves(tasks, failure.index), null);
  assert.deepEqual(calls, ["units", "weight", "weight", "done"]);
});

test("skip resumes after the failed optional write", async () => {
  const calls: string[] = [];
  const tasks: SetupSave[] = [
    {
      label: "height",
      optional: true,
      write: async () => {
        calls.push("height");
        throw new Error("Offline");
      },
    },
    { label: "done", optional: false, write: async () => calls.push("done") },
  ];
  const failure = await runSetupSaves(tasks, 0);
  assert.ok(failure?.optional);
  assert.equal(await runSetupSaves(tasks, failure.index + 1), null);
  assert.deepEqual(calls, ["height", "done"]);
});

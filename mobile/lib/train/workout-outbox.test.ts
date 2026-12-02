// Regression tests for durable workout saves and replay after a dropped connection.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SaveResult } from "../api/training-sessions";
import { localSessionDate } from "./session-format";
import { pendingOneTapTemplateIds, WorkoutOutbox, type WorkoutSave } from "./workout-outbox";

const workout: WorkoutSave = {
  kind: "session",
  clientId: "b4ac3a01-94de-4b14-a714-9f46f73eda75",
  templateId: null,
  name: "Squats",
  startedAt: "2026-12-02T07:10:00.000Z",
  input: { kind: "strength", name: "Squats", exercises: [], source: "live" },
};

const templateLog: WorkoutSave = {
  kind: "session",
  clientId: "56fad13a-0f94-44bd-adf3-78a3d3d57fae",
  templateId: "template-1",
  name: "Bouldering",
  startedAt: "2026-12-03T11:15:00.000Z",
  input: { kind: "timed", name: "Bouldering", durationSeconds: 1800, exercises: [], source: "one_tap" },
};

const saved: SaveResult = { id: "session-1", newPrs: [], duplicate: false };
const stored = () => ({ raw: "[]" });
type Dependencies = ConstructorParameters<typeof WorkoutOutbox>[0];

const wiped = new Error("Workout data was deleted.");

function openOutbox(
  data: ReturnType<typeof stored>,
  send: Dependencies["send"],
  getWriteVersion: Dependencies["getWriteVersion"] = async () => 0,
) {
  return new WorkoutOutbox({
    read: async () => JSON.parse(data.raw),
    write: async (entries) => {
      data.raw = JSON.stringify(entries);
    },
    getWriteVersion,
    send,
    onError: (error) => {
      if (error === wiped) return { kind: "discard" };
      if (error instanceof RangeError) return { kind: "reject", message: error.message };
      return { kind: "retry" };
    },
  });
}

test("a committed request whose reply dropped is replayed once after restarting the app", async () => {
  const data = stored();
  const requests: WorkoutSave[] = [];
  const sessions = new Map<string, SaveResult>();
  const newPrs = [
    {
      exerciseId: "squat",
      exerciseName: "Squat",
      weightKg: 100,
      reps: 2,
      estimatedOneRepMax: 107,
      previousEstimatedOneRepMax: 105,
    },
  ];
  const send: Dependencies["send"] = async (request) => {
    assert.equal(JSON.parse(data.raw)[0].save.clientId, request.clientId);
    requests.push(request);
    const existing = sessions.get(request.clientId);
    if (existing) return { ...existing, duplicate: true };
    sessions.set(request.clientId, { ...saved, newPrs });
    throw new Error("Connection dropped before the response arrived");
  };

  assert.equal(await openOutbox(data, send).submit(workout), null);
  const reopened = openOutbox(data, send);
  await reopened.load();
  assert.deepEqual(
    reopened.getSnapshot().entries.map(({ save }) => save),
    [workout],
  );
  assert.equal(await reopened.sync(() => false), false);
  assert.equal(requests.length, 1);
  assert.equal(await reopened.sync(() => true), false);
  assert.deepEqual(requests, [workout, workout]);
  assert.equal(sessions.size, 1);
  assert.equal(data.raw, "[]");
  assert.equal(reopened.getSnapshot().revision, 1);
  assert.deepEqual(reopened.getSnapshot().celebrations, [newPrs]);
});

test("a second Finish with the same ID shares the first submission and preserves its form", async () => {
  let release!: (result: SaveResult) => void;
  const response = new Promise<SaveResult>((resolve) => {
    release = resolve;
  });
  const requests: WorkoutSave[] = [];
  const outbox = openOutbox(stored(), async (request) => {
    requests.push(request);
    return response;
  });
  const first = outbox.submit(workout);
  assert.equal(outbox.submit({ ...workout, name: "Changed" }), first);
  assert.equal(await outbox.submit(templateLog), null);
  release(saved);
  assert.deepEqual(await first, saved);
  assert.deepEqual(
    outbox.getSnapshot().entries.map(({ save }) => save),
    [templateLog],
  );
  await outbox.sync(() => true);
  assert.deepEqual(requests, [workout, templateLog]);
});

test("a rejected queued workout stays visible and does not block later workouts", async () => {
  let online = false;
  const outbox = openOutbox(stored(), async (request) => {
    if (!online) throw new Error("Offline");
    if (request.clientId === templateLog.clientId) throw new RangeError("Unknown exercise.");
    return saved;
  });
  assert.equal(await outbox.submit(templateLog), null);
  assert.equal(await outbox.submit(workout), null);
  online = true;
  await outbox.sync(() => online);
  assert.deepEqual(outbox.getSnapshot().entries, [
    { save: templateLog, writeVersion: 0, error: "Unknown exercise." },
  ]);
  assert.equal(outbox.getSnapshot().revision, 1);
});

test("a disk failure leaves the workout unsent so the form can keep its data", async () => {
  const outbox = new WorkoutOutbox({
    read: async () => [],
    write: async () => {
      throw new Error("Disk full");
    },
    getWriteVersion: async () => 0,
    send: async () => assert.fail("Submitted a workout before it was durable"),
    onError: () => ({ kind: "retry" }),
  });
  await assert.rejects(outbox.submit(workout), /Disk full/);
  assert.deepEqual(outbox.getSnapshot().entries, []);
});

test("an in-flight Finish cannot make its draft eligible for silent replacement", async () => {
  let reject!: (error: Error) => void;
  const response = new Promise<SaveResult>((_, fail) => {
    reject = fail;
  });
  const outbox = openOutbox(stored(), async () => response);
  const finishing = outbox.submit(workout);
  await outbox.submit(templateLog);
  assert.equal(outbox.canReplaceDraft(workout.clientId), false);
  reject(new RangeError("Unknown exercise."));
  await assert.rejects(finishing, /Unknown exercise/);
  assert.equal(outbox.canReplaceDraft(workout.clientId), false);
});

test("deletion holds new uploads and keeps the original version on an in-flight save", async () => {
  let version = 0;
  let started!: () => void;
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const data = stored();
  const outbox = openOutbox(
    data,
    async (_save, writeVersion) => {
      started();
      await held;
      assert.equal(writeVersion, 0);
      if (writeVersion !== version) throw wiped;
      return saved;
    },
    async () => version,
  );
  const attempt = outbox.submit(workout);
  await sending;
  await outbox.eraseAfter(async () => {
    await assert.rejects(outbox.submit(templateLog), /being deleted/);
    assert.equal(await outbox.sync(() => true), false);
    version += 1;
  });
  release();
  assert.equal(await attempt, null);
  assert.equal(data.raw, "[]");
});

test("a lost wipe response cannot rebind an unsent workout to the new version on restart", async () => {
  const data = stored();
  let online = false;
  let version = 2;
  const getVersion = async () => {
    if (!online) throw new Error("Offline");
    return version;
  };
  const send: Dependencies["send"] = async (_save, writeVersion) => {
    assert.equal(writeVersion, 2);
    if (writeVersion !== version) throw wiped;
    return saved;
  };
  const outbox = openOutbox(data, send, getVersion);
  assert.equal(await outbox.submit(templateLog), null);
  online = true;
  await assert.rejects(
    outbox.eraseAfter(async () => {
      version += 1;
      throw new Error("Wipe reply dropped");
    }),
    /Wipe reply dropped/,
  );
  const restarted = openOutbox(data, send, getVersion);
  assert.equal(await restarted.sync(() => true), false);
  assert.equal(data.raw, "[]");
  assert.equal(restarted.getSnapshot().revision, 0);
});

test("a save waiting for the right account stays queued and is sent after sign-in", async () => {
  const data = stored();
  let signedIn = false;
  const outbox = new WorkoutOutbox({
    read: async () => JSON.parse(data.raw),
    write: async (entries) => {
      data.raw = JSON.stringify(entries);
    },
    getWriteVersion: async () => 0,
    send: async () => {
      if (!signedIn) throw new Error("other account");
      return saved;
    },
    onError: () => ({ kind: "pause" }),
  });
  assert.equal(await outbox.submit(workout), null);
  assert.equal(await outbox.sync(() => true), false);
  assert.equal(outbox.getSnapshot().entries.length, 1);
  signedIn = true;
  await outbox.sync(() => true);
  assert.equal(outbox.getSnapshot().entries.length, 0);
});

test("only today's queued one-tap logs block Log for their template", () => {
  const day = localSessionDate(new Date(templateLog.startedAt));
  const live = { ...templateLog, clientId: "c3", input: { ...templateLog.input, source: "live" as const } };
  const failed = { save: { ...templateLog, templateId: "template-2", clientId: "c4" }, error: "Nope" };
  const ids = pendingOneTapTemplateIds([{ save: templateLog }, { save: live }, failed], day);
  assert.deepEqual([...ids], ["template-1"]);
  assert.equal(pendingOneTapTemplateIds([{ save: templateLog }], "2026-12-04").size, 0);
  assert.equal(pendingOneTapTemplateIds([{ save: live }], day).size, 0);
});

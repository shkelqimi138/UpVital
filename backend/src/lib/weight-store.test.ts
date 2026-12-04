// Tests for logging a weight by hand (lib/weight-store.ts): a retried save returns the first entry
// instead of a copy. Runs against an in-memory stand-in for raw_health_samples that keeps its
// unique (user_id, data_source, source_uuid) key; every row here is data_source 'manual'.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { logManualWeight, type Db } from "./weight-store";

type Row = { id: string; userId: string; sampleType: string; sourceUuid: string };

const USER = "00000000-0000-4000-8000-000000000001";
const OTHER_USER = "00000000-0000-4000-8000-000000000002";
const CLIENT_ID = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const INPUT = { weightKg: 80.2, date: "2026-12-04T07:00:00.000Z", clientId: CLIENT_ID };

function standIn(rows: Row[] = []): { db: Db; rows: Row[] } {
  let next = 1;
  const query = async (text: string, params: unknown[]) => {
    if (text.trimStart().startsWith("insert")) {
      const [userId, , , clientId] = params as [string, number, string, string | null];
      const sourceUuid = clientId ?? `random-${next}`;
      if (rows.some((r) => r.userId === userId && r.sourceUuid === sourceUuid)) return { rows: [] };
      const row = { id: `entry-${next++}`, userId, sampleType: "weight", sourceUuid };
      rows.push(row);
      return { rows: [{ id: row.id }] };
    }
    const [userId, sourceUuid] = params as [string, string | null];
    const found = rows.filter(
      (r) => r.userId === userId && r.sampleType === "weight" && r.sourceUuid === sourceUuid,
    );
    return { rows: found.map((r) => ({ id: r.id })) };
  };
  return { db: { query } as unknown as Db, rows };
}

describe("logManualWeight", () => {
  it("adds the entry (201), and a retry with the same clientId returns it (200) without a copy", async () => {
    const { db, rows } = standIn();
    const first = await logManualWeight(db, USER, INPUT);
    assert.ok(first.status === 201);
    assert.deepEqual(await logManualWeight(db, USER, INPUT), { status: 200, id: first.id });
    assert.equal(rows.length, 1);
  });

  it("without a clientId, every save is a new entry", async () => {
    const { db, rows } = standIn();
    const input = { ...INPUT, clientId: null };
    assert.equal((await logManualWeight(db, USER, input)).status, 201);
    assert.equal((await logManualWeight(db, USER, input)).status, 201);
    assert.equal(rows.length, 2);
  });

  it("the same clientId from another user is their own entry", async () => {
    const { db, rows } = standIn();
    await logManualWeight(db, USER, INPUT);
    assert.equal((await logManualWeight(db, OTHER_USER, INPUT)).status, 201);
    assert.equal(rows.length, 2);
  });

  it("409 when a manual entry of another kind already has that id", async () => {
    const { db } = standIn([{ id: "other", userId: USER, sampleType: "height", sourceUuid: CLIENT_ID }]);
    assert.deepEqual(await logManualWeight(db, USER, INPUT), { status: 409 });
  });
});

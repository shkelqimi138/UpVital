// Unit tests for the gym-tracking logic (training.ts). Run with `npm test` (backend) — pure
// functions, no DB, no network.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bestSet,
  buildDraft,
  buildPrefill,
  detectNewPrs,
  estimateOneRepMax,
  parseBodyWeightInput,
  parseExerciseInput,
  parsePersonalRecordInput,
  parseWriteVersion,
  parseSessionInput,
  parseTemplateInput,
  parseTimestamp,
  type LastSet,
} from "./training";

const NOW = new Date("2026-11-30T12:00:00Z");
const EX_A = "11111111-1111-4111-8111-111111111111";
const EX_B = "22222222-2222-4222-8222-222222222222";

const strengthBody = (over: Record<string, unknown> = {}) => ({
  name: "Monday Session",
  startedAt: "2026-11-30T08:00:00Z",
  exercises: [
    {
      exerciseId: EX_A,
      sets: [
        { reps: 12, weightKg: 60 },
        { reps: 12, weightKg: 62.5 },
      ],
    },
  ],
  ...over,
});

describe("estimateOneRepMax", () => {
  it("is the weight itself for a single rep", () => {
    assert.equal(estimateOneRepMax(100, 1), 100);
  });
  it("uses Epley for more reps", () => {
    assert.equal(estimateOneRepMax(60, 12), 60 * (1 + 12 / 30)); // 84
    assert.equal(estimateOneRepMax(100, 5), 100 * (1 + 5 / 30));
  });
  it("is 0 when the set can't make a PR", () => {
    assert.equal(estimateOneRepMax(null, 10), 0); // bodyweight
    assert.equal(estimateOneRepMax(0, 10), 0);
    assert.equal(estimateOneRepMax(80, 0), 0); // failed set
  });
});

describe("bestSet", () => {
  it("picks the highest estimated 1RM among completed weighted sets", () => {
    const b = bestSet([
      { reps: 10, weightKg: 60, completed: true }, // 80
      { reps: 3, weightKg: 75, completed: true }, // 82.5
      { reps: 1, weightKg: 100, completed: false }, // skipped: not completed
      { reps: 20, weightKg: null, completed: true }, // skipped: bodyweight
    ]);
    assert.deepEqual(b, { weightKg: 75, reps: 3, estimatedOneRepMax: 82.5 });
  });
  it("breaks a tie with the heavier weight", () => {
    // 60×15 = 90 and 90×1 = 90
    const b = bestSet([
      { reps: 15, weightKg: 60, completed: true },
      { reps: 1, weightKg: 90, completed: true },
    ]);
    assert.equal(b?.weightKg, 90);
  });
  it("is null when nothing qualifies", () => {
    assert.equal(bestSet([{ reps: 10, weightKg: null, completed: true }]), null);
    assert.equal(bestSet([]), null);
  });
});

describe("detectNewPrs", () => {
  const session = [
    { exerciseId: EX_A, notes: null, sets: [{ reps: 1, weightKg: 100, completed: true }] },
    { exerciseId: EX_B, notes: null, sets: [{ reps: 1, weightKg: 50, completed: true }] },
  ];
  it("reports exercises that beat the previous best", () => {
    const prs = detectNewPrs(session, new Map([[EX_A, 80]]));
    assert.equal(prs.length, 1);
    assert.equal(prs[0].exerciseId, EX_A);
    assert.equal(prs[0].weightKg, 100);
    assert.equal(prs[0].previousEstimatedOneRepMax, 80);
  });
  it("treats a first-ever log as a baseline, not a PR", () => {
    assert.deepEqual(detectNewPrs(session, new Map()), []);
  });
  it("does not report an equal lift", () => {
    assert.deepEqual(
      detectNewPrs(
        session,
        new Map([
          [EX_A, 100],
          [EX_B, 50],
        ]),
      ),
      [],
    );
  });
  it("uses the best set when the same exercise appears twice", () => {
    const twice = [
      { exerciseId: EX_A, notes: null, sets: [{ reps: 1, weightKg: 90, completed: true }] },
      { exerciseId: EX_A, notes: null, sets: [{ reps: 1, weightKg: 110, completed: true }] },
    ];
    const prs = detectNewPrs(twice, new Map([[EX_A, 100]]));
    assert.equal(prs.length, 1);
    assert.equal(prs[0].weightKg, 110);
  });
});

describe("buildPrefill", () => {
  const template = [
    { exerciseId: EX_A, sets: 3, reps: 12, weightKg: 40 },
    { exerciseId: EX_B, sets: 2, reps: 10, weightKg: null },
  ];
  it("uses the template's sets/reps and the template weight when never logged", () => {
    const out = buildPrefill(template, new Map());
    assert.equal(out[0].sets.length, 3);
    assert.deepEqual(out[0].sets[0], { reps: 12, weightKg: 40, completed: true });
    assert.deepEqual(out[1].sets[1], { reps: 10, weightKg: null, completed: true });
  });
  it("reuses last time's weight per set, filling extra sets with the last set's weight", () => {
    const last = new Map<string, LastSet[]>([
      [
        EX_A,
        [
          { reps: 10, weightKg: 60 },
          { reps: 9, weightKg: 62.5 },
        ],
      ],
    ]);
    const out = buildPrefill(template, last);
    assert.deepEqual(
      out[0].sets.map((s) => s.weightKg),
      [60, 62.5, 62.5],
    );
    // Reps stay the template's plan, not last time's.
    assert.deepEqual(
      out[0].sets.map((s) => s.reps),
      [12, 12, 12],
    );
  });
  it("falls back to the template weight when last time was bodyweight", () => {
    const last = new Map<string, LastSet[]>([[EX_A, [{ reps: 10, weightKg: null }]]]);
    assert.equal(buildPrefill(template, last)[0].sets[0].weightKg, 40);
  });
});

describe("parseTimestamp", () => {
  it("normalizes a valid ISO string", () => {
    assert.equal(parseTimestamp("2026-11-30T09:00:00+01:00", NOW), "2026-11-30T08:00:00.000Z");
  });
  it("rejects garbage, the far past and the future", () => {
    assert.equal(parseTimestamp("yesterday", NOW), undefined);
    assert.equal(parseTimestamp("1999-12-31T00:00:00Z", NOW), undefined);
    assert.equal(parseTimestamp("2026-12-02T00:00:00Z", NOW), undefined);
    assert.equal(parseTimestamp(12345, NOW), undefined);
  });
});

describe("parseSessionInput", () => {
  it("accepts a strength session and fills defaults", () => {
    const r = parseSessionInput(strengthBody(), NOW);
    assert.ok(r.ok);
    assert.equal(r.value.kind, "strength");
    assert.equal(r.value.source, "manual");
    assert.equal(r.value.templateId, null);
    assert.equal(r.value.exercises[0].sets[1].weightKg, 62.5);
    assert.equal(r.value.exercises[0].sets[0].completed, true);
  });
  it("defaults startedAt to now", () => {
    const r = parseSessionInput(strengthBody({ startedAt: undefined }), NOW);
    assert.ok(r.ok);
    assert.equal(r.value.startedAt, NOW.toISOString());
  });
  it("accepts a timed session (kickboxing, 1 hour)", () => {
    const r = parseSessionInput(
      { kind: "timed", name: "Kickboxing", activity: "Kickboxing", durationSeconds: 3600 },
      NOW,
    );
    assert.ok(r.ok);
    assert.deepEqual(r.value.exercises, []);
  });
  it("rejects a timed session without a length, or with exercises", () => {
    assert.equal(parseSessionInput({ kind: "timed", name: "Kickboxing" }, NOW).ok, false);
    assert.equal(
      parseSessionInput(
        { kind: "timed", name: "K", durationSeconds: 60, exercises: [{ exerciseId: EX_A }] },
        NOW,
      ).ok,
      false,
    );
  });
  it("rejects bad input with a readable message", () => {
    const cases: Record<string, unknown>[] = [
      strengthBody({ name: "  " }),
      strengthBody({ name: "x".repeat(61) }),
      strengthBody({ kind: "cardio" }),
      strengthBody({ exercises: [] }),
      strengthBody({ exercises: [{ exerciseId: "not-a-uuid", sets: [{ reps: 1 }] }] }),
      strengthBody({ exercises: [{ exerciseId: EX_A, sets: [] }] }),
      strengthBody({ exercises: [{ exerciseId: EX_A, sets: [{ reps: 1.5 }] }] }),
      strengthBody({ exercises: [{ exerciseId: EX_A, sets: [{ reps: 5, weightKg: 1001 }] }] }),
      strengthBody({ exercises: [{ exerciseId: EX_A, sets: [{ reps: 5, weightKg: -1 }] }] }),
      strengthBody({ exercises: [{ exerciseId: EX_A, sets: [{ reps: 5, weightKg: "60" }] }] }),
      strengthBody({ startedAt: "2027-01-01T00:00:00Z" }),
      strengthBody({ templateId: "abc" }),
      strengthBody({ source: "watch" }),
      strengthBody({ durationSeconds: 86_401 }),
    ];
    for (const body of cases) {
      const r = parseSessionInput(body, NOW);
      assert.equal(r.ok, false, JSON.stringify(body));
      if (!r.ok) assert.ok(r.error.length > 0);
    }
    assert.equal(parseSessionInput(null, NOW).ok, false);
  });
  it("takes an optional clientId (UUID) for duplicate protection", () => {
    const r = parseSessionInput(strengthBody({ clientId: EX_B.toUpperCase() }), NOW);
    assert.ok(r.ok);
    assert.equal(r.value.clientId, EX_B);
    const none = parseSessionInput(strengthBody(), NOW);
    assert.ok(none.ok);
    assert.equal(none.value.clientId, null);
    assert.equal(parseSessionInput(strengthBody({ clientId: "tap-1" }), NOW).ok, false);
  });
  it("caps exercises and sets", () => {
    const tooManySets = { exerciseId: EX_A, sets: Array.from({ length: 21 }, () => ({ reps: 1 })) };
    assert.equal(parseSessionInput(strengthBody({ exercises: [tooManySets] }), NOW).ok, false);
    const ex = { exerciseId: EX_A, sets: [{ reps: 1 }] };
    assert.equal(parseSessionInput(strengthBody({ exercises: Array(31).fill(ex) }), NOW).ok, false);
    assert.equal(parseSessionInput(strengthBody({ exercises: Array(30).fill(ex) }), NOW).ok, true);
  });
});

describe("parseSessionInput with an Apple Health workout (Phase 6)", () => {
  const W = "33333333-3333-4333-8333-333333333333";
  it("keeps the workout id and ignores the client's start and length", () => {
    const r = parseSessionInput(
      strengthBody({ healthWorkoutId: W.toUpperCase(), startedAt: "not a date", durationSeconds: 3120.4 }),
      NOW,
    );
    assert.ok(r.ok);
    assert.equal(r.value.healthWorkoutId, W);
    assert.equal(r.value.durationSeconds, null);
    assert.equal(r.value.startedAt, NOW.toISOString());
    const over = parseSessionInput(strengthBody({ healthWorkoutId: W, durationSeconds: 90000 }), NOW);
    assert.ok(over.ok);
  });
  it("lets a timed Health session leave the length to the server", () => {
    const r = parseSessionInput({ kind: "timed", name: "Boxing", exercises: [], healthWorkoutId: W }, NOW);
    assert.ok(r.ok);
    assert.equal(r.value.durationSeconds, null);
  });
  it("rejects a bad workout id, and without one timed still needs a length", () => {
    assert.equal(parseSessionInput(strengthBody({ healthWorkoutId: "w1" }), NOW).ok, false);
    assert.equal(parseSessionInput({ kind: "timed", name: "Boxing", exercises: [] }, NOW).ok, false);
  });
});

describe("parseTemplateInput", () => {
  it("accepts a strength template and normalizes weekdays", () => {
    const r = parseTemplateInput({
      name: "Monday Session",
      weekdays: [5, 1, 1],
      exercises: [{ exerciseId: EX_A, sets: 3, reps: 12, weightKg: null }],
    });
    assert.ok(r.ok);
    assert.deepEqual(r.value.weekdays, [1, 5]);
    assert.equal(r.value.kind, "strength");
  });
  it("accepts a timed template", () => {
    const r = parseTemplateInput({ name: "Kickboxing", kind: "timed", defaultDurationMinutes: 60 });
    assert.ok(r.ok);
    assert.equal(r.value.defaultDurationMinutes, 60);
  });
  it("rejects bad weekdays, sets and an empty strength template", () => {
    const base = { name: "T", exercises: [{ exerciseId: EX_A, sets: 3, reps: 10 }] };
    assert.equal(parseTemplateInput({ ...base, weekdays: [0] }).ok, false);
    assert.equal(parseTemplateInput({ ...base, weekdays: [8] }).ok, false);
    assert.equal(parseTemplateInput({ ...base, weekdays: "monday" }).ok, false);
    assert.equal(
      parseTemplateInput({ ...base, exercises: [{ exerciseId: EX_A, sets: 0, reps: 10 }] }).ok,
      false,
    );
    assert.equal(parseTemplateInput({ name: "T", exercises: [] }).ok, false);
    assert.equal(parseTemplateInput({ name: "T", kind: "timed", defaultDurationMinutes: 0 }).ok, false);
  });
});

describe("parseExerciseInput", () => {
  it("requires name and category on create", () => {
    assert.equal(parseExerciseInput({ name: "Cable Curl" }).ok, false);
    const r = parseExerciseInput({ name: " Cable Curl ", category: "Arms", muscle: "" });
    assert.ok(r.ok);
    assert.equal(r.value.name, "Cable Curl");
    assert.equal(r.value.muscle, null);
  });
  it("in partial mode takes only the fields present", () => {
    const r = parseExerciseInput({ muscle: "Biceps" }, true);
    assert.ok(r.ok);
    assert.deepEqual(r.value, { muscle: "Biceps" });
    assert.equal(parseExerciseInput({}, true).ok, false);
    assert.equal(parseExerciseInput({ name: "" }, true).ok, false);
  });
});

describe("parsePersonalRecordInput", () => {
  it("accepts a PR entered by hand, defaulting reps to 1", () => {
    const r = parsePersonalRecordInput({ exerciseId: EX_A, weightKg: 100, achievedOn: "2026-11-01" }, NOW);
    assert.ok(r.ok);
    assert.equal(r.value.reps, 1);
    assert.equal(r.value.clientId, null);
    assert.equal(r.value.writeVersion, undefined);
  });
  it("requires a valid id and data version together for a retryable PR save", () => {
    const record = { exerciseId: EX_A, weightKg: 100, achievedOn: "2026-11-01" };
    const r = parsePersonalRecordInput({ ...record, clientId: EX_B, writeVersion: 0 }, NOW);
    assert.ok(r.ok);
    assert.equal(r.value.clientId, EX_B);
    assert.equal(r.value.writeVersion, 0);
    for (const retry of [
      { clientId: EX_B },
      { writeVersion: 0 },
      { clientId: "not-a-uuid", writeVersion: 0 },
      { clientId: EX_B, writeVersion: -1 },
    ]) {
      assert.equal(parsePersonalRecordInput({ ...record, ...retry }, NOW).ok, false);
    }
  });
  it("rejects a day that doesn't exist instead of letting Postgres 500", () => {
    assert.equal(
      parsePersonalRecordInput({ exerciseId: EX_A, weightKg: 80, achievedOn: "2026-02-30" }, NOW).ok,
      false,
    );
  });
  it("rejects zero weight, a bad date and a future date", () => {
    assert.equal(
      parsePersonalRecordInput({ exerciseId: EX_A, weightKg: 0, achievedOn: "2026-11-01" }, NOW).ok,
      false,
    );
    assert.equal(
      parsePersonalRecordInput({ exerciseId: EX_A, weightKg: 80, achievedOn: "1/11/2026" }, NOW).ok,
      false,
    );
    assert.equal(
      parsePersonalRecordInput({ exerciseId: EX_A, weightKg: 80, achievedOn: "2027-01-01" }, NOW).ok,
      false,
    );
  });
});

describe("parseBodyWeightInput", () => {
  it("accepts a sensible body weight and defaults the date to now", () => {
    const r = parseBodyWeightInput({ weightKg: 82.456 }, NOW);
    assert.ok(r.ok);
    assert.equal(r.value.weightKg, 82.46);
    assert.equal(r.value.date, NOW.toISOString());
  });
  it("rejects out-of-range weights", () => {
    assert.equal(parseBodyWeightInput({ weightKg: 5 }, NOW).ok, false);
    assert.equal(parseBodyWeightInput({ weightKg: 500 }, NOW).ok, false);
    assert.equal(parseBodyWeightInput({ weightKg: "80" }, NOW).ok, false);
  });
  it("takes an optional clientId (a UUID, lower-cased) so a retried save isn't logged twice", () => {
    const id = "6F9619FF-8B86-4D11-B42D-00C04FC964FF";
    const r = parseBodyWeightInput({ weightKg: 80, clientId: id }, NOW);
    assert.ok(r.ok);
    assert.equal(r.value.clientId, id.toLowerCase());
    const none = parseBodyWeightInput({ weightKg: 80 }, NOW);
    assert.ok(none.ok);
    assert.equal(none.value.clientId, null);
    assert.equal(parseBodyWeightInput({ weightKg: 80, clientId: "not-a-uuid" }, NOW).ok, false);
    assert.equal(parseBodyWeightInput({ weightKg: 80, clientId: null }, NOW).ok, false);
  });
});

describe("buildDraft (Today, Log and Start)", () => {
  const template = {
    id: "tpl-1",
    kind: "strength" as const,
    name: "Push Day",
    activity: null,
    defaultDurationMinutes: 45,
    exercises: [
      { exerciseId: "bench", sets: 2, reps: 5, weightKg: 60, name: "Bench Press", category: "Chest" },
      { exerciseId: "dip", sets: 1, reps: 8, weightKg: null, name: "Dip", category: "Chest" },
    ],
  };

  it("keeps the plan, uses your last weights and labels each exercise", () => {
    const draft = buildDraft(template, new Map([["bench", [{ reps: 5, weightKg: 70 }]]]));
    assert.equal(draft.templateId, "tpl-1");
    assert.equal(draft.durationSeconds, 2700);
    assert.deepEqual(
      draft.exercises.map((e) => [e.name, e.category, e.sets.map((x) => x.weightKg)]),
      [
        ["Bench Press", "Chest", [70, 70]],
        ["Dip", "Chest", [null]],
      ],
    );
  });

  it("has no duration when the template has no usual length", () => {
    assert.equal(buildDraft({ ...template, defaultDurationMinutes: null }, new Map()).durationSeconds, null);
  });
});

describe("parseWriteVersion", () => {
  it("accepts a missing version or a whole number from 0", () => {
    assert.deepEqual(parseWriteVersion(undefined), { ok: true, value: undefined });
    assert.deepEqual(parseWriteVersion(0), { ok: true, value: 0 });
    assert.deepEqual(parseWriteVersion(7), { ok: true, value: 7 });
  });

  it("rejects anything else", () => {
    for (const bad of [-1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) {
      assert.equal(parseWriteVersion(bad).ok, false, String(bad));
    }
  });
});

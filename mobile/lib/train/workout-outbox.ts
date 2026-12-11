// Persistent workout delivery shared by Today, Train, and the workout forms. The app supplies
// storage and the API adapter so retries and concurrency can be tested without React Native.
import type { NewPr, SaveResult, SessionInput } from "../api/training-sessions";
import { localSessionDate } from "./session-format";
import type { SaveErrorAction } from "./workout-save-errors";

export type WorkoutSave = {
  clientId: string;
  name: string;
  startedAt: string;
  templateId: string | null;
} & (
  | { kind: "template"; templateId: string; durationSeconds?: number; healthWorkoutId?: string }
  | { kind: "session"; input: SessionInput }
);

export type OutboxEntry = { save: WorkoutSave; error?: string; writeVersion?: number };
type Entry = OutboxEntry;
type Snapshot = {
  entries: readonly Entry[];
  foregroundId: string | null;
  revision: number;
  celebrations: readonly NewPr[][];
  resolvedHealthWorkoutIds: ReadonlySet<string>;
  healthWorkoutNotice: { message: string } | null;
};

type OutboxDependencies = {
  read: () => Promise<Entry[]>;
  write: (entries: readonly Entry[]) => Promise<void>;
  getWriteVersion: () => Promise<number>;
  send: (save: WorkoutSave, writeVersion: number) => Promise<SaveResult>;
  onError: (error: unknown) => SaveErrorAction;
};

export function healthWorkoutIdForSave(save: WorkoutSave): string | undefined {
  return save.kind === "session" ? save.input.healthWorkoutId : save.healthWorkoutId;
}

/** Templates with a one-tap Log for `day` (YYYY-MM-DD, phone time) still waiting to sync. Today and
 * Train both disable Log for these, so one tap can't queue the same workout twice. */
export function pendingOneTapTemplateIds(entries: readonly OutboxEntry[], day: string): Set<string> {
  const ids = new Set<string>();
  for (const { save, error } of entries) {
    if (
      !error &&
      (save.kind === "session" ? save.input.source === "one_tap" : !!save.healthWorkoutId) &&
      save.templateId !== null &&
      localSessionDate(new Date(save.startedAt)) === day
    ) {
      ids.add(save.templateId);
    }
  }
  return ids;
}

export const EMPTY_OUTBOX: Snapshot = {
  entries: [],
  foregroundId: null,
  revision: 0,
  celebrations: [],
  resolvedHealthWorkoutIds: new Set(),
  healthWorkoutNotice: null,
};

export class WorkoutOutbox {
  private state = EMPTY_OUTBOX;
  private listeners = new Set<() => void>();
  private loaded = false;
  private writes = Promise.resolve();
  private submissions = new Map<string, Promise<SaveResult | null>>();
  private syncing = false;
  private erasing = false;
  private generation = 0;

  constructor(private readonly deps: OutboxDependencies) {}

  getSnapshot = () => this.state;

  /** A queued or background save retains its payload even if the server rejects it. */
  canReplaceDraft(clientId: string): boolean {
    return (
      this.state.foregroundId !== clientId &&
      this.state.entries.some(({ save, error }) => !error && save.clientId === clientId)
    );
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(change: Partial<Snapshot>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation);
    this.writes = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private async read(generation: number) {
    if (this.loaded || generation !== this.generation) return;
    const entries = await this.deps.read();
    if (generation !== this.generation) return;
    this.loaded = true;
    this.publish({ entries });
  }

  load() {
    const generation = this.generation;
    return this.serialize(() => this.read(generation));
  }

  private async change(generation: number, update: (entries: readonly Entry[]) => readonly Entry[]) {
    return this.serialize(async () => {
      await this.read(generation);
      if (generation !== this.generation) return false;
      const entries = update(this.state.entries);
      if (entries !== this.state.entries) {
        await this.deps.write(entries);
        if (generation !== this.generation) return false;
        this.publish({ entries });
      }
      return true;
    });
  }

  /** Returns a session for a confirmed save, or null if sync will finish it or the suggestion is gone. */
  submit(save: WorkoutSave): Promise<SaveResult | null> {
    if (this.erasing) return Promise.reject(new Error("Workout data is being deleted."));
    const existing = this.submissions.get(save.clientId);
    if (existing) return existing;
    const pending = this.submitOnce(save).finally(() => {
      if (this.submissions.get(save.clientId) === pending) this.submissions.delete(save.clientId);
    });
    this.submissions.set(save.clientId, pending);
    return pending;
  }

  private async submitOnce(save: WorkoutSave): Promise<SaveResult | null> {
    const generation = this.generation;
    const foreground = !this.syncing && this.state.foregroundId === null;
    if (foreground) this.publish({ foregroundId: save.clientId });
    try {
      let entry: Entry = { save };
      const kept = await this.change(generation, (entries) => {
        const existing = entries.find((item) => item.save.clientId === save.clientId);
        if (existing) {
          entry = existing;
          return entries;
        }
        return [...entries, entry];
      });
      if (!kept) throw new Error("Workout save interrupted.");
      if (entry.error) throw new Error(entry.error);
      // Deliver in queue order. A second submission can be written while the first is uploading.
      if (!foreground || this.state.entries.find((item) => !item.error) !== entry) return null;
      const result = await this.deliver(entry, generation, true);
      return typeof result === "object" ? result : null;
    } finally {
      if (foreground && generation === this.generation) this.publish({ foregroundId: null });
    }
  }

  private async deliver(entry: Entry, generation: number, foreground: boolean) {
    const id = entry.save.clientId;
    const healthId = healthWorkoutIdForSave(entry.save);
    const remove = (entries: readonly Entry[]) => entries.filter((item) => item.save.clientId !== id);
    let result: SaveResult | null = null;
    let healthMessage: string | undefined;
    try {
      const version = entry.writeVersion ?? (await this.deps.getWriteVersion());
      if (this.erasing || generation !== this.generation) return "pause";
      if (entry.writeVersion === undefined) {
        const kept = await this.change(generation, (entries) =>
          entries.map((item) => (item.save.clientId === id ? { ...item, writeVersion: version } : item)),
        );
        if (!kept || this.erasing) return "pause";
      }
      result = await this.deps.send(entry.save, version);
    } catch (error) {
      if (generation !== this.generation) return "pause";
      const disposition = this.deps.onError(error);
      if (disposition.kind === "resolve_health") {
        healthMessage = disposition.message;
      } else if (disposition.kind === "discard") {
        await this.change(generation, remove);
        if (foreground) throw error;
        return "rejected";
      } else if (disposition.kind !== "reject") {
        return disposition.kind;
      } else if (foreground) {
        await this.change(generation, remove);
        throw error;
      } else {
        await this.change(generation, (entries) =>
          entries.map((item) => (item.save.clientId === id ? { ...item, error: disposition.message } : item)),
        );
        return "rejected";
      }
    }

    try {
      if (!(await this.change(generation, remove)) || generation !== this.generation) return "pause";
    } catch {
      // Keep the durable entry until the phone can record the server's outcome.
      return "retry";
    }
    this.publish({
      ...this.resolveHealthWorkout(healthId),
      revision: this.state.revision + 1,
      ...(healthMessage ? { healthWorkoutNotice: { message: healthMessage } } : {}),
      celebrations:
        !foreground && result?.newPrs.length
          ? [...this.state.celebrations, result.newPrs]
          : this.state.celebrations,
    });
    return result ?? "resolved";
  }

  /** Returns whether another attempt is needed while the app is online. */
  async sync(canSend: () => boolean): Promise<boolean> {
    if (this.erasing) return false;
    if (this.syncing || this.state.foregroundId !== null) return true;
    this.syncing = true;
    const generation = this.generation;
    try {
      await this.load();
      while (!this.erasing && generation === this.generation && canSend()) {
        const entry = this.state.entries.find((item) => !item.error);
        if (!entry) return false;
        const result = await this.deliver(entry, generation, false);
        if (result === "retry") return true;
        if (result === "pause") return false;
      }
      return false;
    } finally {
      this.syncing = false;
    }
  }

  retry(clientId: string) {
    return this.change(this.generation, (entries) =>
      entries.map((entry) =>
        entry.error && entry.save.clientId === clientId ? { ...entry, error: undefined } : entry,
      ),
    );
  }

  dismissFailure(clientId: string) {
    return this.change(this.generation, (entries) =>
      entries.filter((entry) => !entry.error || entry.save.clientId !== clientId),
    );
  }

  dismissCelebration() {
    this.publish({ celebrations: this.state.celebrations.slice(1) });
  }

  private resolveHealthWorkout(id: string | undefined): Partial<Snapshot> {
    // Keep a completed save off Today while a refresh is in flight or still showing its cache.
    return id ? { resolvedHealthWorkoutIds: new Set([...this.state.resolvedHealthWorkoutIds, id]) } : {};
  }

  reconcileHealthWorkouts(suggestedIds: ReadonlySet<string>) {
    const resolved = this.state.resolvedHealthWorkoutIds;
    const remaining = new Set([...resolved].filter((id) => suggestedIds.has(id)));
    if (remaining.size !== resolved.size) this.publish({ resolvedHealthWorkoutIds: remaining });
  }

  allowHealthWorkout(id: string) {
    const resolved = new Set(this.state.resolvedHealthWorkoutIds);
    if (resolved.delete(id)) this.publish({ resolvedHealthWorkoutIds: resolved });
  }

  dismissHealthWorkoutNotice(notice: Snapshot["healthWorkoutNotice"]) {
    if (notice === this.state.healthWorkoutNotice) this.publish({ healthWorkoutNotice: null });
  }

  /** Hold new uploads during deletion. Pin unsent entries too, in case the wipe commits but
   * its reply is lost and the phone has to reconcile them on its next sync. */
  async eraseAfter(erase: () => Promise<void>): Promise<void> {
    if (this.erasing) throw new Error("Workout data is already being deleted.");
    this.erasing = true;
    try {
      const generation = this.generation;
      await this.load();
      if (this.state.entries.some((item) => item.writeVersion === undefined)) {
        const version = await this.deps.getWriteVersion();
        await this.change(generation, (entries) =>
          entries.map((item) =>
            item.writeVersion === undefined ? { ...item, writeVersion: version } : item,
          ),
        );
      }
      await erase();
      await this.clear();
    } finally {
      this.erasing = false;
      this.publish({});
    }
  }

  /** Adds workouts moved over from another account on this phone (a guest merged into this
   * account, Phase 4b). Ones already queued here (same client id) are skipped. */
  adopt(entries: readonly Entry[]): Promise<boolean> {
    return this.change(this.generation, (current) => {
      const queued = new Set(current.map(({ save }) => save.clientId));
      const added = entries.filter(({ save }) => !queued.has(save.clientId));
      return added.length ? [...current, ...added] : current;
    });
  }

  /** Drops the queue on this phone only, without asking the server: for an account that's
   * already confirmed deleted. */
  discard(): Promise<void> {
    return this.clear();
  }

  private clear() {
    this.generation += 1;
    this.loaded = false;
    this.submissions.clear();
    this.publish({ ...EMPTY_OUTBOX, revision: this.state.revision + 1 });
    return this.serialize(() => this.deps.write([]));
  }
}

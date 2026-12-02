// Storage and change notifications for the live workout that Train offers to resume.
import { parseLiveDraft, type LiveDraft } from "./live-draft";

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<unknown>;
  removeItem: (key: string) => Promise<unknown>;
};

const key = (userId: string) => `upvital.cache.v1.${userId}:live-workout`;

export function createLiveDraftStorage(
  storage: Storage,
  cancelRestAlert: (id: string | null) => Promise<void>,
) {
  const listeners = new Set<(userId: string, draft: LiveDraft | null) => void>();
  let writing = Promise.resolve();

  async function read(userId: string) {
    return parseLiveDraft(await storage.getItem(key(userId)));
  }

  // Serialize reads that precede writes so a late Finish can't clear a replacement draft.
  function mutate(userId: string, operation: () => Promise<LiveDraft | null | undefined>) {
    writing = writing.then(async () => {
      try {
        const draft = await operation();
        if (draft !== undefined) for (const listener of listeners) listener(userId, draft);
      } catch {
        // A disk error must never break the workout on screen.
      }
    });
    return writing;
  }

  function subscribeLiveDraft(listener: (userId: string, draft: LiveDraft | null) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  async function loadLiveDraft(userId: string): Promise<LiveDraft | null> {
    try {
      await writing;
      return await read(userId);
    } catch {
      return null;
    }
  }

  function saveLiveDraft(userId: string, draft: LiveDraft, onlyIfCurrent = false): Promise<void> {
    return mutate(userId, async () => {
      if (onlyIfCurrent && (await read(userId))?.clientId !== draft.clientId) return;
      await storage.setItem(key(userId), JSON.stringify(draft));
      return draft;
    });
  }

  async function clearLiveDraft(userId: string, clientId: string): Promise<void> {
    let restNotificationId: string | null = null;
    await mutate(userId, async () => {
      const current = await read(userId);
      if (current?.clientId !== clientId) return;
      await storage.removeItem(key(userId));
      restNotificationId = current.restNotificationId;
      return null;
    });
    void cancelRestAlert(restNotificationId);
  }

  return { subscribeLiveDraft, loadLiveDraft, saveLiveDraft, clearLiveDraft };
}

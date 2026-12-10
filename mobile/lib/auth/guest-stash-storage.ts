// Durable storage for pending guest handoffs. The pointer changes after the new copy is verified,
// so an interrupted Keychain write leaves the previous handoffs available.
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
};

export function createGuestStashStorage<T>(key: string, secrets: Storage, index: Storage) {
  const pointer = `${key}.active`;
  const first = `${key}.a`;
  const second = `${key}.b`;

  async function read(): Promise<T[]> {
    const current = await index.getItem(pointer);
    const raw = await secrets.getItem(current ?? key);
    if (raw === null) {
      if (current !== null) throw new Error("Couldn't read this phone's pending workouts. Please try again.");
      return [];
    }
    const value = JSON.parse(raw) as T | T[];
    return Array.isArray(value) ? value : [value];
  }

  async function write(entries: T[]): Promise<void> {
    const current = await index.getItem(pointer);
    const slot = current === first ? second : first;
    const raw = JSON.stringify(entries);
    await secrets.setItem(slot, raw);
    if ((await secrets.getItem(slot)) !== raw) {
      throw new Error("Couldn't save on this phone. Please try again.");
    }
    await index.setItem(pointer, slot);
    await secrets.removeItem(current ?? key);
  }

  // The app keeps the guest before activating the account, so a restart after a successful
  // switch can still find it. Restore the old list if the session switch fails.
  async function activate(previous: T[], next: T[], switchSession: () => Promise<void>): Promise<void> {
    try {
      await write(next);
      await switchSession();
    } catch (error) {
      await write(previous);
      throw error;
    }
  }

  return { read, write, activate };
}

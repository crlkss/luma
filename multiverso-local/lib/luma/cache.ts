export interface CacheStorage {
  read(key: string, now: number): string | undefined;
  write(key: string, data: string, expiresAt: number): void;
  clear(): void;
  prune(now: number, limit: number): number;
}

export function createMetadataCache(storage: CacheStorage, now = Date.now) {
  const pending = new Map<string, Promise<unknown>>();
  let pruneAfter = 0;
  let generation = 0;

  return {
    clear() {
      storage.clear();
      generation++;
      pending.clear();
      pruneAfter = 0;
    },
    async get<T>(key: string, load: () => Promise<T>, seconds: number, shared = true): Promise<T> {
      const existing = shared ? pending.get(key) : undefined;
      if (existing) return existing as Promise<T>;

      const stored = storage.read(key, now());
      if (stored !== undefined) {
        try { return JSON.parse(stored) as T; }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      }

      const revision = generation;
      const task = Promise.resolve().then(load).then(value => {
        if (generation !== revision) return value;
        const serialized = JSON.stringify(value);
        if (serialized === undefined) return value;
        const time = now();
        storage.write(key, serialized, time + seconds * 1000);
        if (time >= pruneAfter) {
          const removed = storage.prune(time, 128);
          pruneAfter = time + (removed === 128 ? 5000 : 60000);
        }
        return value;
      }).finally(() => {
        if (pending.get(key) === task) pending.delete(key);
      });
      if (shared) pending.set(key, task);
      return task;
    },
  };
}

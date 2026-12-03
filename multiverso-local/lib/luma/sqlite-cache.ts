import type { DatabaseSync } from "node:sqlite";
import { createMetadataCache } from "./cache";

export function sqliteMetadataCache(database: DatabaseSync) {
  database.exec("CREATE INDEX IF NOT EXISTS metadata_cache_expiration ON metadata_cache(expires_at)");
  const read = database.prepare("SELECT data FROM metadata_cache WHERE key=? AND expires_at>?");
  const write = database.prepare("INSERT INTO metadata_cache(key,data,expires_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at");
  const prune = database.prepare("DELETE FROM metadata_cache WHERE key IN (SELECT key FROM metadata_cache WHERE expires_at<=? ORDER BY expires_at LIMIT ?)");
  const clear = database.prepare("DELETE FROM metadata_cache");
  return createMetadataCache({
    read: (key, now) => read.get(key, now)?.data as string | undefined,
    write: (key, data, expiresAt) => { write.run(key, data, expiresAt); },
    clear: () => { clear.run(); },
    prune: (now, limit) => Number(prune.run(now, limit).changes),
  });
}

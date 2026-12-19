import type { DatabaseSync } from "node:sqlite";

export type CloudChange = {
  namespace: string;
  id: string;
  data: string | null;
  revision?: number;
  sequence?: number;
  authoredAt?: number;
};

export function initializeCloudStorage(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_profiles (
      id TEXT PRIMARY KEY,
      locked INTEGER NOT NULL,
      cursor INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS cloud_outbox (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL, id TEXT NOT NULL, data TEXT, authored_at INTEGER NOT NULL,
      UNIQUE (namespace,id)
    );
    CREATE TABLE IF NOT EXISTS cloud_applying (flag INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS cloud_link (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cloud_profile_links (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cloud_profile_imports (local_id TEXT PRIMARY KEY, cloud_id TEXT NOT NULL);
  `);
  db.exec(`
    INSERT OR IGNORE INTO cloud_profile_links(id,data)
    SELECT profiles.id,link.data FROM cloud_profiles profiles JOIN cloud_link link ON link.id=1;
  `);
  for (const [event, row, data] of [
    ["INSERT", "new", "new.data"], ["UPDATE", "new", "new.data"], ["DELETE", "old", "NULL"],
  ]) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS cloud_documents_${event} AFTER ${event} ON documents
      WHEN substr(${row}.namespace,1,instr(${row}.namespace,':')-1) IN ('progress','watchlist','watchnotes')
        AND EXISTS (SELECT 1 FROM cloud_profiles WHERE id=substr(${row}.namespace,instr(${row}.namespace,':')+1))
        AND NOT EXISTS (SELECT 1 FROM cloud_applying)
      BEGIN
        DELETE FROM cloud_outbox WHERE namespace=${row}.namespace AND id=${row}.id;
        INSERT INTO cloud_outbox(namespace,id,data,authored_at)
        VALUES(${row}.namespace,${row}.id,${data},CAST(unixepoch('subsec')*1000 AS INTEGER));
      END;
    `);
  }
}

export function profileRows(db: DatabaseSync, id: string) {
  return db.prepare("SELECT namespace,id,data FROM documents WHERE namespace IN (?,?,?)")
    .all(...["progress", "watchlist", "watchnotes"].map(kind => `${kind}:${id}`)) as CloudChange[];
}

export function rememberProfileImport(db: DatabaseSync, localId: string, cloudId: string) {
  db.prepare("INSERT OR IGNORE INTO cloud_profile_imports(local_id,cloud_id) VALUES(?,?)").run(localId, cloudId);
}

export function findLegacyProfileImports(db: DatabaseSync) {
  return db.prepare(`
    SELECT local.id AS local_id, min(cloud.id) AS cloud_id
    FROM documents local
    JOIN documents cloud ON cloud.namespace='profiles' AND cloud.id<>local.id
      AND json_extract(cloud.data,'$.name')=json_extract(local.data,'$.name')
      AND json_extract(cloud.data,'$.avatar')=json_extract(local.data,'$.avatar')
    JOIN cloud_profiles cp ON cp.id=cloud.id
    WHERE local.namespace='profiles' AND local.id NOT IN (SELECT id FROM cloud_profiles)
      AND local.id NOT IN (SELECT local_id FROM cloud_profile_imports)
      AND length(json_extract(local.data,'$.avatar'))>0
      AND (SELECT count(*) FROM documents saved WHERE saved.namespace IN
        ('progress:'||local.id,'watchlist:'||local.id,'watchnotes:'||local.id))>=2
      AND NOT EXISTS (
        SELECT 1 FROM documents saved WHERE saved.namespace IN
          ('progress:'||local.id,'watchlist:'||local.id,'watchnotes:'||local.id)
        AND NOT EXISTS (
          SELECT 1 FROM documents copied WHERE copied.id=saved.id
            AND copied.namespace=substr(saved.namespace,1,instr(saved.namespace,':'))||cloud.id
            AND copied.data=saved.data
        )
      )
    GROUP BY local.id HAVING count(*)=1
  `).all() as {local_id:string;cloud_id:string}[];
}

export function transaction(db: DatabaseSync, run: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try { run(); db.exec("COMMIT"); }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}

import Database from 'better-sqlite3';

export type Db = Database.Database;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE series (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE characters (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE backgrounds (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE episodes (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    data TEXT NOT NULL,
    UNIQUE (series_id, number)
  );
  CREATE TABLE render_jobs (
    id TEXT PRIMARY KEY,
    episode_id TEXT NOT NULL,
    status TEXT NOT NULL,
    not_before TEXT,
    error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_episodes_series ON episodes (series_id, number);
  CREATE INDEX idx_render_jobs_status ON render_jobs (status, created_at);
  `,
];

export function openDb(file: string | ':memory:'): Db {
  const db = new Database(file);
  if (file !== ':memory:') db.pragma('journal_mode = WAL');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

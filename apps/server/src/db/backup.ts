import fs from 'node:fs';
import path from 'node:path';
import type { Db } from './db';
import type { Settings } from '@clip/core';

interface BackupTarget {
  db: Db;
  settings: { update(patch: Partial<Settings>): Settings };
}

const p2 = (n: number) => String(n).padStart(2, '0');

/**
 * Copies app.db to `<dataDir>/backup/app-<YYYYMMDD-HHmmss>.db` and marks `schemaVersion: 2`.
 * Callers invoke it only while `schemaVersion < 2`, so it runs once. VACUUM INTO is a synchronous,
 * transaction-consistent copy (better-sqlite3's db.backup() is async and cannot gate a sync write).
 */
export function backupBeforeV2(dataDir: string, repos: BackupTarget, at: Date = new Date()): void {
  const dir = path.join(dataDir, 'backup');
  fs.mkdirSync(dir, { recursive: true });
  const stamp =
    `${at.getFullYear()}${p2(at.getMonth() + 1)}${p2(at.getDate())}-` +
    `${p2(at.getHours())}${p2(at.getMinutes())}${p2(at.getSeconds())}`;
  const target = path.join(dir, `app-${stamp}.db`);
  if (fs.existsSync(target)) fs.rmSync(target);
  repos.db.prepare('VACUUM INTO ?').run(target);
  repos.settings.update({ schemaVersion: 2 });
}

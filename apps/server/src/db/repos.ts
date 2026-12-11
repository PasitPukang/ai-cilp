import crypto from 'node:crypto';
import {
  BackgroundSchema,
  CharacterSchema,
  EpisodeSchema,
  ScriptSchema,
  SeriesSchema,
  SettingsSchema,
  type Background,
  type Character,
  type Episode,
  type EpisodeStatus,
  type Script,
  type Series,
  type Settings,
} from '@clip/core';
import type { z } from 'zod';
import type { Db } from './db';

export class NotFoundError extends Error {
  constructor(message = 'ไม่พบข้อมูล') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class LockedError extends Error {
  constructor(message = 'ตัวละครนี้ถูกล็อกแล้ว แก้หน้าตาไม่ได้') {
    super(message);
    this.name = 'LockedError';
  }
}

export type RenderJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface RenderJob {
  id: string;
  episodeId: string;
  status: RenderJobStatus;
  notBefore: string | null;
  error: string | null;
  createdAt: string;
}

export interface ReposOptions {
  /** Injectable clock for tests. */
  now?: () => Date;
  /** Runs before the first v2-shaped write (series/characters/backgrounds/episodes). */
  beforeFirstV2Write?: (repos: { db: Db; settings: { get(): Settings; update(p: Partial<Settings>): Settings } }) => void;
}

const newId = () => crypto.randomUUID();

/** YYYY-MM-DD of the machine-local calendar date. */
function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Table of `{ id, data JSON }` rows validated by a zod schema on read. */
function jsonRepo<T extends { id: string }, In extends { id: string } = T>(
  db: Db,
  table: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
) {
  const parse = (row: { data: string }): T => schema.parse(JSON.parse(row.data));
  const save = (item: T) =>
    db.prepare(`INSERT OR REPLACE INTO ${table} (id, data) VALUES (?, ?)`).run(item.id, JSON.stringify(item));
  const get = (id: string): T | undefined => {
    const row = db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id) as { data: string } | undefined;
    return row ? parse(row) : undefined;
  };
  return {
    list: (): T[] =>
      (db.prepare(`SELECT data FROM ${table} ORDER BY rowid`).all() as { data: string }[]).map(parse),
    get,
    /** Accepts the schema's input shape: defaults for newer fields are filled in on parse. */
    insert(item: In): T {
      const valid = schema.parse(item);
      save(valid);
      return valid;
    },
    patch(id: string, patch: Partial<In>): T {
      const stored = get(id);
      if (!stored) throw new NotFoundError();
      const next = schema.parse({ ...stored, ...patch, id });
      save(next);
      return next;
    },
  };
}

type EpisodeRow = {
  id: string;
  series_id: string;
  number: number;
  status: string;
  created_at: string;
  updated_at: string;
  data: string;
};

type JobRow = {
  id: string;
  episode_id: string;
  status: RenderJobStatus;
  not_before: string | null;
  error: string | null;
  created_at: string;
};

export function createRepos(db: Db, opts: ReposOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const stamp = () => now().toISOString();

  // ---- settings ----
  const readSettings = (): Settings => {
    const row = db.prepare(`SELECT value FROM settings WHERE key = 'settings'`).get() as
      | { value: string }
      | undefined;
    return SettingsSchema.parse(row ? JSON.parse(row.value) : {});
  };
  const settings = {
    get: readSettings,
    update(patch: Partial<Settings>): Settings {
      const next = SettingsSchema.parse({ ...readSettings(), ...patch });
      db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('settings', ?)`).run(
        JSON.stringify(next),
      );
      return next;
    },
  };

  // Backs the database up once, before the first write of a v2-shaped row (spec 9.14).
  const guardV2 = () => {
    if (opts.beforeFirstV2Write && readSettings().schemaVersion < 2) opts.beforeFirstV2Write({ db, settings });
  };

  // ---- series / characters / backgrounds ----
  const seriesRepo = jsonRepo<Series, z.input<typeof SeriesSchema>>(db, 'series', SeriesSchema);
  const series = {
    list: seriesRepo.list,
    get: seriesRepo.get,
    create: (input: Omit<z.input<typeof SeriesSchema>, 'id'>) => {
      guardV2();
      return seriesRepo.insert({ ...input, id: newId() });
    },
    update: (id: string, patch: Partial<Omit<z.input<typeof SeriesSchema>, 'id'>>) => {
      guardV2();
      return seriesRepo.patch(id, patch);
    },
  };

  const characterRepo = jsonRepo<Character>(db, 'characters', CharacterSchema);
  const characters = {
    list: characterRepo.list,
    get: characterRepo.get,
    /** `id` is only passed for seeded placeholders (ph-a, ph-b); normally a uuid is generated. */
    create: (input: Omit<Character, 'id' | 'createdAt'>, id: string = newId()) => {
      guardV2();
      return characterRepo.insert({ ...input, id, createdAt: stamp() });
    },
    update(id: string, patch: Partial<Omit<Character, 'id' | 'createdAt'>>): Character {
      const stored = characterRepo.get(id);
      if (!stored) throw new NotFoundError();
      if (stored.locked && 'rig' in patch) throw new LockedError();
      guardV2();
      return characterRepo.patch(id, patch);
    },
  };

  const backgroundRepo = jsonRepo<Background, z.input<typeof BackgroundSchema>>(db, 'backgrounds', BackgroundSchema);
  const backgrounds = {
    list: backgroundRepo.list,
    get: backgroundRepo.get,
    /** `id` is only passed for the seeded placeholder (ph-bg); normally a uuid is generated. */
    create: (input: Omit<z.input<typeof BackgroundSchema>, 'id'>, id: string = newId()) => {
      guardV2();
      return backgroundRepo.insert({ ...input, id });
    },
    update: (id: string, patch: Partial<Omit<z.input<typeof BackgroundSchema>, 'id'>>) => {
      guardV2();
      return backgroundRepo.patch(id, patch);
    },
  };

  // ---- episodes ----
  const toEpisode = (row: EpisodeRow): Episode =>
    EpisodeSchema.parse({
      ...JSON.parse(row.data),
      id: row.id,
      seriesId: row.series_id,
      number: row.number,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  const saveEpisode = (e: Episode) => {
    const { id, seriesId, number, status, createdAt, updatedAt, ...data } = e;
    db.prepare(
      `INSERT OR REPLACE INTO episodes (id, series_id, number, status, created_at, updated_at, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, seriesId, number, status, createdAt, updatedAt, JSON.stringify(data));
  };
  const getEpisode = (id: string): Episode | undefined => {
    const row = db.prepare(`SELECT * FROM episodes WHERE id = ?`).get(id) as EpisodeRow | undefined;
    return row ? toEpisode(row) : undefined;
  };

  const episodes = {
    list(filter: { seriesId?: string; createdOn?: string } = {}): Episode[] {
      const rows = (
        filter.seriesId
          ? db.prepare(`SELECT * FROM episodes WHERE series_id = ? ORDER BY created_at, rowid`).all(filter.seriesId)
          : db.prepare(`SELECT * FROM episodes ORDER BY created_at, rowid`).all()
      ) as EpisodeRow[];
      const all = rows.map(toEpisode);
      const { createdOn } = filter;
      return createdOn ? all.filter((e) => localDate(new Date(e.createdAt)) === createdOn) : all;
    },
    get: getEpisode,
    create(input: { seriesId: string; idea: string; script: Script; status: EpisodeStatus }): Episode {
      guardV2();
      return db.transaction(() => {
        const max = db
          .prepare(`SELECT COALESCE(MAX(number), 0) AS n FROM episodes WHERE series_id = ?`)
          .get(input.seriesId) as { n: number };
        const ts = stamp();
        const episode = EpisodeSchema.parse({
          id: newId(),
          seriesId: input.seriesId,
          number: max.n + 1,
          idea: input.idea,
          status: input.status,
          script: ScriptSchema.parse(input.script),
          createdAt: ts,
          updatedAt: ts,
        });
        saveEpisode(episode);
        return episode;
      })();
    },
    update(
      id: string,
      patch: Partial<Omit<Episode, 'id' | 'seriesId' | 'number' | 'createdAt' | 'updatedAt'>>,
    ): Episode {
      const stored = getEpisode(id);
      if (!stored) throw new NotFoundError();
      guardV2();
      const next = EpisodeSchema.parse({ ...stored, ...patch, updatedAt: stamp() });
      saveEpisode(next);
      return next;
    },
    recentSummaries(seriesId: string, n: number): { number: number; title: string; summary: string }[] {
      const rows = db
        .prepare(`SELECT * FROM episodes WHERE series_id = ? ORDER BY number DESC LIMIT ?`)
        .all(seriesId, n) as EpisodeRow[];
      return rows.map(toEpisode).map((e) => ({
        number: e.number,
        title: e.script.title,
        summary: e.script.summary,
      }));
    },
  };

  // ---- render jobs ----
  const toJob = (r: JobRow): RenderJob => ({
    id: r.id,
    episodeId: r.episode_id,
    status: r.status,
    notBefore: r.not_before,
    error: r.error,
    createdAt: r.created_at,
  });
  const getJob = (id: string): RenderJob | undefined => {
    const row = db.prepare(`SELECT * FROM render_jobs WHERE id = ?`).get(id) as JobRow | undefined;
    return row ? toJob(row) : undefined;
  };

  const renderJobs = {
    enqueue(episodeId: string, notBefore: Date | null): RenderJob {
      const id = newId();
      db.prepare(
        `INSERT INTO render_jobs (id, episode_id, status, not_before, error, created_at)
         VALUES (?, ?, 'queued', ?, NULL, ?)`,
      ).run(id, episodeId, notBefore ? notBefore.toISOString() : null, stamp());
      return getJob(id)!;
    },
    list(): RenderJob[] {
      return (db.prepare(`SELECT * FROM render_jobs ORDER BY created_at, rowid`).all() as JobRow[]).map(toJob);
    },
    get: getJob,
    nextRunnable(at: Date): RenderJob | undefined {
      const row = db
        .prepare(
          `SELECT * FROM render_jobs
           WHERE status = 'queued' AND (not_before IS NULL OR not_before <= ?)
           ORDER BY created_at, rowid LIMIT 1`,
        )
        .get(at.toISOString()) as JobRow | undefined;
      return row ? toJob(row) : undefined;
    },
    setStatus(id: string, status: RenderJobStatus, error?: string): void {
      const res = db
        .prepare(`UPDATE render_jobs SET status = ?, error = ? WHERE id = ?`)
        .run(status, error ?? null, id);
      if (res.changes === 0) throw new NotFoundError();
    },
    requeueStale(): number {
      return db.prepare(`UPDATE render_jobs SET status = 'queued' WHERE status = 'running'`).run().changes;
    },
  };

  return { db, settings, series, characters, backgrounds, episodes, renderJobs };
}

export type Repos = ReturnType<typeof createRepos>;

import { describe, expect, it } from 'vitest';
import {
  AZURE_THAI_VOICES,
  BONES,
  EXPRESSIONS,
  type Character,
  type Script,
} from '@clip/core';
import { openDb } from '../src/db/db';
import { LockedError, NotFoundError, createRepos } from '../src/db/repos';

const part = { pivot: [0, 0] as [number, number], z: 0, svg: '<g/>' };
const rig = (): Character['rig'] => ({
  canvas: { width: 400, height: 800 },
  bones: Object.fromEntries(BONES.map((b) => [b, part])) as Character['rig']['bones'],
  face: {
    anchor: [200, 100],
    eyes: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g/>'])) as never,
    brows: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g/>'])) as never,
    mouths: ['', '', '', '', '', ''],
  },
});
const newCharacter = (over: Partial<Character> = {}): Omit<Character, 'id' | 'createdAt'> => ({
  name: 'หมูเด้ง',
  personality: 'ขี้เล่น',
  rig: rig(),
  voice: { provider: 'azure', voiceName: AZURE_THAI_VOICES[0], pitchPct: 0, ratePct: 0 },
  locked: false,
  ...over,
});
const script = (title = 'เรื่อง', summary = 'สรุป'): Script => ({
  title,
  summary,
  caption: 'cap',
  hashtags: [],
  shots: [
    {
      id: 's1',
      backgroundId: 'b1',
      camera: 'static',
      characters: [{ characterId: 'c1', slot: 'center', facing: 'right' }],
      lines: [{ id: 'l1', speakerId: 'c1', kind: 'dialogue', emotion: '', text: 'สวัสดี', states: [], effects: [] }],
    },
  ],
});
const newSeries = (name = 'ซีรีส์') => ({
  name,
  bible: '',
  styleGuide: '',
  characterIds: [],
  captionTemplate: '',
  subtitleStyle: { fontSize: 84, topPx: 260 },
});

const setup = (now?: () => Date) => {
  const db = openDb(':memory:');
  return { db, repos: createRepos(db, { now }) };
};

describe('settings', () => {
  it('get() returns defaults; update merges', () => {
    const { repos } = setup();
    expect(repos.settings.get().episodesPerDay).toBe(2);
    expect(repos.settings.get().renderSafeMode).toBe(true);
    repos.settings.update({ episodesPerDay: 5 });
    const merged = repos.settings.update({ azureRegion: 'eastus' });
    expect(merged.episodesPerDay).toBe(5);
    expect(merged.azureRegion).toBe('eastus');
    expect(repos.settings.get().episodesPerDay).toBe(5);
  });

  it('rejects invalid values', () => {
    const { repos } = setup();
    expect(() => repos.settings.update({ llmProvider: 'nope' as never })).toThrow();
  });
});

describe('series / not found', () => {
  it('round-trips and applies patches; get of missing id is undefined', () => {
    const { repos } = setup();
    const s = repos.series.create(newSeries());
    expect(repos.series.get(s.id)).toEqual(s);
    expect(repos.series.update(s.id, { name: 'ใหม่' }).name).toBe('ใหม่');
    expect(repos.series.list()).toHaveLength(1);
    expect(repos.series.get('missing')).toBeUndefined();
    expect(() => repos.series.update('missing', { name: 'x' })).toThrow(NotFoundError);
    expect(() => repos.series.update('missing', { name: 'x' })).toThrow('ไม่พบข้อมูล');
  });
});

describe('episodes', () => {
  it('create numbers episodes 1,2 per series independently', () => {
    const { repos } = setup();
    const a = repos.series.create(newSeries('A'));
    const b = repos.series.create(newSeries('B'));
    const mk = (seriesId: string) =>
      repos.episodes.create({ seriesId, idea: 'i', script: script(), status: 'draft' });
    expect([mk(a.id).number, mk(a.id).number, mk(b.id).number]).toEqual([1, 2, 1]);
  });

  it('list({createdOn}) filters by local date', () => {
    let current = new Date(2026, 11, 8, 23, 30); // local time
    const { repos } = setup(() => current);
    const s = repos.series.create(newSeries());
    const e1 = repos.episodes.create({ seriesId: s.id, idea: 'a', script: script(), status: 'draft' });
    current = new Date(2026, 11, 9, 0, 30);
    const e2 = repos.episodes.create({ seriesId: s.id, idea: 'b', script: script(), status: 'draft' });
    expect(repos.episodes.list({ createdOn: '2026-12-08' }).map((e) => e.id)).toEqual([e1.id]);
    expect(repos.episodes.list({ createdOn: '2026-12-09' }).map((e) => e.id)).toEqual([e2.id]);
    expect(repos.episodes.list({ seriesId: s.id })).toHaveLength(2);
    expect(repos.episodes.list({ seriesId: 'other' })).toHaveLength(0);
  });

  it('update bumps updatedAt and persists status', () => {
    let current = new Date(2026, 11, 9, 10, 0);
    const { repos } = setup(() => current);
    const s = repos.series.create(newSeries());
    const e = repos.episodes.create({ seriesId: s.id, idea: 'a', script: script(), status: 'draft' });
    current = new Date(2026, 11, 9, 11, 0);
    const u = repos.episodes.update(e.id, { status: 'edited' });
    expect(u.status).toBe('edited');
    expect(u.createdAt).toBe(e.createdAt);
    expect(u.updatedAt).toBe(current.toISOString());
    expect(repos.episodes.get(e.id)).toEqual(u);
  });

  it('recentSummaries returns newest first, limited to n', () => {
    const { repos } = setup();
    const s = repos.series.create(newSeries());
    for (let i = 1; i <= 4; i++) {
      repos.episodes.create({
        seriesId: s.id,
        idea: 'i',
        script: script(`ตอน ${i}`, `สรุป ${i}`),
        status: 'draft',
      });
    }
    expect(repos.episodes.recentSummaries(s.id, 2)).toEqual([
      { number: 4, title: 'ตอน 4', summary: 'สรุป 4' },
      { number: 3, title: 'ตอน 3', summary: 'สรุป 3' },
    ]);
  });
});

describe('characters', () => {
  it('rejects rig change on locked character with LockedError; allows voice change', () => {
    const { repos } = setup();
    const c = repos.characters.create(newCharacter({ locked: true }));
    expect(c.id).toBeTruthy();
    expect(() => repos.characters.update(c.id, { rig: rig() })).toThrow(LockedError);
    expect(() => repos.characters.update(c.id, { rig: rig() })).toThrow(
      'ตัวละครนี้ถูกล็อกแล้ว แก้หน้าตาไม่ได้',
    );
    const voice = { ...c.voice, pitchPct: 10 };
    expect(repos.characters.update(c.id, { voice }).voice).toMatchObject({ pitchPct: 10 });
  });

  it('create accepts a fixed id (seeded placeholders)', () => {
    const { repos } = setup();
    const c = repos.characters.create(newCharacter(), 'ph-a');
    expect(c.id).toBe('ph-a');
    expect(repos.characters.get('ph-a')).toEqual(c);
  });

  it('allows rig change when unlocked', () => {
    const { repos } = setup();
    const c = repos.characters.create(newCharacter());
    expect(repos.characters.update(c.id, { rig: rig(), name: 'ใหม่' }).name).toBe('ใหม่');
  });
});

describe('backgrounds', () => {
  it('create/get/list/update', () => {
    const { repos } = setup();
    const b = repos.backgrounds.create({ name: 'ห้อง', tags: ['indoor'], kind: 'image', imageFile: 'a.png' });
    expect(repos.backgrounds.get(b.id)).toEqual(b);
    expect(repos.backgrounds.update(b.id, { tags: [] }).tags).toEqual([]);
    expect(repos.backgrounds.list()).toHaveLength(1);
  });

  it('create accepts a fixed id (seeded placeholders)', () => {
    const { repos } = setup();
    const b = repos.backgrounds.create({ name: 'ห้อง', tags: [], kind: 'svg' }, 'ph-bg');
    expect(b.id).toBe('ph-bg');
    expect(repos.backgrounds.get('ph-bg')).toEqual(b);
  });
});

describe('renderJobs', () => {
  it('nextRunnable ignores jobs whose not_before is in the future; requeueStale moves running->queued', () => {
    const { repos } = setup();
    const now = new Date('2026-12-09T10:00:00Z');
    const later = repos.renderJobs.enqueue('e1', new Date('2026-12-09T12:00:00Z'));
    expect(repos.renderJobs.nextRunnable(now)).toBeUndefined();

    const immediate = repos.renderJobs.enqueue('e2', null);
    const due = repos.renderJobs.enqueue('e3', new Date('2026-12-09T09:00:00Z'));
    expect(repos.renderJobs.nextRunnable(now)?.id).toBe(immediate.id);
    expect(repos.renderJobs.nextRunnable(new Date('2026-12-09T13:00:00Z'))?.id).toBe(later.id); // oldest first once due

    repos.renderJobs.setStatus(immediate.id, 'running');
    repos.renderJobs.setStatus(due.id, 'running');
    expect(repos.renderJobs.nextRunnable(now)).toBeUndefined();
    expect(repos.renderJobs.requeueStale()).toBe(2);
    expect(repos.renderJobs.get(immediate.id)?.status).toBe('queued');
    expect(repos.renderJobs.get(later.id)?.status).toBe('queued');
    expect(repos.renderJobs.requeueStale()).toBe(0);
  });

  it('setStatus stores error; list returns all jobs', () => {
    const { repos } = setup();
    const j = repos.renderJobs.enqueue('e1', null);
    repos.renderJobs.setStatus(j.id, 'failed', 'ffmpeg พัง');
    const got = repos.renderJobs.get(j.id)!;
    expect(got).toMatchObject({ status: 'failed', error: 'ffmpeg พัง', episodeId: 'e1', notBefore: null });
    expect(repos.renderJobs.list()).toHaveLength(1);
    expect(repos.renderJobs.get('missing')).toBeUndefined();
  });
});

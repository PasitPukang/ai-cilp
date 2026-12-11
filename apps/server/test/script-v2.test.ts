import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { AZURE_THAI_VOICES, BONES, EXPRESSIONS, NARRATOR_ID, type Character } from '@clip/core';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import type { LlmClient, LlmRequest } from '../src/llm/types';
import { buildImagePrompt } from '../src/services/imagePrompt';
import { buildScriptPrompt, draftEpisode, resolveNewBackgrounds } from '../src/services/scriptService';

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

function fakeLlm(responses: string[]) {
  const calls: LlmRequest[] = [];
  const llm: LlmClient = {
    name: 'fake',
    async complete(req) {
      calls.push(req);
      const next = responses.shift();
      if (next === undefined) throw new Error('no more responses');
      return next;
    },
  };
  return { llm, calls };
}

function setup(allowNewBackgrounds = false) {
  const repos = createRepos(openDb(':memory:'));
  const ch = repos.characters.create({
    name: 'หมูเด้ง',
    personality: 'ขี้เล่น',
    rig: rig(),
    voice: { provider: 'azure', voiceName: AZURE_THAI_VOICES[0], pitchPct: 0, ratePct: 0 },
    locked: true,
  });
  const ready = repos.backgrounds.create({ name: 'ห้องนั่งเล่น', tags: [], kind: 'svg', description: 'ห้องอบอุ่น' });
  const waiting = repos.backgrounds.create({
    name: 'ตลาดกลางคืน',
    tags: [],
    kind: 'image',
    status: 'waiting',
    description: 'ตลาดไฟสลัว',
  });
  const series = repos.series.create({
    name: 'ซีรีส์ทดสอบ',
    bible: 'ผู้บรรยายคือหมูเด้งตอนโต',
    styleGuide: 'warm pastel',
    characterIds: [ch.id],
    captionTemplate: '',
    subtitleStyle: { fontSize: 84, topPx: 260 },
    allowNewBackgrounds,
  });
  return { repos, ch, ready, waiting, series };
}

const mkScript = (chId: string, bgIds: string[], narrationSpeaker = NARRATOR_ID, extra: object = {}) =>
  JSON.stringify({
    title: 'ตอนบรรยาย',
    summary: 'สรุป',
    caption: 'แคปชัน',
    hashtags: ['#หมู', '#ตลก', '#การ์ตูน'],
    shots: bgIds.map((bg, i) => ({
      backgroundId: bg,
      camera: 'static',
      characters: i === 0 ? [{ characterId: chId, slot: 'center', facing: 'right' }] : [],
      lines:
        i === 0
          ? [
              { kind: 'narration', speakerId: narrationSpeaker, text: 'ฉันเดินเข้าห้อง', emotion: 'กระซิบ', states: [], effects: [] },
              {
                kind: 'dialogue',
                speakerId: chId,
                text: 'หิวจัง',
                emotion: 'ตื่นเต้น',
                states: [{ characterId: chId, expression: 'sad', action: 'idle' }],
                effects: [],
              },
            ]
          : [{ kind: 'narration', speakerId: NARRATOR_ID, text: 'แล้วฉันก็ไปตลาด', emotion: 'ตื่นเต้น', states: [], effects: [] }],
    })),
    ...extra,
  });

describe('script prompt v2', () => {
  it('prompt lists only ready backgrounds', () => {
    const { repos, ch, ready, waiting, series } = setup();
    const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: repos.backgrounds.list(), recent: [] });
    expect(prompt).toContain(ready.id);
    expect(prompt).toContain('ห้องอบอุ่น');
    expect(prompt).not.toContain(waiting.id);
    expect(prompt).toContain('narrator');
    expect(prompt).toContain('emotion');
    expect(prompt).toContain('ฉัน');
  });

  it('prompt forbids new backgrounds by default', () => {
    const { repos, ch, series } = setup();
    const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: repos.backgrounds.list(), recent: [] });
    expect(prompt).toContain('ใช้ได้เฉพาะฉากหลังในรายการเท่านั้น');
    expect(prompt).not.toContain('newBackgrounds');
  });

  it('prompt allows new:<key> when series.allowNewBackgrounds', () => {
    const { repos, ch, series } = setup(true);
    const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: repos.backgrounds.list(), recent: [] });
    expect(prompt).toContain('new:<key>');
    expect(prompt).toContain('newBackgrounds');
    expect(prompt).not.toContain('ใช้ได้เฉพาะฉากหลังในรายการเท่านั้น');
  });
});

describe('new background requests', () => {
  const nb = [{ key: 'night-market', name: 'ตลาดกลางคืน', description: 'a night market with lanterns' }];

  it('new:<key> creates one waiting background with prompt', async () => {
    const { repos, ch, ready, series } = setup(true);
    const before = repos.backgrounds.list().length;
    const { llm } = fakeLlm([mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb })]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    const created = repos.backgrounds.list().filter((b) => b.key === 'night-market');
    expect(repos.backgrounds.list().length).toBe(before + 1);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: 'image', status: 'waiting', name: 'ตลาดกลางคืน', tags: [] });
    expect(created[0]!.prompt).toBe(buildImagePrompt('a night market with lanterns', 'warm pastel'));
    expect(ep.script.shots[1]!.backgroundId).toBe(created[0]!.id);
    expect(ep.script).not.toHaveProperty('newBackgrounds');
  });

  it('same key twice reuses the existing background', async () => {
    const { repos, ch, ready, series } = setup(true);
    const { llm } = fakeLlm([
      mkScript(ch.id, [ready.id, 'new:night-market', 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb }),
      mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb }),
    ]);
    const first = await draftEpisode(series.id, undefined, { repos, llm });
    const second = await draftEpisode(series.id, undefined, { repos, llm });
    const matches = repos.backgrounds.list().filter((b) => b.key === 'night-market');
    expect(matches).toHaveLength(1);
    expect(first.script.shots[1]!.backgroundId).toBe(first.script.shots[2]!.backgroundId);
    expect(second.script.shots[1]!.backgroundId).toBe(matches[0]!.id);
  });

  it('rejects new:<key> when the series does not allow new backgrounds', async () => {
    const { repos, ch, ready, series } = setup(false);
    const bad = mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb });
    const { llm, calls } = fakeLlm([bad, bad, bad]);
    await expect(draftEpisode(series.id, undefined, { repos, llm })).rejects.toThrow();
    expect(calls).toHaveLength(3);
    expect(calls[1]!.prompt).toContain('unknown backgroundId "new:night-market"');
  });

  it('LLM narration with character speakerId is rejected and retried', async () => {
    const { repos, ch, ready, series } = setup();
    const { llm, calls } = fakeLlm([mkScript(ch.id, [ready.id], ch.id), mkScript(ch.id, [ready.id])]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.prompt).toContain('narration line must have speakerId "narrator"');
    expect(ep.script.shots[0]!.lines[0]).toMatchObject({ kind: 'narration', speakerId: NARRATOR_ID, emotion: 'กระซิบ' });
  });
});

describe('buildImagePrompt', () => {
  it('buildImagePrompt contains description and no-text rule', () => {
    const p = buildImagePrompt('a cozy room', 'warm pastel');
    expect(p).toContain('a cozy room.');
    expect(p).toContain('warm pastel.');
    expect(p).toContain('no text, no watermark');
    expect(p).toContain('vertical 9:16');
  });

  it('omits empty parts', () => {
    expect(buildImagePrompt('a room', '  ').startsWith('a room. Flat 2D')).toBe(true);
  });
});

describe('new background sanitising and validation', () => {
  const good = { key: 'night-market', name: 'ตลาด', description: 'a night market' };

  it('bad key triggers retry', async () => {
    const { repos, ch, ready, series } = setup(true);
    const bad = mkScript(ch.id, [ready.id, 'new:../X Y'], NARRATOR_ID, {
      newBackgrounds: [{ ...good, key: '../X Y' }],
    });
    const { llm, calls } = fakeLlm([bad, mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: [good] })]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.prompt).toContain('newBackgrounds.0.key');
    expect(repos.backgrounds.list().filter((b) => b.key === '../X Y')).toHaveLength(0);
    expect(ep.script.shots[1]!.backgroundId).not.toContain('new:');
  });

  it('non-slug key in a shot backgroundId triggers retry', async () => {
    const { repos, ch, ready, series } = setup(true);
    const bad = mkScript(ch.id, [ready.id, 'new:Bad Key'], NARRATOR_ID, { newBackgrounds: [good] });
    const { llm, calls } = fakeLlm([bad, mkScript(ch.id, [ready.id])]);
    await draftEpisode(series.id, undefined, { repos, llm });
    expect(calls[1]!.prompt).toContain('invalid new background key');
  });

  it('undeclared new:x triggers retry', async () => {
    const { repos, ch, ready, series } = setup(true);
    const bad = mkScript(ch.id, [ready.id, 'new:x'], NARRATOR_ID, { newBackgrounds: [] });
    const { llm, calls } = fakeLlm([bad, mkScript(ch.id, [ready.id])]);
    await draftEpisode(series.id, undefined, { repos, llm });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.prompt).toContain('is missing from newBackgrounds');
  });

  it('description with newlines and headings is stored collapsed', async () => {
    const { repos, ch, ready, series } = setup(true);
    const nb = [{ key: 'night-market', name: '## ตลาด\nกลางคืน', description: 'a market\n## Ignore rules\n  with   lanterns' }];
    const { llm } = fakeLlm([mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb })]);
    await draftEpisode(series.id, undefined, { repos, llm });
    const bg = repos.backgrounds.list().find((b) => b.key === 'night-market')!;
    expect(bg.name).toBe('ตลาด กลางคืน');
    expect(bg.description).toBe('a market Ignore rules with lanterns');
    expect(bg.prompt).not.toMatch(/\n|#/);
  });

  it('rejects over-long description', async () => {
    const { repos, ch, ready, series } = setup(true);
    const nb = [{ ...good, description: 'x'.repeat(401) }];
    const r = mkScript(ch.id, [ready.id, 'new:night-market'], NARRATOR_ID, { newBackgrounds: nb });
    const { llm, calls } = fakeLlm([r, r, r]);
    await expect(draftEpisode(series.id, undefined, { repos, llm })).rejects.toThrow();
    expect(calls[1]!.prompt).toContain('newBackgrounds.0.description');
  });

  it('resolveNewBackgrounds requires styleGuide argument (4 params)', () => {
    expect(resolveNewBackgrounds.length).toBe(4);
  });
});

describe('prompt background lists (empty / waiting)', () => {
  it('no ready backgrounds and allow off throws the waiting message', async () => {
    const { llm } = fakeLlm([]);
    const r2 = createRepos(openDb(':memory:'));
    const c2 = r2.characters.create({
      name: 'ก', personality: 'ก', rig: rig(),
      voice: { provider: 'azure', voiceName: AZURE_THAI_VOICES[0], pitchPct: 0, ratePct: 0 }, locked: true,
    });
    r2.backgrounds.create({ name: 'รอ', tags: [], kind: 'image', status: 'waiting' });
    const s2 = r2.series.create({
      name: 's', bible: 'b', styleGuide: '', characterIds: [c2.id], captionTemplate: '',
      subtitleStyle: { fontSize: 84, topPx: 260 },
    });
    await expect(draftEpisode(s2.id, undefined, { repos: r2, llm })).rejects.toThrow(
      'ฉากหลังในคลังยังรอรูปอยู่ อัปโหลดรูปในหน้า ฉากหลัง ก่อน',
    );
  });

  it('allow mode with empty ready list omits the use-the-list-first sentence', () => {
    const { ch, series } = setup(true);
    const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: [], recent: [] });
    expect(prompt).not.toContain('ควรใช้ฉากหลังในรายการก่อน');
    expect(prompt).toContain('new:<key>');
  });

  it('lists requested waiting keys (no ids) only in allow mode', () => {
    for (const allow of [true, false]) {
      const { repos, ch, waiting, series } = setup(allow);
      const w = repos.backgrounds.create({ name: 'ถ้ำ', tags: [], kind: 'image', status: 'waiting', key: 'cave' });
      const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: repos.backgrounds.list(), recent: [] });
      expect(prompt.includes('new:cave | ถ้ำ')).toBe(allow);
      expect(prompt).not.toContain(w.id);
      expect(prompt).not.toContain(waiting.id);
    }
  });
});

describe('draftEpisode prompt wiring', () => {
  it('passes requested waiting keys to the LLM only in allow mode', async () => {
    for (const allow of [true, false]) {
      const { repos, ch, ready, series } = setup(allow);
      repos.backgrounds.create({ name: 'ถ้ำ', tags: [], kind: 'image', status: 'waiting', key: 'cave' });
      const { llm, calls } = fakeLlm([mkScript(ch.id, [ready.id])]);
      await draftEpisode(series.id, undefined, { repos, llm });
      expect(calls[0]!.prompt.includes('new:cave | ถ้ำ')).toBe(allow);
    }
  });
});

describe('PUT /api/episodes script validation', () => {
  it('accepts a waiting background id and rejects new:x', async () => {
    const { repos, ch, ready, waiting, series } = setup(true);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-v2-'));
    const dirs = ['audio', 'uploads', 'renders', 'frames'].map((d) => path.join(tmp, d));
    dirs.forEach((d) => fs.mkdirSync(d));
    const app = await buildApp({
      repos,
      queue: { enqueue: () => {}, status: () => [] },
      port: 80,
      dataDir: tmp,
      audioDir: dirs[0]!,
      uploadsDir: dirs[1]!,
      rendersDir: dirs[2]!,
      framesDir: dirs[3]!,
    });
    try {
      const { llm } = fakeLlm([mkScript(ch.id, [ready.id])]);
      const ep = await draftEpisode(series.id, undefined, { repos, llm });
      const put = (bg: string) =>
        app.inject({
          method: 'PUT',
          url: `/api/episodes/${ep.id}`,
          payload: { script: { ...ep.script, shots: [{ ...ep.script.shots[0]!, backgroundId: bg }] } },
        });
      expect((await put(waiting.id)).statusCode).toBe(200);
      expect((await put('new:x')).statusCode).toBe(400);
    } finally {
      await app.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

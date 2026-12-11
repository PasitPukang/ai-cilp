import { describe, expect, it } from 'vitest';
import { AZURE_THAI_VOICES, BONES, EXPRESSIONS, NARRATOR_ID, type Character } from '@clip/core';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import type { LlmClient, LlmRequest } from '../src/llm/types';
import { buildImagePrompt } from '../src/services/imagePrompt';
import { buildScriptPrompt, draftEpisode } from '../src/services/scriptService';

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

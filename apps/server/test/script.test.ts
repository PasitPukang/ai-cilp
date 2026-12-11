import { describe, expect, it } from 'vitest';
import { AZURE_THAI_VOICES, BONES, EXPRESSIONS, ACTIONS, EFFECTS, CAMERAS, SLOTS, type Character } from '@clip/core';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import { GenerationError } from '../src/llm/generateValidated';
import { PasteRequiredError, LlmQuotaError, type LlmClient, type LlmRequest } from '../src/llm/types';
import { createPaste } from '../src/llm/paste';
import { EpisodeRenderingError } from '../src/services/episodeErrors';
import { buildScriptPrompt, draftEpisode, draftToday, rewriteEpisode } from '../src/services/scriptService';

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

function setup(opts: { characters?: boolean; backgrounds?: boolean; now?: () => Date } = {}) {
  const repos = createRepos(openDb(':memory:'), { now: opts.now });
  const ch = repos.characters.create({
    name: 'หมูเด้ง',
    personality: 'ขี้เล่น',
    rig: rig(),
    voice: { provider: 'azure', voiceName: AZURE_THAI_VOICES[0], pitchPct: 0, ratePct: 0 },
    locked: true,
  });
  const bg =
    opts.backgrounds === false ? undefined : repos.backgrounds.create({ name: 'ห้องนั่งเล่น', tags: [], kind: 'svg' });
  const series = repos.series.create({
    name: 'ซีรีส์ทดสอบ',
    bible: 'หมูเด้งชอบกินจนตัวกลม',
    styleGuide: 'มุกเร็ว',
    characterIds: opts.characters === false ? [] : [ch.id],
    captionTemplate: '',
    subtitleStyle: { fontSize: 84, topPx: 260 },
  });
  return { repos, ch, bg, series };
}

const scriptJson = (chId: string, bgId: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: 'ตอนแรก',
    summary: 'หมูเด้งหิว',
    caption: 'หิวแล้ว',
    hashtags: ['#หมู', '#ตลก', '#การ์ตูน'],
    shots: [
      {
        id: 'llm-shot',
        backgroundId: bgId,
        camera: 'static',
        characters: [{ characterId: chId, slot: 'center', facing: 'right' }],
        lines: [
          {
            id: 'llm-line',
            speakerId: chId,
            text: 'หิวจัง',
            states: [{ characterId: chId, expression: 'sad', action: 'idle' }],
            effects: [],
            audio: { file: 'x', durationMs: 1, mouth: [], hash: 'h' },
          },
        ],
      },
    ],
    ...over,
  });

describe('buildScriptPrompt', () => {
  it('includes every allowed expression and the last summaries', () => {
    const { repos, ch, bg, series } = setup();
    const prompt = buildScriptPrompt({
      series,
      characters: [ch],
      backgrounds: [bg!],
      recent: [{ number: 3, title: 'ตอนสาม', summary: 'สรุปตอนสามเฉพาะ' }],
    });
    for (const v of [...EXPRESSIONS, ...ACTIONS, ...EFFECTS, ...CAMERAS, ...SLOTS]) expect(prompt).toContain(v);
    expect(prompt).toContain('สรุปตอนสามเฉพาะ');
    expect(prompt).toContain('ห้ามซ้ำพล็อตและมุกเดิม');
    expect(prompt).toContain('คิดไอเดียใหม่เอง');
    expect(prompt).toContain(ch.id);
    expect(prompt).toContain(bg!.id);
    expect(prompt).toContain('หมูเด้งชอบกินจนตัวกลม');
    expect(prompt.endsWith('ตอบเป็น JSON อย่างเดียว ไม่ต้องมีคำอธิบาย')).toBe(true);
    expect(repos).toBeDefined();
  });

  it('uses the given idea instead of asking for one', () => {
    const { ch, bg, series } = setup();
    const prompt = buildScriptPrompt({ series, characters: [ch], backgrounds: [bg!], recent: [], idea: 'หมูติดลิฟต์' });
    expect(prompt).toContain('หมูติดลิฟต์');
    expect(prompt).not.toContain('คิดไอเดียใหม่เอง');
  });
});

describe('draftEpisode', () => {
  it('saves a draft with episode number 1 and fresh line ids', async () => {
    const { repos, ch, bg, series } = setup();
    const { llm } = fakeLlm([scriptJson(ch.id, bg!.id)]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    expect(ep.number).toBe(1);
    expect(ep.status).toBe('draft');
    expect(ep.idea).toBe('ตอนแรก');
    const shot = ep.script.shots[0];
    expect(shot.id).not.toBe('llm-shot');
    expect(shot.lines[0].id).not.toBe('llm-line');
    expect(shot.lines[0].audio).toBeUndefined();
    expect(repos.episodes.get(ep.id)?.script.title).toBe('ตอนแรก');
  });

  it('keeps the given idea', async () => {
    const { repos, ch, bg, series } = setup();
    const { llm } = fakeLlm([scriptJson(ch.id, bg!.id)]);
    const ep = await draftEpisode(series.id, 'หมูติดลิฟต์', { repos, llm });
    expect(ep.idea).toBe('หมูติดลิฟต์');
  });

  it('retries with the zod issue when the first response is invalid', async () => {
    const { repos, ch, bg, series } = setup();
    const bad = JSON.parse(scriptJson(ch.id, 'nope'));
    const { llm, calls } = fakeLlm([JSON.stringify(bad), scriptJson(ch.id, bg!.id)]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    expect(ep.script.shots[0].backgroundId).toBe(bg!.id);
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt.startsWith(calls[0].prompt)).toBe(true);
    expect(calls[1].prompt).toContain('\n\nข้อผิดพลาดจากรอบก่อน:\n');
    expect(calls[1].prompt).toContain('shots.0.backgroundId: unknown backgroundId "nope"');
  });

  it('throws GenerationError after three invalid responses', async () => {
    const { repos, series } = setup();
    const { llm, calls } = fakeLlm(['ไม่ใช่ json', '{"title":1}', '{}']);
    await expect(draftEpisode(series.id, undefined, { repos, llm })).rejects.toMatchObject({
      name: 'GenerationError',
      message: 'AI ตอบกลับไม่ตรงรูปแบบ ลองกดเขียนใหม่อีกครั้ง',
    });
    expect(calls).toHaveLength(3);
    // only the last failure is appended, not cumulative
    expect(calls[2].prompt.match(/ข้อผิดพลาดจากรอบก่อน:/g)).toHaveLength(1);
    expect(calls[2].prompt).not.toContain('ไม่พบ JSON');
    expect(repos.episodes.list({ seriesId: series.id })).toHaveLength(0);
  });

  it('propagates non-validation LLM errors untouched', async () => {
    const { repos, series } = setup();
    const llm: LlmClient = {
      name: 'q',
      async complete() {
        throw new LlmQuotaError('หมดโควตา');
      },
    };
    await expect(draftEpisode(series.id, undefined, { repos, llm })).rejects.toBeInstanceOf(LlmQuotaError);
  });

  it('paste provider without pastedResponse throws PasteRequiredError with the exact prompt', async () => {
    const { repos, ch, bg, series } = setup();
    const llm = createPaste();
    const err = await draftEpisode(series.id, 'ไอเดีย', { repos, llm }).catch((e) => e);
    expect(err).toBeInstanceOf(PasteRequiredError);
    expect(err.prompt).toBe(
      buildScriptPrompt({ series, characters: [ch], backgrounds: [bg!], recent: [], idea: 'ไอเดีย' }),
    );
  });

  it('accepts a valid pasted response', async () => {
    const { repos, ch, bg, series } = setup();
    const ep = await draftEpisode(series.id, undefined, { repos, llm: createPaste() }, scriptJson(ch.id, bg!.id));
    expect(ep.number).toBe(1);
  });

  it('invalid pasted response fails immediately without re-asking', async () => {
    const { repos, ch, series } = setup();
    const calls: LlmRequest[] = [];
    const paste = createPaste();
    const llm: LlmClient = {
      name: 'paste-spy',
      complete: (req) => {
        calls.push(req);
        return paste.complete(req);
      },
    };
    const bad = scriptJson(ch.id, 'nope');
    const err = await draftEpisode(series.id, undefined, { repos, llm }, bad).catch((e) => e);
    expect(err).toBeInstanceOf(GenerationError);
    expect(err.message).toContain('คำตอบที่วางมาไม่ตรงรูปแบบ: ');
    expect(err.message).toContain('unknown backgroundId "nope"');
    expect(calls).toHaveLength(1);
    expect(calls[0].pastedResponse).toBe(bad);
  });

  it('rejects a series with no characters or no backgrounds', async () => {
    const a = setup({ characters: false });
    await expect(draftEpisode(a.series.id, undefined, { repos: a.repos, llm: fakeLlm([]).llm })).rejects.toThrow(
      'ซีรีส์นี้ยังไม่มีตัวละคร',
    );
    const b = setup({ backgrounds: false });
    await expect(draftEpisode(b.series.id, undefined, { repos: b.repos, llm: fakeLlm([]).llm })).rejects.toThrow(
      'ยังไม่มีฉากหลัง',
    );
  });
});

describe('draftToday', () => {
  it('with episodesPerDay 2 and one draft already today creates exactly 1', async () => {
    const now = () => new Date();
    const { repos, ch, bg, series } = setup({ now });
    repos.settings.update({ episodesPerDay: 2 });
    const { llm } = fakeLlm([scriptJson(ch.id, bg!.id), scriptJson(ch.id, bg!.id), scriptJson(ch.id, bg!.id)]);
    await draftEpisode(series.id, undefined, { repos, llm, now });
    const created = await draftToday(series.id, { repos, llm, now });
    expect(created).toHaveLength(1);
    expect(created[0].number).toBe(2);
    expect(await draftToday(series.id, { repos, llm, now })).toHaveLength(0);
  });
});

describe('rewriteEpisode', () => {
  it('replaces the script, keeps the number, resets status and clears renderFile', async () => {
    const { repos, ch, bg, series } = setup();
    const { llm } = fakeLlm([scriptJson(ch.id, bg!.id), scriptJson(ch.id, bg!.id, { title: 'ใหม่' })]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm });
    repos.episodes.update(ep.id, { status: 'done', renderFile: 'r.mp4' });
    const re = await rewriteEpisode(ep.id, 'ไอเดียใหม่', { repos, llm });
    expect(re.number).toBe(1);
    expect(re.status).toBe('draft');
    expect(re.renderFile).toBeUndefined();
    expect(re.script.title).toBe('ใหม่');
    expect(re.idea).toBe('ไอเดียใหม่');
    expect(repos.episodes.get(ep.id)?.renderFile).toBeUndefined();
  });

  it('throws EpisodeRenderingError and leaves the script untouched when a render starts during the rewrite', async () => {
    const { repos, ch, bg, series } = setup();
    const first = fakeLlm([scriptJson(ch.id, bg!.id)]);
    const ep = await draftEpisode(series.id, undefined, { repos, llm: first.llm });
    const llm: LlmClient = {
      name: 'fake',
      async complete() {
        repos.episodes.update(ep.id, { status: 'rendering' });
        return scriptJson(ch.id, bg!.id, { title: 'ใหม่' });
      },
    };
    await expect(rewriteEpisode(ep.id, 'ไอเดียใหม่', { repos, llm })).rejects.toBeInstanceOf(EpisodeRenderingError);
    const after = repos.episodes.get(ep.id)!;
    expect(after.status).toBe('rendering');
    expect(after.script).toEqual(ep.script);
    expect(after.idea).toBe(ep.idea);
  });
});

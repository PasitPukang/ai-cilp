import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BONES, EXPRESSIONS, audioHash, isAudioFresh, type Character, type CharacterVoice, type Line } from '@clip/core';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import { VoiceError, buildSsml } from '../src/voice/azure';
import { ensureEpisodeAudio, ensureLineAudio } from '../src/services/audioService';
import { makeWav } from './helpers/wav';

const voice: CharacterVoice = { provider: 'azure', voiceName: 'th-TH-PremwadeeNeural', pitchPct: 20, ratePct: -10 };
const line = (over: Partial<Line> = {}): Line => ({
  id: 'l1',
  speakerId: 'c1',
  kind: 'dialogue',
  emotion: '',
  text: 'สวัสดี',
  states: [],
  effects: [],
  ...over,
});
const wavBytes = () =>
  makeWav(Array.from({ length: 2400 }, (_, i) => Math.sin(i / 5) * 0.5), 24000);

let audioDir: string;
let repos: ReturnType<typeof createRepos>;
const okFetch = () =>
  vi.fn(async (_url: unknown, _init?: unknown) => {
    const b = wavBytes();
    return new Response(new Uint8Array(b), { status: 200 });
  });
const deps = (fetchImpl: unknown) => ({ repos, audioDir, fetchImpl: fetchImpl as typeof fetch });

beforeEach(() => {
  audioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-audio-'));
  repos = createRepos(openDb(':memory:'));
  repos.settings.update({ azureKey: 'k', azureRegion: 'southeastasia' });
});

describe('buildSsml', () => {
  it('escapes & < > " \' and formats signed percentages', () => {
    const ssml = buildSsml(`a&b<c>"d"'e'`, voice);
    expect(ssml).toContain('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
    expect(ssml).toContain('pitch="+20%" rate="-10%"');
    expect(ssml).toContain('<voice name="th-TH-PremwadeeNeural">');
    expect(buildSsml('x', { ...voice, pitchPct: 0, ratePct: 0 })).toContain('pitch="+0%" rate="+0%"');
  });
});

describe('audioHash', () => {
  it('is 16 hex chars, deterministic, and sensitive to text/reading/voice', () => {
    const h = audioHash(line(), voice);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(audioHash(line(), voice)).toBe(h);
    expect(audioHash(line({ text: 'อื่น' }), voice)).not.toBe(h);
    expect(audioHash(line({ reading: 'sa-wat-dee' }), voice)).not.toBe(h);
    expect(audioHash(line(), { ...voice, ratePct: 0 })).not.toBe(h);
    expect(audioHash(line({ text: 'ต่างกัน', reading: 'สวัสดี' }), voice)).toBe(h);
  });
});

describe('ensureLineAudio', () => {
  it('uses reading over text for the hash and the SSML', async () => {
    const fetchImpl = okFetch();
    const out = await ensureLineAudio(line({ text: 'ข้อความ', reading: 'คำอ่าน' }), voice, deps(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe('https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1');
    expect(init.body).toContain('คำอ่าน');
    expect(init.body).not.toContain('ข้อความ');
    expect(init.headers['Ocp-Apim-Subscription-Key']).toBe('k');
    expect(out.audio?.hash).toBe(audioHash(line({ reading: 'คำอ่าน' }), voice));
    expect(out.audio?.file).toBe(`${out.audio?.hash}.wav`);
    expect(out.audio?.durationMs).toBe(100);
    expect(out.audio?.mouth.length).toBe(3);
    expect(fs.existsSync(path.join(audioDir, out.audio!.file))).toBe(true);
    expect(fs.readdirSync(audioDir).some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('skips synthesis when fresh and re-synthesizes after a text edit', async () => {
    const fetchImpl = okFetch();
    const first = await ensureLineAudio(line(), voice, deps(fetchImpl));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(isAudioFresh(first, voice)).toBe(true);
    const again = await ensureLineAudio(first, voice, deps(fetchImpl));
    expect(again).toBe(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const edited = await ensureLineAudio({ ...first, text: 'แก้ไขแล้ว' }, voice, deps(fetchImpl));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(edited.audio?.hash).not.toBe(first.audio?.hash);
  });

  it('re-synthesizes a line whose hash matches but whose wav file was deleted', async () => {
    const fetchImpl = okFetch();
    const first = await ensureLineAudio(line(), voice, deps(fetchImpl));
    fs.rmSync(path.join(audioDir, first.audio!.file));
    const again = await ensureLineAudio(first, voice, deps(fetchImpl));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(again.audio?.hash).toBe(first.audio?.hash);
    expect(fs.existsSync(path.join(audioDir, first.audio!.file))).toBe(true);
  });

  it('reuses a cached wav file without calling fetch', async () => {
    const hash = audioHash(line(), voice);
    fs.writeFileSync(path.join(audioDir, `${hash}.wav`), wavBytes());
    const fetchImpl = okFetch();
    const out = await ensureLineAudio(line(), voice, deps(fetchImpl));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out.audio?.durationMs).toBe(100);
  });

  it('maps 401 to VoiceError and other failures to Thai messages', async () => {
    const status = (s: number) => vi.fn(async () => new Response('', { status: s }));
    await expect(ensureLineAudio(line(), voice, deps(status(401)))).rejects.toThrow(VoiceError);
    await expect(ensureLineAudio(line(), voice, deps(status(401)))).rejects.toThrow('คีย์ Azure ไม่ถูกต้อง');
    await expect(ensureLineAudio(line(), voice, deps(status(429)))).rejects.toThrow('โควตา Azure เต็ม ลองใหม่ภายหลัง');
    await expect(ensureLineAudio(line(), voice, deps(status(500)))).rejects.toThrow('สร้างเสียงไม่สำเร็จ (Azure 500)');
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(ensureLineAudio(line(), voice, deps(down))).rejects.toThrow('เชื่อมต่อ Azure ไม่ได้');
    expect(fs.readdirSync(audioDir)).toEqual([]);
  });

  it('requires an Azure key', async () => {
    repos.settings.update({ azureKey: undefined });
    await expect(ensureLineAudio(line(), voice, deps(okFetch()))).rejects.toThrow(
      'ยังไม่ได้ใส่คีย์ Azure ในหน้าตั้งค่า',
    );
  });
});

describe('ensureEpisodeAudio', () => {
  const setup = () => {
    const part = { pivot: [0, 0] as [number, number], z: 0, svg: '<g/>' };
    const rig: Character['rig'] = {
      canvas: { width: 400, height: 800 },
      bones: Object.fromEntries(BONES.map((b) => [b, part])) as Character['rig']['bones'],
      face: {
        anchor: [200, 100],
        eyes: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g/>'])) as never,
        brows: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g/>'])) as never,
        mouths: ['', '', '', '', '', ''],
      },
    };
    const ch = repos.characters.create({ name: 'ก', personality: '', rig, voice, locked: false });
    const s = repos.series.create({
      name: 's', bible: '', styleGuide: '', characterIds: [ch.id], captionTemplate: '',
      subtitleStyle: { fontSize: 84, topPx: 260 },
    });
    const mkScript = (speakerId: string) => ({
      title: 't', summary: 's', caption: 'c', hashtags: [],
      shots: [{
        id: 's1', backgroundId: 'b1', camera: 'static' as const,
        characters: [{ characterId: ch.id, slot: 'center' as const, facing: 'right' as const }],
        lines: [line({ id: 'a', speakerId }), line({ id: 'b', speakerId, text: 'สอง' })],
      }],
    });
    return { ch, s, mkScript };
  };

  it('fills audio for every line sequentially and saves once', async () => {
    const { ch, s, mkScript } = setup();
    const ep = repos.episodes.create({ seriesId: s.id, idea: 'i', script: mkScript(ch.id), status: 'draft' });
    const fetchImpl = okFetch();
    const spy = vi.spyOn(repos.episodes, 'update');
    const out = await ensureEpisodeAudio(ep, deps(fetchImpl));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out.script.shots[0].lines.every((l) => l.audio)).toBe(true);
    expect(repos.episodes.get(ep.id)?.script.shots[0].lines[1].audio?.durationMs).toBe(100);
  });

  it('does not clobber a script written during synthesis; audio lands only on unchanged lines', async () => {
    const { ch, s, mkScript } = setup();
    const ep = repos.episodes.create({ seriesId: s.id, idea: 'i', script: mkScript(ch.id), status: 'draft' });
    const rewritten = { ...mkScript(ch.id), title: 'บทใหม่' };
    rewritten.shots[0].lines[1] = { ...rewritten.shots[0].lines[1], text: 'ข้อความใหม่' };
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      if (++calls === 1) repos.episodes.update(ep.id, { script: rewritten });
      return new Response(new Uint8Array(wavBytes()), { status: 200 });
    });
    await ensureEpisodeAudio(ep, deps(fetchImpl));
    const stored = repos.episodes.get(ep.id)!.script;
    expect(stored.title).toBe('บทใหม่');
    expect(stored.shots[0].lines[1].text).toBe('ข้อความใหม่');
    expect(stored.shots[0].lines[0].audio).toBeDefined();
    expect(stored.shots[0].lines[1].audio).toBeUndefined();
  });

  it('throws a Thai error for an unknown speaker', async () => {
    const { ch, s, mkScript } = setup();
    const ep = repos.episodes.create({ seriesId: s.id, idea: 'i', script: mkScript('ghost'), status: 'draft' });
    await expect(ensureEpisodeAudio(ep, deps(okFetch()))).rejects.toThrow('ไม่พบตัวละครผู้พูด');
    void ch;
  });
});

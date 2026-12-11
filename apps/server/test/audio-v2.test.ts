import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterVoice, Episode, Line } from '@clip/core';
import { buildApp } from '../src/app';
import { backupBeforeV2 } from '../src/db/backup';
import { openDb } from '../src/db/db';
import { createRepos, type Repos } from '../src/db/repos';
import { seed } from '../src/seed';
import { ensureEpisodeAudio, ensureLineAudio, resolveSpeakerVoice } from '../src/services/audioService';
import { GEMINI_FALLBACK_VOICES } from '../src/voice/gemini';
import { pcmToWav } from '../src/voice/pcm';
import { makeWav } from './helpers/wav';

const gv: CharacterVoice = { provider: 'gemini', voiceName: 'Puck', stylePrompt: 'เสียงนุ่ม' };

let tmp: string;
let repos: Repos;
let calls: { url: string; body: any }[];
let geminiMode: 'ok' | 'quota';

const pcm = Buffer.alloc(4800);
const azureWav = makeWav(new Array(2400).fill(0.1), 24000);

const fetchImpl = (async (url: string, init: RequestInit) => {
  calls.push({ url, body: init.body && String(init.body).startsWith('{') ? JSON.parse(String(init.body)) : init.body });
  if (url.includes('generativelanguage')) {
    if (geminiMode === 'quota') return new Response('{}', { status: 429 });
    const data = pcm.toString('base64');
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data, mimeType: 'audio/L16;rate=24000' } }] } }] }),
      { status: 200 },
    );
  }
  return new Response(new Uint8Array(azureWav), { status: 200 });
}) as unknown as typeof fetch;

const mkLine = (over: Partial<Line> = {}): Line => ({
  id: 'l1',
  speakerId: 'ph-a',
  kind: 'dialogue',
  emotion: '',
  text: 'สวัสดีครับทุกคนวันนี้อากาศดีมาก',
  states: [],
  effects: [],
  ...over,
});

const deps = () => ({ repos, audioDir: path.join(tmp, 'audio'), fetchImpl });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-av2-'));
  repos = createRepos(openDb(':memory:'));
  seed(repos);
  repos.settings.update({ geminiApiKey: 'gk', azureKey: 'ak' });
  calls = [];
  geminiMode = 'ok';
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('resolveSpeakerVoice', () => {
  it('narration line uses narrator character voice and gemini', async () => {
    const s = repos.series.list()[0];
    repos.characters.update('ph-b', { voice: gv });
    const series = repos.series.update(s.id, { narrator: { characterId: 'ph-b' } });
    const line = mkLine({ speakerId: 'narrator', kind: 'narration' });
    const voice = resolveSpeakerVoice(line, series, repos);
    expect(voice).toEqual(gv);
    const out = await ensureLineAudio(line, voice, deps());
    expect(out.audio).toMatchObject({ provider: 'gemini', fallback: false });
    expect(calls[0].url).toContain('/models/gemini-3.8-flash-tts:generateContent');
    expect(calls[0].body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck');
  });

  it('uses the standalone narrator voice when no character is set', () => {
    const series = repos.series.update(repos.series.list()[0].id, { narrator: { voice: gv } });
    expect(resolveSpeakerVoice(mkLine({ speakerId: 'narrator', kind: 'narration' }), series, repos)).toEqual(gv);
  });

  it('throws Thai error when series has no narrator', () => {
    const series = repos.series.list()[0];
    expect(() => resolveSpeakerVoice(mkLine({ speakerId: 'narrator', kind: 'narration' }), series, repos)).toThrow(
      'ยังไม่ได้ตั้งผู้บรรยายของซีรีส์นี้',
    );
  });

  it('ensureEpisodeAudio resolves narrator lines through the series', async () => {
    const series = repos.series.update(repos.series.list()[0].id, { narrator: { voice: gv } });
    const ep: Episode = repos.episodes.create({
      seriesId: series.id,
      idea: 'x',
      status: 'draft',
      script: {
        title: 't', summary: 's', caption: 'c', hashtags: ['#ก', '#ข', '#ค'],
        shots: [{
          id: 's1', backgroundId: 'ph-bg', camera: 'static',
          characters: [{ characterId: 'ph-a', slot: 'left', facing: 'right' }],
          lines: [mkLine({ id: 'n1', speakerId: 'narrator', kind: 'narration' })],
        }],
      },
    } as never);
    const out = await ensureEpisodeAudio(ep, deps());
    expect(out.script.shots[0].lines[0].audio?.provider).toBe('gemini');
  });
});

describe('gemini synthesis', () => {
  it('emotion reaches speech_metadata.style', async () => {
    await ensureLineAudio(mkLine({ emotion: 'ตื่นเต้น' }), gv, deps());
    const part = calls[0].body.contents[0].parts[0];
    expect(part.speech_metadata).toEqual({ style: 'เสียงนุ่ม, ตื่นเต้น' });
    expect(part.text).toBe('สวัสดีครับทุกคนวันนี้อากาศดีมาก');
  });

  it('missing gemini key gives Thai error', async () => {
    repos.settings.update({ geminiApiKey: undefined });
    await expect(ensureLineAudio(mkLine(), gv, deps())).rejects.toThrow('ยังไม่ได้ใส่ Gemini API key ในหน้าตั้งค่า');
  });

  it('quota error falls back to azure and flags line', async () => {
    geminiMode = 'quota';
    const out = await ensureLineAudio(mkLine(), gv, deps());
    expect(out.audio).toMatchObject({ provider: 'azure', fallback: true });
    expect(calls.at(-1)!.url).toContain('tts.speech.microsoft.com');
    expect(String(calls.at(-1)!.body)).toContain('th-TH-PremwadeeNeural');
  });

  it('fallback line is regenerated next time via gemini', async () => {
    geminiMode = 'quota';
    const fb = await ensureLineAudio(mkLine(), gv, deps());
    geminiMode = 'ok';
    calls = [];
    const again = await ensureLineAudio(fb, gv, deps());
    expect(again.audio).toMatchObject({ provider: 'gemini', fallback: false });
    expect(calls).toHaveLength(1);
    // and a fresh gemini line is not re-synthesised
    calls = [];
    expect(await ensureLineAudio(again, gv, deps())).toBe(again);
    expect(calls).toHaveLength(0);
  });

  it('no azure key on quota error → Thai error naming the line', async () => {
    geminiMode = 'quota';
    repos.settings.update({ azureKey: undefined });
    await expect(ensureLineAudio(mkLine(), gv, deps())).rejects.toThrow(
      `บรรทัด "${mkLine().text.slice(0, 20)}…": โควตาเสียง Gemini หมดชั่วคราว`,
    );
  });

  it('voiceFallback none rethrows even with an azure key', async () => {
    geminiMode = 'quota';
    repos.settings.update({ voiceFallback: 'none' });
    await expect(ensureLineAudio(mkLine(), gv, deps())).rejects.toThrow(/^บรรทัด "/);
  });
});

describe('routes', () => {
  it('GET /api/voices/gemini returns fallback list without key', async () => {
    repos.settings.update({ geminiApiKey: undefined });
    const app = buildApp({
      repos, port: 80, dataDir: tmp, audioDir: tmp, uploadsDir: tmp, rendersDir: tmp, framesDir: tmp, fetchImpl,
      queue: { enqueue() {}, status: () => [] },
    });
    const res = await app.inject({ method: 'GET', url: '/api/voices/gemini' });
    expect(res.json()).toEqual({ voices: GEMINI_FALLBACK_VOICES });
    expect(calls).toHaveLength(0);

    const put = await app.inject({ method: 'PUT', url: '/api/settings', payload: { ttsModel: 'm2', voiceFallback: 'none' } });
    expect(put.json()).toMatchObject({ ttsModel: 'm2', voiceFallback: 'none' });

    repos.settings.update({ geminiApiKey: 'gk' });
    const test = await app.inject({
      method: 'POST', url: '/api/characters/ph-a/voice-test',
      payload: { text: 'ทดสอบ', voice: gv, emotion: 'โกรธ' },
    });
    expect(test.statusCode).toBe(200);
    expect(calls.at(-1)!.body.contents[0].parts[0].speech_metadata.style).toBe('เสียงนุ่ม, โกรธ');
    await app.close();
  });
});

describe('backupBeforeV2', () => {
  it('backs up once before first write', () => {
    const dataDir = fs.mkdtempSync(path.join(tmp, 'data-'));
    const r = createRepos(openDb(':memory:'), { beforeFirstV2Write: (x) => backupBeforeV2(dataDir, x) });
    expect(r.settings.get().schemaVersion).toBe(1);
    r.characters.create(repos.characters.get('ph-a')! as never);
    const dir = path.join(dataDir, 'backup');
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^app-\d{8}-\d{6}\.db$/);
    expect(r.settings.get().schemaVersion).toBe(2);
    r.series.create({ name: 'x', bible: '', styleGuide: '', characterIds: [], captionTemplate: '' } as never);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });
});

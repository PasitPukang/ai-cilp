import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { CharacterVoice, Line, Script } from '@clip/core';
import { PLACEHOLDER_CHARACTERS } from '@clip/video';
import { buildApp, type AppDeps } from '../src/app';
import { openDb } from '../src/db/db';
import { createRepos, type Repos } from '../src/db/repos';
import { LlmUnavailableError, type LlmClient } from '../src/llm/types';
import type { RenderJobView } from '../src/render/queue';
import { seed, SEED_SERIES_NAME } from '../src/seed';

let tmp: string;
let repos: Repos;
let app: FastifyInstance;
let queue: { enqueue: Mock<(episodeId: string) => void>; status: Mock<() => RenderJobView[]> };
let dirs: Pick<AppDeps, 'dataDir' | 'audioDir' | 'uploadsDir' | 'rendersDir' | 'framesDir'>;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-api-'));
  dirs = {
    dataDir: tmp,
    audioDir: path.join(tmp, 'audio'),
    uploadsDir: path.join(tmp, 'uploads'),
    rendersDir: path.join(tmp, 'renders'),
    framesDir: path.join(tmp, 'frames'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'app.db'), 'SECRET DB');
  repos = createRepos(openDb(':memory:'));
  seed(repos);
  const job: RenderJobView = { id: 'j1', episodeId: 'e1', episodeNumber: 1, status: 'queued', notBefore: null };
  queue = { enqueue: vi.fn(), status: vi.fn(() => [job]) };
});

afterEach(async () => {
  await app?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// light-my-request sends `Host: localhost:80` by default, so the app under test "runs" on port 80.
async function start(over: Partial<AppDeps> = {}) {
  app = await buildApp({ repos, queue, port: 80, ...dirs, ...over });
  return app;
}

const fakeLlm = (...responses: string[]): LlmClient => ({
  name: 'fake',
  async complete() {
    const next = responses.shift();
    if (next === undefined) throw new Error('no more responses');
    return next;
  },
});

const series = () => repos.series.list()[0];

const line = (id: string, speakerId: string, text: string, audio?: Line['audio']): Line => ({
  id,
  speakerId,
  kind: 'dialogue',
  emotion: '',
  text,
  states: [{ characterId: speakerId, expression: 'normal', action: 'idle' }],
  effects: [],
  ...(audio ? { audio } : {}),
});

const script = (over: { backgroundId?: string; text?: string } = {}): Script => ({
  title: 'ตอนทดลอง',
  summary: 'สรุป',
  caption: 'แคปชัน',
  hashtags: ['#ก', '#ข', '#ค'],
  shots: [
    {
      id: 's1',
      backgroundId: over.backgroundId ?? 'ph-bg',
      camera: 'static',
      characters: [
        { characterId: 'ph-a', slot: 'left', facing: 'right' },
        { characterId: 'ph-b', slot: 'right', facing: 'left' },
      ],
      lines: [
        line('l1', 'ph-a', over.text ?? 'สวัสดี', { file: 'a.wav', durationMs: 900, mouth: [0, 1], hash: 'h1', provider: 'azure', fallback: false }),
        line('l2', 'ph-b', 'หวัดดี'),
      ],
    },
  ],
});

const createEpisode = (status: 'draft' | 'edited' | 'done' = 'draft') => {
  const e = repos.episodes.create({ seriesId: series().id, idea: 'ไอเดีย', script: script(), status });
  return status === 'done' ? repos.episodes.update(e.id, { renderFile: `${e.id}/EP1.mp4` }) : e;
};

function multipart(fields: Record<string, string>, files: Record<string, { filename: string; data: Buffer }> = {}) {
  const boundary = '----cliptestboundary';
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const [name, f] of Object.entries(files)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${f.filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      f.data,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe('seeding', () => {
  it('first boot seeds ซีรีส์ทดลอง with ph-a and ph-b, the placeholder background, and is idempotent', async () => {
    await start();
    const res = await app.inject({ method: 'GET', url: '/api/series' });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'ซีรีส์ทดลอง', characterIds: ['ph-a', 'ph-b'], captionTemplate: '', styleGuide: '' });
    expect(SEED_SERIES_NAME).toBe('ซีรีส์ทดลอง');
    expect(list[0].bible).toMatch(/[฀-๿]/);
    expect(repos.characters.get('ph-a')?.name).toBe(PLACEHOLDER_CHARACTERS[0].name);
    expect(repos.characters.get('ph-b')?.locked).toBe(true);
    expect(repos.backgrounds.get('ph-bg')?.kind).toBe('svg');

    seed(repos);
    expect(repos.series.list()).toHaveLength(1);
    expect(repos.characters.list()).toHaveLength(2);
    expect(repos.backgrounds.list()).toHaveLength(1);
  });
});

describe('settings', () => {
  it('GET /settings masks keys; absent keys are null', async () => {
    repos.settings.update({ claudeApiKey: 'sk-ant-abcdef1234', azureKey: 'azurekey9876' });
    await start();
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.claudeApiKey).toBe('••••1234');
    expect(body.azureKey).toBe('••••9876');
    expect(body.geminiApiKey).toBeNull();
    expect(JSON.stringify(body)).not.toContain('abcdef');
    expect(body.episodesPerDay).toBe(2);
  });

  it('PUT keeps a key sent back masked, clears a key sent as empty string, sets a new key', async () => {
    repos.settings.update({ claudeApiKey: 'sk-ant-abcdef1234', azureKey: 'azurekey9876' });
    await start();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { claudeApiKey: '••••1234', azureKey: '', geminiApiKey: 'gem-5555', episodesPerDay: 3 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ claudeApiKey: '••••1234', azureKey: null, geminiApiKey: '••••5555', episodesPerDay: 3 });
    const stored = repos.settings.get();
    expect(stored.claudeApiKey).toBe('sk-ant-abcdef1234');
    expect(stored.azureKey).toBeUndefined();
    expect(stored.geminiApiKey).toBe('gem-5555');
  });

  it('PUT rejects out-of-bounds values with a Thai 400', async () => {
    await start();
    for (const payload of [
      { episodesPerDay: 11 },
      { episodesPerDay: 0 },
      { episodesPerDay: 1.5 },
      { renderAfterHour: 24 },
      { azureRegion: 'south east/asia' },
      { llmProvider: 'gpt' },
    ]) {
      const res = await app.inject({ method: 'PUT', url: '/api/settings', payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().message).toMatch(/^ข้อมูลไม่ถูกต้อง: /);
    }
    const ok = await app.inject({ method: 'PUT', url: '/api/settings', payload: { renderAfterHour: null, azureRegion: 'eastus2' } });
    expect(ok.statusCode).toBe(200);
    expect(repos.settings.get().azureRegion).toBe('eastus2');
    expect(repos.settings.get().episodesPerDay).toBe(2);
  });
});

describe('series subtitle style', () => {
  it('PUT /series/:id rejects a font size above 90 and accepts 90', async () => {
    await start();
    const url = `/api/series/${series().id}`;
    const bad = await app.inject({ method: 'PUT', url, payload: { subtitleStyle: { fontSize: 120, topPx: 260 } } });
    expect(bad.statusCode).toBe(400);
    expect(repos.series.get(series().id)?.subtitleStyle.fontSize).toBe(84);
    const ok = await app.inject({ method: 'PUT', url, payload: { subtitleStyle: { fontSize: 90, topPx: 260 } } });
    expect(ok.statusCode).toBe(200);
    expect(repos.series.get(series().id)?.subtitleStyle.fontSize).toBe(90);
  });
});

describe('episodes', () => {
  it('POST /episodes/draft in paste mode → 409 with prompt; repeating with pastedResponse → 200 draft', async () => {
    repos.settings.update({ llmProvider: 'paste' });
    await start();
    const first = await app.inject({ method: 'POST', url: '/api/episodes/draft', payload: { seriesId: series().id, idea: 'ไปตลาด' } });
    expect(first.statusCode).toBe(409);
    expect(first.json().kind).toBe('paste');
    expect(first.json().prompt).toContain('ไปตลาด');
    expect(first.json().message).toMatch(/[฀-๿]/);

    const second = await app.inject({
      method: 'POST',
      url: '/api/episodes/draft',
      payload: { seriesId: series().id, idea: 'ไปตลาด', pastedResponse: JSON.stringify(script()) },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ status: 'draft', number: 1, idea: 'ไปตลาด', seriesId: series().id });
    expect(repos.episodes.list()).toHaveLength(1);
  });

  it('GET /episodes filters by seriesId; GET /episodes/:id of a missing id → 404 Thai', async () => {
    const e = createEpisode();
    await start();
    const list = await app.inject({ method: 'GET', url: `/api/episodes?seriesId=${series().id}` });
    expect(list.json().map((x: { id: string }) => x.id)).toEqual([e.id]);
    const none = await app.inject({ method: 'GET', url: '/api/episodes?seriesId=other' });
    expect(none.json()).toEqual([]);
    const missing = await app.inject({ method: 'GET', url: '/api/episodes/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().message).toBe('ไม่พบตอนนี้');
  });

  it('PUT /episodes/:id with an empty backgroundId → "not selected" Thai message', async () => {
    const e = createEpisode();
    await start();
    const res = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { script: script({ backgroundId: '' }) } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('ช็อต 1: ยังไม่ได้เลือกพื้นหลัง');
    expect(res.json().detail).toContain('unknown backgroundId ""');
  });

  it('PUT /episodes/:id with unknown backgroundId → 400 Thai message', async () => {
    const e = createEpisode();
    await start();
    const res = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { script: script({ backgroundId: 'nope' }) } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('ข้อมูลไม่ถูกต้อง: ช็อต 1: ไม่พบพื้นหลังที่เลือก (อาจถูกลบไปแล้ว)');
    expect(res.json().detail).toBe('shots.0.backgroundId: unknown backgroundId "nope"');
    expect(repos.episodes.get(e.id)?.script.shots[0].backgroundId).toBe('ph-bg');
  });

  it('PUT keeps stored audio for surviving line ids (UI omits it), drops client audio, draft → edited', async () => {
    const e = createEpisode('draft');
    await start();
    const edited = script({ text: 'สวัสดีจ้า' });
    delete edited.shots[0].lines[0].audio;
    edited.shots[0].lines[1].audio = { file: '../../evil.wav', durationMs: 1, mouth: [], hash: 'x', provider: 'azure', fallback: false };
    const res = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { script: edited, idea: 'ใหม่' } });
    expect(res.statusCode).toBe(200);
    const saved = repos.episodes.get(e.id)!;
    expect(saved.status).toBe('edited');
    expect(saved.idea).toBe('ใหม่');
    expect(saved.script.shots[0].lines[0]).toMatchObject({ text: 'สวัสดีจ้า', audio: { file: 'a.wav', hash: 'h1', provider: 'azure', fallback: false } });
    expect(saved.script.shots[0].lines[1].audio).toBeUndefined();
  });

  it('PUT with the same idea and script leaves a draft a draft', async () => {
    const e = createEpisode('draft');
    await start();
    const res = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { idea: e.idea, script: e.script } });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('draft');
  });

  it('PUT on a done episode with a changed script keeps renderFile and sets edited; unchanged stays done', async () => {
    const e = createEpisode('done');
    await start();
    const same = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { script: script() } });
    expect(same.json().status).toBe('done');
    const changed = await app.inject({ method: 'PUT', url: `/api/episodes/${e.id}`, payload: { script: script({ text: 'ใหม่' }) } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ status: 'edited', renderFile: `${e.id}/EP1.mp4` });
  });

  it('PUT, rewrite and line-audio while rendering → 409 and nothing changes', async () => {
    const e = repos.episodes.update(createEpisode('edited').id, { status: 'rendering' });
    const ensureLineAudio = vi.fn(async (l: Line, _voice: CharacterVoice) => l);
    const rewriteEpisode = vi.fn();
    await start({ services: { ensureLineAudio, rewriteEpisode } });
    for (const req of [
      { method: 'PUT' as const, url: `/api/episodes/${e.id}`, payload: { script: script({ text: 'ใหม่' }) } },
      { method: 'POST' as const, url: `/api/episodes/${e.id}/rewrite`, payload: { idea: 'อื่น' } },
      { method: 'POST' as const, url: `/api/episodes/${e.id}/lines/l1/audio` },
    ]) {
      const res = await app.inject(req);
      expect(res.statusCode, req.url).toBe(409);
      expect(res.json()).toEqual({ message: 'กำลังเรนเดอร์ตอนนี้อยู่ รอให้เสร็จก่อนแก้บท' });
    }
    expect(rewriteEpisode).not.toHaveBeenCalled();
    expect(ensureLineAudio).not.toHaveBeenCalled();
    expect(repos.episodes.get(e.id)).toEqual(e);
  });

  it('POST /episodes/:id/posted without aiLabelConfirmed → 400; before render → 400; done → posted', async () => {
    const draft = createEpisode('draft');
    const done = createEpisode('done');
    await start();
    const noLabel = await app.inject({ method: 'POST', url: `/api/episodes/${done.id}/posted`, payload: {} });
    expect(noLabel.statusCode).toBe(400);
    expect(noLabel.json().message).toBe('กรุณายืนยันว่าติดป้าย AI-generated แล้ว');
    const falseLabel = await app.inject({ method: 'POST', url: `/api/episodes/${done.id}/posted`, payload: { aiLabelConfirmed: 'yes' } });
    expect(falseLabel.statusCode).toBe(400);

    const notRendered = await app.inject({ method: 'POST', url: `/api/episodes/${draft.id}/posted`, payload: { aiLabelConfirmed: true } });
    expect(notRendered.statusCode).toBe(400);
    expect(notRendered.json().message).toBe('คลิปยังเรนเดอร์ไม่เสร็จ');

    const ok = await app.inject({ method: 'POST', url: `/api/episodes/${done.id}/posted`, payload: { aiLabelConfirmed: true } });
    expect(ok.statusCode).toBe(200);
    expect(repos.episodes.get(done.id)?.status).toBe('posted');
  });

  it('POST /episodes/:id/lines/:lineId/audio synthesizes with the speaker voice and saves the line', async () => {
    const e = createEpisode();
    const ensureLineAudio = vi.fn(async (l: Line, _voice: CharacterVoice) => ({ ...l, audio: { file: 'new.wav', durationMs: 1200, mouth: [0.5], hash: 'nh', provider: 'azure' as const, fallback: false } }));
    await start({ services: { ensureLineAudio } });
    const res = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/lines/l2/audio` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'l2', audio: { file: 'new.wav' } });
    expect(ensureLineAudio.mock.calls[0][1]).toEqual(PLACEHOLDER_CHARACTERS[1].voice);
    expect(repos.episodes.get(e.id)?.script.shots[0].lines[1].audio?.file).toBe('new.wav');

    const missing = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/lines/zzz/audio` });
    expect(missing.statusCode).toBe(404);
  });

  it('POST /episodes/:id/audio keeps an edit made during synthesis and merges audio only into unchanged lines', async () => {
    const e = createEpisode('edited');
    let first = true;
    const ensureLineAudio = vi.fn(async (l: Line, _voice: CharacterVoice) => {
      if (first) {
        first = false;
        // The user saves an edit while the episode's audio is being synthesized.
        const edited = structuredClone(repos.episodes.get(e.id)!.script);
        edited.title = 'แก้ระหว่างสร้างเสียง';
        edited.shots[0].lines[1].text = 'ข้อความใหม่';
        repos.episodes.update(e.id, { script: edited });
      }
      return { ...l, audio: { file: `${l.id}.wav`, durationMs: 1000, mouth: [], hash: `h-${l.id}`, provider: 'azure' as const, fallback: false } };
    });
    await start({ services: { ensureLineAudio } });
    const res = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/audio` });
    expect(res.statusCode).toBe(200);
    expect(ensureLineAudio).toHaveBeenCalledTimes(2);
    const saved = repos.episodes.get(e.id)!;
    expect(saved.script.title).toBe('แก้ระหว่างสร้างเสียง');
    expect(saved.script.shots[0].lines[0].audio?.file).toBe('l1.wav');
    expect(saved.script.shots[0].lines[1]).toMatchObject({ text: 'ข้อความใหม่' });
    expect(saved.script.shots[0].lines[1].audio).toBeUndefined();
    expect(res.json().script.title).toBe('แก้ระหว่างสร้างเสียง');
  });

  it('POST /episodes/:id/audio → 409 while rendering, also when rendering starts during synthesis', async () => {
    const e = createEpisode('edited');
    const ensureLineAudio = vi.fn(async (l: Line, _voice: CharacterVoice) => {
      repos.episodes.update(e.id, { status: 'rendering' });
      return { ...l, audio: { file: 'x.wav', durationMs: 1, mouth: [], hash: 'x', provider: 'azure' as const, fallback: false } };
    });
    await start({ services: { ensureLineAudio } });
    const during = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/audio` });
    expect(during.statusCode).toBe(409);
    expect(repos.episodes.get(e.id)?.script.shots[0].lines[1].audio).toBeUndefined();

    ensureLineAudio.mockClear();
    const before = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/audio` });
    expect(before.statusCode).toBe(409);
    expect(before.json().message).toBe('กำลังเรนเดอร์ตอนนี้อยู่ รอให้เสร็จก่อนแก้บท');
    expect(ensureLineAudio).not.toHaveBeenCalled();
  });

  it('render of an unknown episode → 404 (real queue)', async () => {
    await start({ queue: undefined });
    const res = await app.inject({ method: 'POST', url: '/api/episodes/nope/render' });
    expect(res.statusCode).toBe(404);
    expect(res.json().message).toBe('ไม่พบตอนนี้');
  });

  it('render enqueues; GET /render-queue returns the queue status', async () => {
    const e = createEpisode('edited');
    await start();
    const res = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/render` });
    expect(res.json()).toEqual({ queued: true });
    expect(queue.enqueue).toHaveBeenCalledWith(e.id);
    const status = await app.inject({ method: 'GET', url: '/api/render-queue' });
    expect(status.json()).toEqual([{ id: 'j1', episodeId: 'e1', episodeNumber: 1, status: 'queued', notBefore: null }]);
  });
});

describe('characters', () => {
  it('voice-test uses the unsaved voice from the body and returns the file; validates text', async () => {
    const ensureLineAudio = vi.fn(async (l: Line, _voice: CharacterVoice) => ({ ...l, audio: { file: 'vt.wav', durationMs: 1, mouth: [], hash: 'v', provider: 'azure' as const, fallback: false } }));
    await start({ services: { ensureLineAudio } });
    const voice = { provider: 'azure', voiceName: 'th-TH-AcharaNeural', pitchPct: 10, ratePct: -5 };
    const res = await app.inject({ method: 'POST', url: '/api/characters/ph-a/voice-test', payload: { text: 'ทดสอบเสียง', voice } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ file: 'vt.wav', fallback: false });
    expect(ensureLineAudio.mock.calls[0][0]).toMatchObject({ id: 'voice-test', text: 'ทดสอบเสียง' });
    expect(ensureLineAudio.mock.calls[0][1]).toEqual(voice);

    await app.inject({ method: 'POST', url: '/api/characters/ph-b/voice-test', payload: { text: 'ค่าเดิม' } });
    expect(ensureLineAudio.mock.calls[1][1]).toEqual(PLACEHOLDER_CHARACTERS[1].voice);

    for (const text of ['', '   ', 'ก'.repeat(201)]) {
      const bad = await app.inject({ method: 'POST', url: '/api/characters/ph-a/voice-test', payload: { text } });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().message).toMatch(/[฀-๿]/);
    }
  });

  it('POST /characters/generate (multipart) creates a character from the LLM rig', async () => {
    await start({ makeLlm: () => fakeLlm(JSON.stringify(PLACEHOLDER_CHARACTERS[0].rig)) });
    const mp = multipart({ name: 'ใหม่', personality: 'ขี้อาย', description: 'แมวสีส้ม' });
    const res = await app.inject({ method: 'POST', url: '/api/characters/generate', ...mp });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'ใหม่', personality: 'ขี้อาย', locked: false });
    expect(repos.characters.list()).toHaveLength(3);
  });

  it('revise on a locked character → 409 LockedError message', async () => {
    await start({ makeLlm: () => fakeLlm() });
    const res = await app.inject({ method: 'POST', url: '/api/characters/ph-a/revise', payload: { instruction: 'ใส่หมวก' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('ตัวละครนี้ถูกล็อกแล้ว แก้หน้าตาไม่ได้');
  });
});

describe('backgrounds', () => {
  it('POST /backgrounds/upload stores a PNG; a non-image → 400 UploadError message', async () => {
    await start();
    const realPng = execFileSync(ffmpegPath as unknown as string, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366cc:s=1080x1920', '-frames:v', '1', '-f', 'image2', '-c:v', 'png', '-'], { maxBuffer: 1 << 24 });
    const ok = await app.inject({
      method: 'POST',
      url: '/api/backgrounds/upload',
      ...multipart({ name: 'ห้องครัว', tags: 'indoor, kitchen' }, { file: { filename: 'k.png', data: realPng } }),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().background).toMatchObject({ name: 'ห้องครัว', kind: 'image', tags: ['indoor', 'kitchen'] });
    expect(fs.existsSync(path.join(dirs.uploadsDir, ok.json().background.imageFile))).toBe(true);

    const bad = await app.inject({
      method: 'POST',
      url: '/api/backgrounds/upload',
      ...multipart({ name: 'x' }, { file: { filename: 'x.gif', data: Buffer.from('GIF89a') } }),
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toBe('รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP');
  });
});

describe('error mapping', () => {
  it('an oversized multipart file → 413 with a Thai message', async () => {
    await start({ maxUploadBytes: 8 });
    const res = await app.inject({
      method: 'POST',
      url: '/api/backgrounds/upload',
      ...multipart({ name: 'ใหญ่' }, { file: { filename: 'big.png', data: Buffer.concat([PNG, Buffer.alloc(64)]) } }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ message: 'ไฟล์หรือข้อมูลใหญ่เกินกำหนด' });
    expect(repos.backgrounds.list()).toHaveLength(1);
  });

  it('LlmUnavailableError → 503; unknown English error → 500 generic Thai message', async () => {
    let fail: Error = new LlmUnavailableError('ยังไม่ได้ล็อกอิน Claude');
    await start({
      makeLlm: () => ({
        name: 'x',
        complete: async () => {
          throw fail;
        },
      }),
    });
    const r1 = await app.inject({ method: 'POST', url: '/api/episodes/draft', payload: { seriesId: series().id } });
    expect(r1.statusCode).toBe(503);
    expect(r1.json()).toEqual({ message: 'ยังไม่ได้ล็อกอิน Claude' });

    fail = new Error('ECONNRESET something internal');
    const r2 = await app.inject({ method: 'POST', url: '/api/episodes/draft', payload: { seriesId: series().id } });
    expect(r2.statusCode).toBe(500);
    expect(r2.json()).toEqual({ message: 'เกิดข้อผิดพลาดในระบบ' });
  });

  it('malformed JSON body → 400 with a Thai message; unknown /api route → 404 JSON', async () => {
    await start();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/episodes/draft',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/[฀-๿]/);
    const none = await app.inject({ method: 'GET', url: '/api/nothing' });
    expect(none.statusCode).toBe(404);
    expect(none.json().message).toMatch(/[฀-๿]/);
  });
});

describe('host and origin checks', () => {
  const forbidden = { message: 'ไม่อนุญาตคำขอนี้' };

  it('rejects a foreign Host (DNS rebinding) with 403, accepts 127.0.0.1 and localhost on the app port', async () => {
    await start({ port: 5170 });
    for (const host of ['evil.example:5170', '127.0.0.1:9999', 'localhost', '127.0.0.1.evil.com:5170']) {
      const res = await app.inject({ method: 'GET', url: '/api/series', headers: { host } });
      expect(res.statusCode, host).toBe(403);
      expect(res.json()).toEqual(forbidden);
    }
    for (const host of ['127.0.0.1:5170', 'localhost:5170', 'LOCALHOST:5170']) {
      const res = await app.inject({ method: 'GET', url: '/api/series', headers: { host } });
      expect(res.statusCode, host).toBe(200);
    }
    const files = await app.inject({ method: 'GET', url: '/files/uploads/x', headers: { host: 'evil.example' } });
    expect(files.statusCode).toBe(403);
  });

  it('rejects writes from a foreign Origin; allows the app, the Vite dev origin and no Origin', async () => {
    await start({ port: 5170 });
    const post = (origin?: string) =>
      app.inject({
        method: 'PUT',
        url: '/api/settings',
        headers: { host: '127.0.0.1:5170', ...(origin ? { origin } : {}) },
        payload: { episodesPerDay: 3 },
      });
    for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:9999', 'http://localhost:5170.evil.com']) {
      const res = await post(origin);
      expect(res.statusCode, origin).toBe(403);
      expect(res.json()).toEqual(forbidden);
    }
    expect(repos.settings.get().episodesPerDay).toBe(2);
    for (const origin of [
      undefined,
      'http://127.0.0.1:5170',
      'http://localhost:5170',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]) {
      expect((await post(origin)).statusCode, String(origin)).toBe(200);
    }
    // A cross-origin GET is harmless to answer (the browser hides the response without CORS).
    const get = await app.inject({
      method: 'GET',
      url: '/api/series',
      headers: { host: '127.0.0.1:5170', origin: 'https://evil.example' },
    });
    expect(get.statusCode).toBe(200);
  });

  it('a multipart POST from a foreign Origin is rejected before any upload is written', async () => {
    await start({ port: 5170 });
    const mp = multipart({ name: 'x' }, { file: { filename: 'k.png', data: PNG } });
    const res = await app.inject({
      method: 'POST',
      url: '/api/backgrounds/upload',
      payload: mp.payload,
      headers: { ...mp.headers, host: 'localhost:5170', origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(fs.readdirSync(dirs.uploadsDir)).toEqual([]);
  });
});

describe('static files', () => {
  it('serves /files/uploads/x; app.db and traversal → 404', async () => {
    fs.writeFileSync(path.join(dirs.uploadsDir, 'x.png'), PNG);
    fs.writeFileSync(path.join(dirs.audioDir, 'a.wav'), 'WAV');
    await start();
    const ok = await app.inject({ method: 'GET', url: '/files/uploads/x.png' });
    expect(ok.statusCode).toBe(200);
    expect(ok.rawPayload.equals(PNG)).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/files/audio/a.wav' })).body).toBe('WAV');

    for (const url of [
      '/files/../app.db',
      '/files/app.db',
      '/files/%2e%2e/app.db',
      '/files/uploads/../app.db',
      '/files/uploads/%2e%2e/app.db',
      '/files/uploads/..%2fapp.db',
      '/files/uploads/..%5capp.db',
      '/files/frames/x.png',
      '/files/uploads/missing.png',
      '/files/uploads',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain('SECRET DB');
    }
  });

  it('a symlink inside uploads that points outside it → 404; names needing URL encoding are served', async () => {
    fs.symlinkSync(path.join(tmp, 'app.db'), path.join(dirs.uploadsDir, 'link.png'));
    fs.writeFileSync(path.join(dirs.uploadsDir, 'a b#1.png'), PNG);
    fs.writeFileSync(path.join(dirs.uploadsDir, '100%ก.png'), 'PCT');
    await start();
    const link = await app.inject({ method: 'GET', url: '/files/uploads/link.png' });
    expect(link.statusCode).toBe(404);
    expect(link.body).not.toContain('SECRET DB');
    const spaced = await app.inject({ method: 'GET', url: '/files/uploads/a%20b%231.png' });
    expect(spaced.statusCode).toBe(200);
    expect(spaced.rawPayload.equals(PNG)).toBe(true);
    const pct = await app.inject({ method: 'GET', url: `/files/uploads/${encodeURIComponent('100%ก.png')}` });
    expect(pct.statusCode).toBe(200);
    expect(pct.body).toBe('PCT');
  });

  it('serves the web build with SPA fallback when webDistDir is given', async () => {
    const web = path.join(tmp, 'web-dist');
    fs.mkdirSync(path.join(web, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log(1)');
    await start({ webDistDir: web });
    expect((await app.inject({ method: 'GET', url: '/' })).body).toContain('id="root"');
    expect((await app.inject({ method: 'GET', url: '/episodes/123' })).body).toContain('id="root"');
    expect((await app.inject({ method: 'GET', url: '/assets/app.js' })).body).toBe('console.log(1)');
    const api = await app.inject({ method: 'GET', url: '/api/nothing' });
    expect(api.statusCode).toBe(404);
    expect(api.headers['content-type']).toContain('application/json');
    expect((await app.inject({ method: 'GET', url: '/files/nothing.txt' })).statusCode).toBe(404);
  });

  it('without webDistDir, / is a 404', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });
});

describe('series subtitle position merge', () => {
  it('saving other fields never flips a stored bottom position back to top', async () => {
    await start();
    const url = `/api/series/${series().id}`;
    repos.series.update(series().id, { subtitleStyle: { fontSize: 84, topPx: 260, position: 'bottom' } });
    const res = await app.inject({ method: 'PUT', url, payload: { name: 'ชื่อใหม่', subtitleStyle: { fontSize: 80, topPx: 200 } } });
    expect(res.statusCode).toBe(200);
    expect(repos.series.get(series().id)?.subtitleStyle).toEqual({ fontSize: 80, topPx: 200, position: 'bottom' });
    const narr = await app.inject({ method: 'PUT', url, payload: { narrator: { characterId: series().characterIds[0] }, allowNewBackgrounds: true } });
    expect(narr.statusCode).toBe(200);
    expect(repos.series.get(series().id)).toMatchObject({ narrator: { characterId: series().characterIds[0] }, allowNewBackgrounds: true });
    expect(repos.series.get(series().id)?.subtitleStyle.position).toBe('bottom');
  });
});

describe('series narrator must be a series character', () => {
  it('rejects a narrator outside the cast, and removing the narrator from characterIds', async () => {
    await start();
    const url = `/api/series/${series().id}`;
    const [first] = series().characterIds;
    const bad = await app.inject({ method: 'PUT', url, payload: { narrator: { characterId: 'ph-zzz' } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message ?? bad.body).toContain('ผู้บรรยายต้องเป็นตัวละครในซีรีส์นี้');
    await app.inject({ method: 'PUT', url, payload: { narrator: { characterId: first } } });
    const drop = await app.inject({ method: 'PUT', url, payload: { characterIds: series().characterIds.filter((c) => c !== first) } });
    expect(drop.statusCode).toBe(400);
    expect(repos.series.get(series().id)?.narrator).toEqual({ characterId: first });
    const ok = await app.inject({ method: 'PUT', url, payload: { narrator: {}, characterIds: series().characterIds.filter((c) => c !== first) } });
    expect(ok.statusCode).toBe(200);
  });
});

describe('series narrator edge cases', () => {
  it('a stored dangling narrator does not block a name-only PUT', async () => {
    await start();
    repos.series.update(series().id, { narrator: { characterId: 'gone' } });
    const res = await app.inject({ method: 'PUT', url: `/api/series/${series().id}`, payload: { name: 'ชื่อใหม่' } });
    expect(res.statusCode).toBe(200);
    expect(repos.series.get(series().id)?.name).toBe('ชื่อใหม่');
  });

  it('a series created without a narrator has narrator {} and saves a name or a cast change', async () => {
    await start();
    const created = await app.inject({ method: 'POST', url: '/api/series', payload: { name: 'ใหม่', bible: '', characterIds: [] } });
    expect(created.statusCode).toBe(200);
    const { id } = created.json();
    expect(repos.series.get(id)?.narrator).toEqual({});
    const res = await app.inject({ method: 'PUT', url: `/api/series/${id}`, payload: { characterIds: [series().characterIds[0]] } });
    expect(res.statusCode).toBe(200);
  });
});

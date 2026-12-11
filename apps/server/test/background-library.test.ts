import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Script } from '@clip/core';
import { buildApp } from '../src/app';
import { openDb } from '../src/db/db';
import { createRepos, type Repos } from '../src/db/repos';
import { normalizeBackgroundImage } from '../src/services/imageNormalize';
import { UploadError } from '../src/services/uploadError';
import { seed } from '../src/seed';

const FFMPEG = ffmpegPath as unknown as string;
let tmp: string;
let repos: Repos;
let app: FastifyInstance;
const enqueue = vi.fn();

/** Real image of the given size/format made with ffmpeg's color source. */
function makeImage(width: number, height: number, ext: 'png' | 'jpg' | 'webp'): Buffer {
  const out = path.join(tmp, `gen.${ext}`);
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x3366cc:s=${width}x${height}`, '-frames:v', '1', out]);
  return fs.readFileSync(out);
}

function size(png: Buffer): { width: number; height: number } {
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function multipart(fields: Record<string, string>, files: Record<string, { filename: string; data: Buffer }> = {}) {
  const boundary = '----cliptestboundary';
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const [name, f] of Object.entries(files)) {
    chunks.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${f.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      f.data,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-lib-'));
  const dirs = {
    dataDir: tmp,
    audioDir: path.join(tmp, 'audio'),
    uploadsDir: path.join(tmp, 'uploads'),
    rendersDir: path.join(tmp, 'renders'),
    framesDir: path.join(tmp, 'frames'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  repos = createRepos(openDb(':memory:'));
  seed(repos);
  enqueue.mockReset();
  app = await buildApp({ repos, queue: { enqueue, status: () => [] }, port: 80, ...dirs });
});

afterEach(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('normalizeBackgroundImage', () => {
  it('normalises 1080x1920 png to 1300x1920 without a warning', async () => {
    const r = await normalizeBackgroundImage(makeImage(1080, 1920, 'png'), 'png', FFMPEG);
    expect(size(r.png)).toEqual({ width: 1300, height: 1920 });
    expect(r.warning).toBeUndefined();
  });

  it('landscape jpg gets the Thai warning and is cropped to 1300x1920', async () => {
    const r = await normalizeBackgroundImage(makeImage(1440, 1080, 'jpg'), 'jpg', FFMPEG);
    expect(size(r.png)).toEqual({ width: 1300, height: 1920 });
    expect(r.warning).toBe('ภาพไม่ใช่แนวตั้ง ระบบตัดขอบซ้ายขวาออก');
  });

  it('600x800 is rejected as too small', async () => {
    const err = await normalizeBackgroundImage(makeImage(600, 800, 'png'), 'png', FFMPEG).catch((e) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect(err.message).toBe('ภาพเล็กเกินไป ด้านสั้นต้องอย่างน้อย 1080 px');
  });

  it('webp is accepted', async () => {
    const r = await normalizeBackgroundImage(makeImage(1080, 1920, 'webp'), 'webp', FFMPEG);
    expect(size(r.png)).toEqual({ width: 1300, height: 1920 });
  });

  it('leaves no temp files behind', async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('bg-norm-'));
    await normalizeBackgroundImage(makeImage(600, 800, 'png'), 'png', FFMPEG).catch(() => undefined);
    expect(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('bg-norm-'))).toEqual(before);
  });
});

describe('POST /api/backgrounds/upload', () => {
  const upload = (filename: string, data: Buffer) =>
    app.inject({ method: 'POST', url: '/api/backgrounds/upload', ...multipart({ name: 'ห้อง' }, { file: { filename, data } }) });

  it('stores a normalised png', async () => {
    const res = await upload('a.webp', makeImage(1080, 1920, 'webp'));
    expect(res.statusCode).toBe(200);
    const bg = res.json();
    expect(bg).toMatchObject({ kind: 'image', status: 'ready' });
    expect(bg.imageFile).toMatch(/\.png$/);
    expect(size(fs.readFileSync(path.join(tmp, 'uploads', bg.imageFile)))).toEqual({ width: 1300, height: 1920 });
  });

  it('webp renamed to .png is rejected in Thai', async () => {
    const res = await upload('a.png', makeImage(1080, 1920, 'webp'));
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP');
    expect(fs.readdirSync(path.join(tmp, 'uploads'))).toEqual([]);
  });

  it('25MB file is rejected in Thai', async () => {
    const big = Buffer.concat([makeImage(1080, 1920, 'png'), Buffer.alloc(25 * 1024 * 1024)]);
    const res = await upload('a.png', big);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('ไฟล์ใหญ่เกิน 20MB');
  });
});

describe('library waiting entries', () => {
  const request = (payload: object) => app.inject({ method: 'POST', url: '/api/backgrounds/request', payload });

  it('request creates a waiting image background with a prompt', async () => {
    const res = await request({ name: '  # ห้อง\nครัว ', description: '## ครัวไม้   อบอุ่น', tags: ['ในบ้าน'] });
    expect(res.statusCode).toBe(200);
    const bg = res.json();
    expect(bg).toMatchObject({ kind: 'image', status: 'waiting', name: 'ห้อง ครัว', description: 'ครัวไม้ อบอุ่น', tags: ['ในบ้าน'] });
    expect(bg.imageFile).toBeUndefined();
    expect(bg.prompt).toContain('ครัวไม้ อบอุ่น.');
    expect(bg.prompt).toContain('vertical 9:16');
    expect(repos.backgrounds.get(bg.id)).toEqual(bg);
  });

  it('request with seriesId appends that series style guide', async () => {
    const s = repos.series.list()[0];
    repos.series.update(s.id, { styleGuide: 'pastel palette' });
    const bg = (await request({ name: 'x', description: 'y', seriesId: s.id })).json();
    expect(bg.prompt).toContain('y. pastel palette.');
  });

  it('request rejects an empty name', async () => {
    expect((await request({ name: '  ', description: 'y' })).statusCode).toBe(400);
  });

  it('upload fills a waiting background and flips it to ready', async () => {
    const waiting = (await request({ name: 'ห้อง', description: 'ห้องนั่งเล่น' })).json();
    const res = await app.inject({
      method: 'POST',
      url: `/api/backgrounds/${waiting.id}/image`,
      ...multipart({}, { file: { filename: 'l.jpg', data: makeImage(1440, 1080, 'jpg') } }),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.warning).toBe('ภาพไม่ใช่แนวตั้ง ระบบตัดขอบซ้ายขวาออก');
    expect(body.background).toMatchObject({ id: waiting.id, status: 'ready', kind: 'image', prompt: waiting.prompt });
    expect(fs.existsSync(path.join(tmp, 'uploads', body.background.imageFile))).toBe(true);
    expect(repos.backgrounds.get(waiting.id)).toEqual(body.background);
  });

  it('upload to an unknown id is 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/backgrounds/nope/image',
      ...multipart({}, { file: { filename: 'l.png', data: makeImage(1080, 1920, 'png') } }),
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('render guard', () => {
  const shot = (id: string, backgroundId: string) => ({
    id,
    backgroundId,
    camera: 'static' as const,
    characters: [{ characterId: 'ph-a', slot: 'left' as const, facing: 'right' as const }],
    lines: [
      {
        id: `${id}-l`,
        speakerId: 'ph-a',
        kind: 'dialogue' as const,
        emotion: '',
        text: 'สวัสดี',
        states: [{ characterId: 'ph-a', expression: 'normal' as const, action: 'idle' as const }],
        effects: [],
      },
    ],
  });
  const episodeUsing = (...backgroundIds: string[]) => {
    const script: Script = {
      title: 't',
      summary: 's',
      caption: 'c',
      hashtags: ['#ก', '#ข', '#ค'],
      shots: backgroundIds.map((bgId, i) => shot(`s${i}`, bgId)),
    };
    return repos.episodes.create({ seriesId: repos.series.list()[0].id, idea: 'x', script, status: 'draft' });
  };
  const waiting = (name: string) => repos.backgrounds.create({ kind: 'image', status: 'waiting', name, description: 'd', prompt: 'p', tags: [] });

  it('render is blocked with a Thai 409 while backgrounds are waiting', async () => {
    const a = waiting('a');
    const b = waiting('b');
    const e = episodeUsing(a.id, b.id, a.id, 'ph-bg');
    const res = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/render` });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('ยังขาดภาพฉากหลัง 2 รูป อัปโหลดให้ครบก่อนเรนเดอร์');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('render is queued once nothing is waiting', async () => {
    const e = episodeUsing('ph-bg');
    const res = await app.inject({ method: 'POST', url: `/api/episodes/${e.id}/render` });
    expect(res.statusCode).toBe(200);
    expect(enqueue).toHaveBeenCalledWith(e.id);
  });

  it('missing-images lists only waiting used backgrounds', async () => {
    const used = waiting('used');
    waiting('unused');
    const e = episodeUsing(used.id, 'ph-bg', used.id);
    const res = await app.inject({ method: 'GET', url: `/api/episodes/${e.id}/missing-images` });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((b: { id: string }) => b.id)).toEqual([used.id]);
  });
});

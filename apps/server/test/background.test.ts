import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import { GenerationError } from '../src/llm/generateValidated';
import type { LlmClient, LlmRequest } from '../src/llm/types';
import { UploadError, buildBackgroundPrompt, generateBackground, uploadBackground } from '../src/services/backgroundService';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const REJECT = 'รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP';

/** A real 1080x1920 image (uploads are decoded and normalised by ffmpeg). */
function realImage(ext: 'png' | 'jpg'): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-img-'));
  try {
    const out = path.join(dir, `i.${ext}`);
    execFileSync(ffmpegPath as unknown as string, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366cc:s=1080x1920', '-frames:v', '1', out]);
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const layers = (over: Partial<Record<'far' | 'mid' | 'near', string>> = {}) =>
  JSON.stringify({
    far: '<rect x="0" y="0" width="1300" height="1920" fill="#9de"/>',
    mid: '<rect x="100" y="900" width="600" height="850" fill="#c96" stroke="#222" stroke-width="6"/>',
    near: '<circle cx="80" cy="1800" r="60" fill="#3a3" stroke="#222" stroke-width="6"/>',
    ...over,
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

let uploadsDir: string;
beforeEach(() => {
  uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-'));
});
afterEach(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));

const mk = (responses: string[] = []) => {
  const repos = createRepos(openDb(':memory:'));
  const { llm, calls } = fakeLlm(responses);
  return { repos, calls, deps: { repos, llm, uploadsDir } };
};
const input = { name: 'ห้องนั่งเล่น', description: 'ห้องนั่งเล่นอบอุ่น มีโซฟา', tags: ['ในบ้าน'] };

describe('generateBackground', () => {
  it('valid layers saved as svg background', async () => {
    const { deps, repos, calls } = mk([layers()]);
    const bg = await generateBackground(input, deps);
    expect(bg).toMatchObject({ kind: 'svg', name: 'ห้องนั่งเล่น', tags: ['ในบ้าน'] });
    expect(Object.keys(bg.layers ?? {}).sort()).toEqual(['far', 'mid', 'near']);
    expect(bg.imageFile).toBeUndefined();
    expect(repos.backgrounds.get(bg.id)).toEqual(bg);
    expect(calls[0].prompt).toContain('ห้องนั่งเล่นอบอุ่น มีโซฟา');
  });

  it('layer with onload attribute is rejected and retried with the offending path', async () => {
    const bad = layers({ mid: '<rect width="5" height="5" onload="alert(1)"/>' });
    const { deps, repos, calls } = mk([bad, bad, bad]);
    await expect(generateBackground(input, deps)).rejects.toBeInstanceOf(GenerationError);
    expect(calls).toHaveLength(3);
    expect(calls[1].prompt).toContain('mid: SVG rejected: attribute onload is not allowed on <rect>');
    expect(repos.backgrounds.list()).toHaveLength(0);
  });

  it('recovers when the retry fixes the bad layer', async () => {
    const { deps, calls } = mk([layers({ near: '<script/>' }), layers()]);
    const bg = await generateBackground(input, deps);
    expect(bg.kind).toBe('svg');
    expect(calls[1].prompt).toContain('near: SVG rejected: element <script> is not allowed');
  });

  it('rejects empty layers', async () => {
    const { deps, calls } = mk([layers({ far: '' }), layers()]);
    await generateBackground(input, deps);
    expect(calls[1].prompt).toContain('far:');
  });

  it('tags default to []', async () => {
    const { deps } = mk([layers()]);
    const bg = await generateBackground({ name: 'x', description: 'y' } as never, deps);
    expect(bg.tags).toEqual([]);
  });
});

describe('buildBackgroundPrompt', () => {
  it('states geometry, layering and the shared SVG rules', () => {
    const p = buildBackgroundPrompt('ห้องครัว');
    for (const s of ['1300', '1920', '1750', 'far', 'mid', 'near', '150', '1150', '900', 'ห้องครัว', 'ใช้เฉพาะ element:']) {
      expect(p).toContain(s);
    }
    expect(p).not.toContain('1600');
  });
});

describe('uploadBackground', () => {
  it('upload .gif rejected with Thai message', async () => {
    const { deps, repos } = mk();
    await expect(uploadBackground({ name: 'a', tags: [], file: { filename: 'a.gif', data: PNG } }, deps)).rejects.toBeInstanceOf(UploadError);
    expect(repos.backgrounds.list()).toHaveLength(0);
    expect(fs.readdirSync(uploadsDir)).toEqual([]);
  });

  it('UploadError carries the Thai message and name', async () => {
    const { deps } = mk();
    const err = await uploadBackground({ name: 'a', tags: [], file: { filename: 'a.gif', data: PNG } }, deps).catch((e) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect(err).toMatchObject({ name: 'UploadError', message: REJECT });
  });

  it('upload .png stored under uploads with uuid name', async () => {
    const { deps, repos } = mk();
    const { background: bg } = await uploadBackground({ name: 'a', tags: ['x'], file: { filename: 'Pic.PNG', data: realImage('png') } }, deps);
    expect(bg).toMatchObject({ kind: 'image', name: 'a', tags: ['x'] });
    expect(bg.imageFile).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(fs.readFileSync(path.join(uploadsDir, bg.imageFile!)).subarray(1, 4).toString()).toBe('PNG');
    expect(fs.readdirSync(uploadsDir)).toEqual([bg.imageFile]); // no leftover tmp file
    expect(repos.backgrounds.get(bg.id)).toEqual(bg);
  });

  it('accepts .jpeg and always stores a normalised .png', async () => {
    const { deps } = mk();
    const { background: bg } = await uploadBackground({ name: 'a', tags: [], file: { filename: 'x.JPEG', data: realImage('jpg') } }, deps);
    expect(bg.imageFile).toMatch(/\.png$/);
  });

  it('rejects content that does not match the extension', async () => {
    const { deps } = mk();
    await expect(uploadBackground({ name: 'a', tags: [], file: { filename: 'a.png', data: JPG } }, deps)).rejects.toBeInstanceOf(UploadError);
    await expect(uploadBackground({ name: 'a', tags: [], file: { filename: 'a.jpg', data: PNG } }, deps)).rejects.toBeInstanceOf(UploadError);
    await expect(uploadBackground({ name: 'a', tags: [], file: { filename: 'a.png', data: Buffer.from('<svg/>') } }, deps)).rejects.toBeInstanceOf(UploadError);
    expect(fs.readdirSync(uploadsDir)).toEqual([]);
  });

  it('rejects files over 20MB', async () => {
    const { deps } = mk();
    const big = Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]);
    await expect(uploadBackground({ name: 'a', tags: [], file: { filename: 'a.png', data: big } }, deps)).rejects.toThrow(new UploadError('ไฟล์ใหญ่เกิน 20MB'));
  });

  it('never uses the client filename on disk', async () => {
    const { deps } = mk();
    const { background: bg } = await uploadBackground({ name: 'a', tags: [], file: { filename: '../../evil.png', data: realImage('png') } }, deps);
    expect(bg.imageFile).not.toMatch(/[\\/]|evil/);
    expect(fs.readdirSync(uploadsDir)).toEqual([bg.imageFile]);
  });
});

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import { NotFoundError } from '../src/db/repos';
import { LlmUnsupportedError } from '../src/llm/types';
import type { LlmClient, LlmRequest } from '../src/llm/types';
import { resolveFfmpegPath } from '../src/render/renderEpisode';
import { UploadError as SharedUploadError } from '../src/services/uploadError';
import { UploadError as BgUploadError } from '../src/services/backgroundService';
import { analyzeReference, buildReferencePrompt, extractFrames } from '../src/services/referenceService';

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ref-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function setup(llmImpl: (req: LlmRequest) => Promise<string>, extra: Record<string, unknown> = {}) {
  const repos = createRepos(openDb(':memory:'));
  const series = repos.series.create({ name: 's', bible: '', styleGuide: '  เดิม  ', characterIds: [], captionTemplate: '', subtitleStyle: { fontSize: 84, topPx: 260 } });
  const calls: LlmRequest[] = [];
  const llm: LlmClient = { name: 'fake', complete: (r) => (calls.push(r), llmImpl(r)) };
  const uploadsDir = path.join(tmp, 'uploads');
  const framesDir = path.join(tmp, 'frames');
  const extracted: { video: string; out: string }[] = [];
  const deps = {
    repos,
    llm,
    uploadsDir,
    framesDir,
    now: () => new Date(2026, 11, 9, 10, 0, 0),
    extractFramesImpl: async (video: string, out: string) => {
      extracted.push({ video, out });
      fs.mkdirSync(out, { recursive: true });
      return ['a', 'b', 'c'].map((n) => {
        const p = path.join(out, `frame-${n}.png`);
        fs.writeFileSync(p, 'x');
        return p;
      });
    },
    ...extra,
  };
  return { repos, series, calls, deps, extracted, uploadsDir, framesDir };
}
const file = (filename = 'Clip.MP4', size = 10) => ({ filename, data: Buffer.alloc(size, 1) });

describe('buildReferencePrompt', () => {
  it('contains the no-copy rule and frame count', () => {
    const p = buildReferencePrompt(12);
    expect(p).toContain('บอกเฉพาะรูปแบบ ห้ามคัดลอกเนื้อเรื่อง ตัวละคร ชื่อ หรือมุกจากคลิปนี้');
    expect(p).toContain('ห้ามระบุชื่อช่องหรือแบรนด์');
    expect(p).toContain('12');
    expect(p).toContain('250');
  });
});

describe('analyzeReference', () => {
  it('appends to styleGuide and passes all frame paths to the LLM', async () => {
    const s = setup(async () => '  - จังหวะเร็ว  ');
    const out = await analyzeReference(s.series.id, file(), s.deps);
    const expected = 'เดิม\n\n## จากคลิปอ้างอิง 2026-12-09\n- จังหวะเร็ว';
    expect(out).toBe(expected);
    expect(s.repos.series.get(s.series.id)!.styleGuide).toBe(expected);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].imagePaths).toHaveLength(3);
    expect(s.calls[0].imagePaths!.every((p) => path.basename(p).startsWith('frame-'))).toBe(true);
    expect(s.calls[0].prompt).toBe(buildReferencePrompt(3));
  });

  it('uses no separator when the existing guide is empty', async () => {
    const s = setup(async () => 'ผล');
    s.repos.series.update(s.series.id, { styleGuide: '   ' });
    expect(await analyzeReference(s.series.id, file(), s.deps)).toBe('## จากคลิปอ้างอิง 2026-12-09\nผล');
  });

  it('stores the upload as ref-<uuid>.<ext> without the client filename, then cleans everything up', async () => {
    const s = setup(async () => 'ok');
    await analyzeReference(s.series.id, file('../../evil name.MOV'), s.deps);
    const video = s.extracted[0].video;
    expect(path.dirname(video)).toBe(s.uploadsDir);
    expect(path.basename(video)).toMatch(/^ref-[0-9a-f-]{36}\.mov$/);
    expect(path.dirname(s.extracted[0].out)).toBe(s.framesDir);
    expect(fs.existsSync(video)).toBe(false);
    expect(fs.existsSync(s.extracted[0].out)).toBe(false);
  });

  it('cleans up and leaves the guide untouched when the LLM fails (paste mode unsupported)', async () => {
    const s = setup(async () => {
      throw new LlmUnsupportedError('no images');
    });
    await expect(analyzeReference(s.series.id, file(), s.deps)).rejects.toBeInstanceOf(LlmUnsupportedError);
    expect(fs.existsSync(s.extracted[0].video)).toBe(false);
    expect(fs.existsSync(s.extracted[0].out)).toBe(false);
    expect(s.repos.series.get(s.series.id)!.styleGuide).toBe('  เดิม  ');
  });

  it('rejects an empty LLM answer', async () => {
    const s = setup(async () => '  \n ');
    await expect(analyzeReference(s.series.id, file(), s.deps)).rejects.toThrow('AI ไม่ได้ส่งคู่มือสไตล์กลับมา');
    expect(s.repos.series.get(s.series.id)!.styleGuide).toBe('  เดิม  ');
  });

  it('rejects a clip with zero frames and cleans up', async () => {
    const s = setup(async () => 'x', { extractFramesImpl: async () => [] });
    await expect(analyzeReference(s.series.id, file(), s.deps)).rejects.toThrow('คลิปนี้ไม่มีภาพให้วิเคราะห์');
    expect(fs.readdirSync(s.uploadsDir)).toEqual([]);
    expect(s.calls).toHaveLength(0);
  });

  it('validates extension and size before saving anything', async () => {
    const s = setup(async () => 'x');
    const ext = await analyzeReference(s.series.id, file('a.gif'), s.deps).catch((e) => e);
    expect(ext).toBeInstanceOf(SharedUploadError);
    expect(ext).toBeInstanceOf(BgUploadError);
    expect(ext.message).toBe('รองรับเฉพาะไฟล์วิดีโอ MP4, MOV, WEBM, MKV');
    const big = { filename: 'a.mp4', data: Buffer.alloc(300 * 1024 * 1024 + 1) };
    await expect(analyzeReference(s.series.id, big, s.deps)).rejects.toThrow(new SharedUploadError('ไฟล์ใหญ่เกิน 300MB'));
    expect(fs.existsSync(s.uploadsDir)).toBe(false);
    for (const ext of ['.mp4', '.mov', '.webm', '.mkv', '.m4v']) {
      await analyzeReference(s.series.id, file(`x${ext.toUpperCase()}`), s.deps);
    }
  });

  it('throws NotFoundError for an unknown series before saving', async () => {
    const s = setup(async () => 'x');
    await expect(analyzeReference('nope', file(), s.deps)).rejects.toBeInstanceOf(NotFoundError);
    expect(fs.existsSync(s.uploadsDir)).toBe(false);
  });
});

describe('extractFrames', () => {
  it('on a 3-second test clip returns 3 PNGs', async () => {
    const ffmpeg = await resolveFfmpegPath();
    const clip = path.join(tmp, 'clip.mp4');
    const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x240:rate=30', '-pix_fmt', 'yuv420p', clip]);
    expect(r.status).toBe(0);
    const out = path.join(tmp, 'out');
    const frames = await extractFrames(clip, out);
    expect(frames).toHaveLength(3);
    expect(frames.every((f) => path.isAbsolute(f) && f.endsWith('.png') && fs.existsSync(f))).toBe(true);
    expect([...frames].sort()).toEqual(frames);
    expect(await extractFrames(clip, path.join(tmp, 'out2'), { maxFrames: 2 })).toHaveLength(2);
  });

  it('reports a Thai error with ffmpeg stderr on a non-video file', async () => {
    const bad = path.join(tmp, 'bad.mp4');
    fs.writeFileSync(bad, 'not a video');
    await expect(extractFrames(bad, path.join(tmp, 'o'))).rejects.toThrow(/^ดึงภาพจากคลิปไม่สำเร็จ: /);
  });
});

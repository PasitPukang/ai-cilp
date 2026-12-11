import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NotFoundError, type Repos } from '../db/repos';
import type { LlmClient } from '../llm/types';
import { resolveFfmpegPath } from '../render/renderEpisode';
import { UploadError } from './uploadError';

export const UNSUPPORTED_VIDEO_MESSAGE = 'รองรับเฉพาะไฟล์วิดีโอ MP4, MOV, WEBM, MKV';
export const VIDEO_TOO_LARGE_MESSAGE = 'ไฟล์ใหญ่เกิน 300MB';
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const DEFAULT_MAX_FRAMES = 40;

export type ExtractFramesFn = (videoPath: string, outDir: string, opts?: { maxFrames?: number }) => Promise<string[]>;

export interface ReferenceDeps {
  repos: Repos;
  llm: LlmClient;
  uploadsDir: string;
  framesDir: string;
  extractFramesImpl?: ExtractFramesFn;
  now?: () => Date;
}

/** 1 frame per second, 540px wide PNGs, at most maxFrames; returns sorted absolute paths. */
export const extractFrames: ExtractFramesFn = async (videoPath, outDir, opts = {}) => {
  const maxFrames = opts.maxFrames ?? DEFAULT_MAX_FRAMES;
  const ffmpegPath = await resolveFfmpegPath();
  fs.mkdirSync(outDir, { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-i', videoPath,
    '-vf', 'fps=1,scale=540:-2',
    '-frames:v', String(maxFrames),
    path.join(outDir, 'frame-%03d.png'),
  ];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on('error', (err) => reject(new Error(`ดึงภาพจากคลิปไม่สำเร็จ: ${err.message.slice(-300)}`)));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ดึงภาพจากคลิปไม่สำเร็จ: ${stderr.trim().slice(-300)}`)),
    );
  });
  return fs
    .readdirSync(outDir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => path.resolve(outDir, f));
};

export function buildReferencePrompt(frameCount: number): string {
  return [
    `คุณเป็นผู้กำกับคลิปการ์ตูนสั้น ภาพที่แนบมาคือ ${frameCount} เฟรมที่สุ่มจากคลิปแนวตั้งสั้น ๆ ของคนอื่น เฟรมละ 1 ภาพต่อวินาทีตามลำดับเวลา`,
    'ช่วยวิเคราะห์ "สไตล์การทำคลิป" เพื่อให้เราเอาไปใช้เป็นแนวทางกับซีรีส์ของเรา โดยดูหัวข้อต่อไปนี้',
    '',
    '- จังหวะ (pacing): ช็อตหนึ่งยาวกี่วินาที ตัดเร็วหรือช้า',
    '- ประเภทช็อตและการจัดภาพ (shot types / framing)',
    '- การเคลื่อนกล้อง (ซูม แพน เขย่า ฯลฯ)',
    '- ซับไตเติล: ตำแหน่ง ขนาด สไตล์ตัวอักษร',
    '- การจัดวางตัวละครและการแสดง (staging / acting)',
    '- โครงสร้างมุกและจังหวะเรื่อง (hook, build, punchline)',
    '- โทนสีและสไตล์ภาพ',
    '',
    '## รูปแบบคำตอบ',
    '- เขียนเป็นภาษาไทย แยกหัวข้อด้วยหัวข้อสั้น ๆ ใต้แต่ละหัวข้อเป็น bullet กระชับ',
    '- ยาวไม่เกิน 250 คำ',
    '- ตอบเป็นข้อความธรรมดา ไม่ต้องเป็น JSON ไม่ต้องมีคำนำหรือคำลงท้าย',
    '',
    '## กฎสำคัญ',
    '- บอกเฉพาะรูปแบบ ห้ามคัดลอกเนื้อเรื่อง ตัวละคร ชื่อ หรือมุกจากคลิปนี้',
    '- ห้ามระบุชื่อช่องหรือแบรนด์',
  ].join('\n');
}

const pad = (n: number) => String(n).padStart(2, '0');
function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function analyzeReference(
  seriesId: string,
  upload: { filename: string; data: Buffer },
  deps: ReferenceDeps,
): Promise<string> {
  const ext = path.extname(upload.filename).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) throw new UploadError(UNSUPPORTED_VIDEO_MESSAGE);
  if (upload.data.length > MAX_VIDEO_BYTES) throw new UploadError(VIDEO_TOO_LARGE_MESSAGE);
  if (!deps.repos.series.get(seriesId)) throw new NotFoundError();

  const extract = deps.extractFramesImpl ?? extractFrames;
  const videoPath = path.join(deps.uploadsDir, `ref-${randomUUID()}${ext}`);
  const frameDir = path.join(deps.framesDir, randomUUID());
  try {
    fs.mkdirSync(deps.uploadsDir, { recursive: true });
    fs.writeFileSync(videoPath, upload.data);
    const frames = await extract(videoPath, frameDir);
    if (frames.length === 0) throw new Error('คลิปนี้ไม่มีภาพให้วิเคราะห์');

    const answer = (await deps.llm.complete({ prompt: buildReferencePrompt(frames.length), imagePaths: frames })).trim();
    if (!answer) throw new Error('AI ไม่ได้ส่งคู่มือสไตล์กลับมา');

    // Re-read after the (slow) LLM call so a guide edited meanwhile isn't overwritten.
    const existing = (deps.repos.series.get(seriesId)?.styleGuide ?? '').trim();
    const date = localDate((deps.now ?? (() => new Date()))());
    const styleGuide = `${existing}${existing ? '\n\n' : ''}## จากคลิปอ้างอิง ${date}\n${answer}`;
    deps.repos.series.update(seriesId, { styleGuide });
    return styleGuide;
  } finally {
    fs.rmSync(frameDir, { recursive: true, force: true });
    fs.rmSync(videoPath, { force: true });
  }
}

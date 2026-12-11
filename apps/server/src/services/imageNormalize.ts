import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UploadError } from './uploadError';

export const BG_WIDTH = 1300;
export const BG_HEIGHT = 1920;
export const MIN_SHORT_SIDE = 1080;
export const MAX_SIDE = 10000;
export const MAX_PIXELS = 50_000_000;
export const FFMPEG_TIMEOUT_MS = 30_000;
const MAX_STDERR_BYTES = 64 * 1024;
export const TOO_SMALL_MESSAGE = 'ภาพเล็กเกินไป ด้านสั้นต้องอย่างน้อย 1080 px';
export const TOO_LARGE_MESSAGE = 'ภาพใหญ่เกินไป ขนาดด้านละไม่เกิน 10000 px';
export const TIMEOUT_MESSAGE = 'ประมวลผลรูปนานเกินไป ลองใช้รูปที่เล็กลง';
export const NOT_PORTRAIT_WARNING = 'ภาพไม่ใช่แนวตั้ง ระบบตัดขอบซ้ายขวาออก';
export const UNREADABLE_MESSAGE = 'อ่านไฟล์รูปไม่ได้ ไฟล์อาจเสียหาย';

function run(ffmpegPath: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new UploadError(TIMEOUT_MESSAGE));
    }, timeoutMs);
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < MAX_STDERR_BYTES) stderr = (stderr + d.toString()).slice(0, MAX_STDERR_BYTES);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

const sizeOf = (line: string | undefined) => {
  const m = line?.replace(/\b0x[0-9a-f]+/gi, '').match(/\b(\d{2,6})x(\d{2,6})\b/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : undefined;
};

/**
 * Two cheap passes. 1) `ffmpeg -i file` (exits non-zero but prints the stream list) gives the stored size, which bounds
 * the work before anything is decoded. 2) decoding one frame to the null muxer prints the OUTPUT stream size, which has
 * ffmpeg's autorotate (EXIF / display matrix, +-90) already applied; that is the size the converter will really see.
 */
async function probeSize(ffmpegPath: string, file: string, timeoutMs: number): Promise<{ width: number; height: number }> {
  const stored = sizeOf((await run(ffmpegPath, ['-hide_banner', '-i', file], timeoutMs)).stderr.split('\n').find((l) => /Stream #.*Video:/.test(l)));
  if (!stored) throw new UploadError(UNREADABLE_MESSAGE);
  if (stored.width > MAX_SIDE || stored.height > MAX_SIDE || stored.width * stored.height > MAX_PIXELS) throw new UploadError(TOO_LARGE_MESSAGE);
  const { code, stderr } = await run(ffmpegPath, ['-hide_banner', '-threads', '1', '-i', file, '-an', '-sn', '-frames:v', '1', '-f', 'null', '-'], timeoutMs);
  const outputPart = stderr.slice(Math.max(0, stderr.indexOf('Output #0')));
  const actual = code === 0 ? sizeOf(outputPart.split('\n').find((l) => /Stream #.*Video:/.test(l))) : undefined;
  if (!actual) throw new UploadError(UNREADABLE_MESSAGE);
  return actual;
}

/** Rejects short side < 1080, scales to cover and centre-crops to 1300x1920 PNG; warns when the source is not portrait. */
export async function normalizeBackgroundImage(
  input: Buffer,
  ext: 'png' | 'jpg' | 'webp',
  ffmpegPath: string,
  opts: { timeoutMs?: number } = {},
): Promise<{ png: Buffer; warning?: string }> {
  const timeoutMs = opts.timeoutMs ?? FFMPEG_TIMEOUT_MS;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-norm-'));
  try {
    const src = path.join(dir, `in.${ext}`);
    const out = path.join(dir, 'out.png');
    fs.writeFileSync(src, input);
    const { width, height } = await probeSize(ffmpegPath, src, timeoutMs);
    if (Math.min(width, height) < MIN_SHORT_SIDE) throw new UploadError(TOO_SMALL_MESSAGE);
    const { code } = await run(
      ffmpegPath,
      [
        '-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-i', src, '-an', '-sn',
        '-vf', `scale=${BG_WIDTH}:${BG_HEIGHT}:force_original_aspect_ratio=increase,crop=${BG_WIDTH}:${BG_HEIGHT}`,
        '-frames:v', '1', '-f', 'image2', '-update', '1', out,
      ],
      timeoutMs,
    );
    if (code !== 0 || !fs.existsSync(out)) throw new UploadError(UNREADABLE_MESSAGE);
    const png = fs.readFileSync(out);
    return width / height > 0.75 ? { png, warning: NOT_PORTRAIT_WARNING } : { png };
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      /* cleanup must never mask the real error */
    }
  }
}

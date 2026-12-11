import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UploadError } from './uploadError';

export const BG_WIDTH = 1300;
export const BG_HEIGHT = 1920;
export const MIN_SHORT_SIDE = 1080;
export const TOO_SMALL_MESSAGE = 'ภาพเล็กเกินไป ด้านสั้นต้องอย่างน้อย 1080 px';
export const NOT_PORTRAIT_WARNING = 'ภาพไม่ใช่แนวตั้ง ระบบตัดขอบซ้ายขวาออก';
const UNREADABLE_MESSAGE = 'อ่านไฟล์รูปไม่ได้ ไฟล์อาจเสียหาย';

function run(ffmpegPath: string, args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

/** `ffmpeg -i file` exits non-zero without an output but prints the stream list; parse "Video: ... 1080x1920". */
async function probeSize(ffmpegPath: string, file: string): Promise<{ width: number; height: number }> {
  const { stderr } = await run(ffmpegPath, ['-hide_banner', '-i', file]);
  const line = stderr.split('\n').find((l) => /Stream #.*Video:/.test(l));
  const m = line?.replace(/\b0x[0-9a-f]+/gi, '').match(/\b(\d{2,5})x(\d{2,5})\b/);
  if (!m) throw new UploadError(UNREADABLE_MESSAGE);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** Rejects short side < 1080, scales to cover and centre-crops to 1300x1920 PNG; warns when the source is not portrait. */
export async function normalizeBackgroundImage(
  input: Buffer,
  ext: 'png' | 'jpg' | 'webp',
  ffmpegPath: string,
): Promise<{ png: Buffer; warning?: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-norm-'));
  try {
    const src = path.join(dir, `in.${ext}`);
    const out = path.join(dir, 'out.png');
    fs.writeFileSync(src, input);
    const { width, height } = await probeSize(ffmpegPath, src);
    if (Math.min(width, height) < MIN_SHORT_SIDE) throw new UploadError(TOO_SMALL_MESSAGE);
    const { code } = await run(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', src,
      '-vf', `scale=${BG_WIDTH}:${BG_HEIGHT}:force_original_aspect_ratio=increase,crop=${BG_WIDTH}:${BG_HEIGHT}`,
      '-frames:v', '1', out,
    ]);
    if (code !== 0 || !fs.existsSync(out)) throw new UploadError(UNREADABLE_MESSAGE);
    const png = fs.readFileSync(out);
    return width / height > 0.75 ? { png, warning: NOT_PORTRAIT_WARNING } : { png };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Background } from '@clip/core';
import { NotFoundError, type Repos } from '../db/repos';
import { generateValidated } from '../llm/generateValidated';
import type { LlmClient } from '../llm/types';
import { svgRuleLines } from '../svg/promptRules';
import { resolveFfmpegPath } from '../media/ffmpegPath';
import { normalizeBackgroundImage } from './imageNormalize';
import { UploadError } from './uploadError';
import { SvgRejectedError, sanitizeSvgFragment } from '../svg/sanitize';

export interface BackgroundDeps {
  repos: Repos;
  llm: LlmClient;
  uploadsDir: string;
}

export { UploadError };

export const UNSUPPORTED_IMAGE_MESSAGE = 'รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP';
export const IMAGE_TOO_LARGE_MESSAGE = 'ไฟล์ใหญ่เกิน 20MB';
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const LAYER_NAMES = ['far', 'mid', 'near'] as const;

/** { far, mid, near } with non-empty strings; each layer is sanitized so a bad one becomes a retryable issue. */
const LayersSchema = z
  .object({ far: z.string().min(1), mid: z.string().min(1), near: z.string().min(1) })
  .superRefine((layers, ctx) => {
    for (const name of LAYER_NAMES) {
      try {
        sanitizeSvgFragment(layers[name]);
      } catch (e) {
        if (!(e instanceof SvgRejectedError)) throw e;
        ctx.addIssue({ code: 'custom', path: [name], message: `SVG rejected: ${e.detail}` });
      }
    }
  });

export function buildBackgroundPrompt(description: string): string {
  return [
    'คุณเป็นนักวาดการ์ตูนที่วาดฉากหลังเป็น SVG แบบแยก 3 ชั้น (parallax) สำหรับคลิปแนวตั้ง',
    '',
    `## ฉากที่ต้องการ\n${description}`,
    '',
    '## พื้นที่วาด',
    '- ฉากแนวตั้ง viewBox 0 0 1300 1920 (พิกัด x 0-1300, y 0-1920)',
    '- ภาพที่มองเห็นจริงคือตรงกลางกว้าง 1080 เท่านั้น ส่วนเกินด้านซ้ายและขวาข้างละ 110 px เผื่อไว้ให้กล้องแพนได้ ให้วาดต่อเนื่องจนสุดขอบ 1300',
    '- เส้นพื้น (floor line) อยู่ที่ y≈1750 ตรงนี้คือจุดที่ตัวละครยืน',
    '',
    '## ชั้นของภาพ',
    '- far = ท้องฟ้า / ผนังด้านหลัง เต็มพื้นที่ 1300×1920',
    '- mid = ฉากหลักและเฟอร์นิเจอร์ที่ตัวละครอยู่ด้วย',
    '- near = ของประกอบด้านหน้าไม่กี่ชิ้น วางชิดขอบภาพเป็นหลัก ชั้นนี้ต้องโปร่งใสเกือบทั้งหมด ต้องเว้นพื้นที่กลางภาพ x 150–1150, y 900–1750 ให้ว่างเปล่า เพื่อให้เห็นตัวละคร',
    '',
    '## สไตล์',
    '- การ์ตูนสีเรียบ (flat color) เส้นขอบหนาสีเข้ม เหมือนตัวละคร: stroke="#222" stroke-width 6-8',
    '- ออกแบบต้นฉบับของเราเอง ห้ามเลียนแบบฉากหรือแบรนด์ที่มีอยู่แล้ว',
    '- ห้ามมีตัวอักษร ห้ามมีคนหรือตัวละคร ห้ามมีรูปภาพ',
    '',
    ...svgRuleLines(),
    '',
    '## รูปแบบคำตอบ',
    'ตอบเป็น JSON อย่างเดียว ไม่มีคำอธิบายหรือ markdown:',
    JSON.stringify({ far: '<g>...</g>', mid: '<g>...</g>', near: '<g>...</g>' }, null, 2),
  ].join('\n');
}

export async function generateBackground(
  input: { name: string; description: string; tags?: string[] },
  deps: BackgroundDeps,
  pastedResponse?: string,
): Promise<Background> {
  const layers = await generateValidated(
    deps.llm,
    { prompt: buildBackgroundPrompt(input.description), pastedResponse },
    LayersSchema,
  );
  return deps.repos.backgrounds.create({ name: input.name, tags: input.tags ?? [], kind: 'svg', layers, status: 'ready', description: '', prompt: '' });
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const startsWith = (data: Buffer, magic: number[]) => magic.every((b, i) => data[i] === b);
const isWebp = (data: Buffer) => startsWith(data, [0x52, 0x49, 0x46, 0x46]) && data.subarray(8, 12).toString('latin1') === 'WEBP';

/** Validates (extension, size, magic bytes), normalises to 1300x1920 PNG and writes it atomically into uploadsDir. */
export async function storeBackgroundImage(
  file: { filename: string; data: Buffer },
  uploadsDir: string,
): Promise<{ imageFile: string; warning?: string }> {
  const ext = path.extname(file.filename).toLowerCase();
  const kind = ext === '.png' ? 'png' : ext === '.jpg' || ext === '.jpeg' ? 'jpg' : ext === '.webp' ? 'webp' : undefined;
  if (!kind) throw new UploadError(UNSUPPORTED_IMAGE_MESSAGE);
  if (file.data.length > MAX_UPLOAD_BYTES) throw new UploadError(IMAGE_TOO_LARGE_MESSAGE);
  const magicOk = kind === 'png' ? startsWith(file.data, PNG_MAGIC) : kind === 'jpg' ? startsWith(file.data, JPEG_MAGIC) : isWebp(file.data);
  if (!magicOk) throw new UploadError(UNSUPPORTED_IMAGE_MESSAGE);

  const { png, warning } = await normalizeBackgroundImage(file.data, kind, await resolveFfmpegPath());
  const imageFile = `${randomUUID()}.png`;
  fs.mkdirSync(uploadsDir, { recursive: true });
  const target = path.join(uploadsDir, imageFile);
  const tmp = `${target}.tmp`;
  try {
    fs.writeFileSync(tmp, png);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return { imageFile, warning };
}

export async function uploadBackground(
  input: { name: string; tags?: string[]; file: { filename: string; data: Buffer } },
  deps: Pick<BackgroundDeps, 'repos' | 'uploadsDir'>,
): Promise<{ background: Background; warning?: string }> {
  const { imageFile, warning } = await storeBackgroundImage(input.file, deps.uploadsDir);
  const background = deps.repos.backgrounds.create({ name: input.name, tags: input.tags ?? [], kind: 'image', imageFile, status: 'ready', description: '', prompt: '' });
  return warning ? { background, warning } : { background };
}

/**
 * Fills a library background with an uploaded image and marks it ready. Replacing an already-ready image is allowed;
 * the previous imageFile is deleted afterwards when it lives inside uploadsDir.
 */
export async function fillBackgroundImage(
  id: string,
  file: { filename: string; data: Buffer },
  deps: Pick<BackgroundDeps, 'repos' | 'uploadsDir'>,
): Promise<{ background: Background; warning?: string }> {
  const existing = deps.repos.backgrounds.get(id);
  if (!existing) throw new NotFoundError('ไม่พบฉากหลังนี้');
  if (existing.kind === 'svg') throw new UploadError('ฉากหลังนี้เป็นแบบวาด SVG อัปโหลดรูปแทนไม่ได้');
  const { imageFile, warning } = await storeBackgroundImage(file, deps.uploadsDir);
  if (!deps.repos.backgrounds.get(id)) {
    fs.rmSync(path.join(deps.uploadsDir, imageFile), { force: true });
    throw new NotFoundError('ไม่พบฉากหลังนี้');
  }
  const background = deps.repos.backgrounds.update(id, { kind: 'image', imageFile, status: 'ready' });
  const old = existing.imageFile;
  if (old) {
    const root = path.resolve(deps.uploadsDir);
    const oldPath = path.resolve(root, old);
    if (oldPath.startsWith(root + path.sep) && old !== imageFile) fs.rmSync(oldPath, { force: true });
  }
  return warning ? { background, warning } : { background };
}

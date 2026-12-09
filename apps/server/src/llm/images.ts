import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export function imageMime(file: string): ImageMime {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

export async function loadImages(paths: string[] = []) {
  return Promise.all(
    paths.map(async (p) => ({
      mime: imageMime(p),
      data: (await readFile(p)).toString('base64'),
    })),
  );
}

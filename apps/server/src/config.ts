import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// apps/server/src/config.ts -> repo root is three levels up
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const DATA_DIR = process.env.CLIP_DATA_DIR ?? path.join(REPO_ROOT, 'data');

export const paths = {
  db: path.join(DATA_DIR, 'app.db'),
  audio: path.join(DATA_DIR, 'audio'),
  uploads: path.join(DATA_DIR, 'uploads'),
  renders: path.join(DATA_DIR, 'renders'),
  frames: path.join(DATA_DIR, 'frames'),
};

for (const dir of [DATA_DIR, paths.audio, paths.uploads, paths.renders, paths.frames]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const PORT = 5170;

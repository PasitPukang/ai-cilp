import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { DATA_DIR, PORT, paths } from './config';
import { backupBeforeV2 } from './db/backup';
import { openDb } from './db/db';
import { createRepos } from './db/repos';
import { createRenderQueue } from './render/queue';
import { seed } from './seed';

const HOST = '127.0.0.1';
const WEB_DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');

const db = openDb(paths.db);
const repos = createRepos(db, { beforeFirstV2Write: (r) => backupBeforeV2(DATA_DIR, r) });
seed(repos);

const queue = createRenderQueue({
  repos,
  audioDir: paths.audio,
  rendersDir: paths.renders,
  assetBaseUrl: `http://${HOST}:${PORT}`,
});

const app = buildApp({
  repos,
  queue,
  dataDir: DATA_DIR,
  audioDir: paths.audio,
  uploadsDir: paths.uploads,
  rendersDir: paths.renders,
  framesDir: paths.frames,
  webDistDir: WEB_DIST_DIR,
  port: PORT,
  logger: true,
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  queue.stop();
  await app.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  // Local-only app: never listen on other interfaces.
  await app.listen({ host: HOST, port: PORT });
  queue.start();
} catch (err) {
  app.log.error(err);
  db.close();
  process.exit(1);
}

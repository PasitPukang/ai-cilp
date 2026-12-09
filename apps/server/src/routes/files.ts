import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { NotFoundError } from '../db/repos';
import type { AppContext } from './context';

/**
 * GET /files/<audio|uploads|renders>/<path>. Only those three folders are reachable: app.db,
 * frames/ and anything outside the data folder answer 404, as do `..`/`.` segments in any encoding.
 */
export function fileRoutes(app: FastifyInstance, ctx: AppContext) {
  const roots: Record<string, string> = {
    audio: ctx.audioDir,
    uploads: ctx.uploadsDir,
    renders: ctx.rendersDir,
  };

  app.get<{ Params: { '*': string } }>('/files/*', async (req, reply) => {
    const notFound = () => new NotFoundError('ไม่พบไฟล์');
    // Fastify has already URL-decoded the wildcard (so %2e%2e / %2f arrive as `..` / `/`).
    const [folder, ...segments] = (req.params['*'] ?? '').split(/[\\/]/);
    const root = Object.hasOwn(roots, folder) ? roots[folder] : undefined;
    if (!root || segments.length === 0) throw notFound();
    if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\0') || s.includes(':'))) {
      throw notFound();
    }
    const rootAbs = path.resolve(root);
    const full = path.resolve(rootAbs, ...segments);
    if (!full.startsWith(rootAbs + path.sep)) throw notFound();
    if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw notFound();
    // A symlink inside the folder must not lead outside it.
    const realRoot = fs.realpathSync(rootAbs);
    if (!fs.realpathSync(full).startsWith(realRoot + path.sep)) throw notFound();
    // Pass the plain file path: @fastify/static encodeURI()s it before @fastify/send decodes it.
    return reply.sendFile(segments.join('/'), rootAbs);
  });
}

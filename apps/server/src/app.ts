import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { LockedError, NotFoundError, type Repos } from './db/repos';
import { createLlm } from './llm/factory';
import { GenerationError } from './llm/generateValidated';
import {
  LlmQuotaError,
  LlmUnavailableError,
  LlmUnsupportedError,
  PasteRequiredError,
  type LlmClient,
} from './llm/types';
import { createRenderQueue } from './render/queue';
import { backgroundRoutes } from './routes/backgrounds';
import { characterRoutes } from './routes/characters';
import { defaultServices, type AppContext, type Services } from './routes/context';
import { EpisodeRenderingError, MissingBackgroundImagesError, episodeRoutes } from './routes/episodes';
import { fileRoutes } from './routes/files';
import { renderRoutes } from './routes/render';
import { seriesRoutes } from './routes/series';
import { settingsRoutes } from './routes/settings';
import { voiceRoutes } from './routes/voices';
import { UploadError } from './services/uploadError';
import { SvgRejectedError } from './svg/sanitize';
import { VoiceError } from './voice/azure';

export interface AppDeps {
  repos: Repos;
  dataDir: string;
  audioDir: string;
  uploadsDir: string;
  rendersDir: string;
  framesDir: string;
  /** Overrides the per-request LLM built from the current settings (tests). */
  makeLlm?: () => LlmClient;
  /** Service overrides for tests. */
  services?: Partial<Services>;
  /** Defaults to an unstarted queue; main.ts passes a started one. */
  queue?: AppContext['queue'];
  /** Built web UI (apps/web/dist); served at / with SPA fallback when the folder exists. */
  webDistDir?: string;
  fetchImpl?: typeof fetch;
  /** Base URL the renderer uses for /files when no queue is given. */
  assetBaseUrl?: string;
  logger?: boolean;
  /** Port the app is reached on; only Host 127.0.0.1:<port> / localhost:<port> is accepted. Default 5170. */
  port?: number;
  /** Per-file multipart limit (tests use a tiny one). Default 300 MB. */
  maxUploadBytes?: number;
}

export const MAX_UPLOAD_FILE_BYTES = 300 * 1024 * 1024;
export const INTERNAL_ERROR_MESSAGE = 'เกิดข้อผิดพลาดในระบบ';
export const FORBIDDEN_MESSAGE = 'ไม่อนุญาตคำขอนี้';
export const DEFAULT_PORT = 5170;
/** Vite dev server for apps/web. */
const DEV_WEB_PORT = 5173;
const SAFE_METHODS = new Set(['GET', 'HEAD']);
const THAI = /[฀-๿]/;

/** Thai wording for the common validation failures; the technical path stays in `detail`. */
function thaiIssue(i: ZodError['issues'][number]): string {
  const where = i.path[0] === 'shots' && typeof i.path[1] === 'number' ? `ช็อต ${i.path[1] + 1}: ` : '';
  const unknown = /^unknown (backgroundId|characterId|speakerId) "(.*)"$/.exec(i.message);
  if (unknown) {
    const [, kind, id] = unknown;
    const what = kind === 'backgroundId' ? 'พื้นหลัง' : kind === 'speakerId' ? 'ผู้พูด' : 'ตัวละคร';
    return where + (id === '' ? `ยังไม่ได้เลือก${what}` : `ไม่พบ${what}ที่เลือก (อาจถูกลบไปแล้ว)`);
  }
  if (/is not in this shot's characters$/.test(i.message)) return where + 'ตัวละครที่พูดหรือเปลี่ยนท่าต้องอยู่ในช็อตนี้';
  if (i.code === 'too_small' && i.type === 'string' && Number(i.minimum) <= 1) return where + `ช่อง ${i.path.at(-1) ?? 'ข้อมูล'} ห้ามเว้นว่าง`;
  if (i.code === 'invalid_type' && i.received === 'undefined') return where + `ต้องระบุ ${i.path.at(-1) ?? 'ข้อมูล'}`;
  return where + `ค่าของ ${i.path.at(-1) ?? 'ข้อมูล'} ไม่ถูกต้อง`;
}

function zodMessage(err: ZodError): string {
  return 'ข้อมูลไม่ถูกต้อง: ' + err.issues.slice(0, 3).map(thaiIssue).join(', ');
}

function zodDetail(err: ZodError): string {
  return err.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join(', ');
}

/** Maps every thrown error to `{ message }` (Thai) with a fitting status. */
function sendError(err: unknown, reply: FastifyReply) {
  if (err instanceof PasteRequiredError) {
    return reply.code(409).send({ kind: 'paste', prompt: err.prompt, message: err.message });
  }
  if (err instanceof ZodError) return reply.code(400).send({ message: zodMessage(err), detail: zodDetail(err) });

  const message = err instanceof Error ? err.message : String(err);
  if (
    err instanceof UploadError ||
    err instanceof SvgRejectedError ||
    err instanceof GenerationError ||
    err instanceof LlmUnsupportedError
  ) {
    return reply.code(400).send({ message });
  }
  if (err instanceof LockedError || err instanceof EpisodeRenderingError || err instanceof MissingBackgroundImagesError) return reply.code(409).send({ message });
  if (err instanceof NotFoundError) return reply.code(404).send({ message });
  if (err instanceof LlmUnavailableError || err instanceof LlmQuotaError || err instanceof VoiceError) {
    return reply.code(503).send({ message });
  }

  // Fastify / plugin client errors (bad JSON, file too large, not multipart...).
  const statusCode = (err as Partial<FastifyError>).statusCode;
  if (statusCode && statusCode >= 400 && statusCode < 500) {
    return reply
      .code(statusCode)
      .send({ message: statusCode === 413 ? 'ไฟล์หรือข้อมูลใหญ่เกินกำหนด' : 'คำขอไม่ถูกต้อง' });
  }

  if (THAI.test(message)) return reply.code(400).send({ message });

  reply.log.error({ err }, 'unhandled error');
  return reply.code(500).send({ message: INTERNAL_ERROR_MESSAGE });
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 10 * 1024 * 1024 });
  const { repos } = deps;

  const ctx: AppContext = {
    repos,
    llm: deps.makeLlm ?? (() => createLlm(repos.settings.get(), { fetchImpl: deps.fetchImpl })),
    services: { ...defaultServices, ...deps.services },
    queue:
      deps.queue ??
      createRenderQueue({
        repos,
        audioDir: deps.audioDir,
        rendersDir: deps.rendersDir,
        assetBaseUrl: deps.assetBaseUrl ?? 'http://127.0.0.1:5170',
        fetchImpl: deps.fetchImpl,
      }),
    audioDir: deps.audioDir,
    uploadsDir: deps.uploadsDir,
    rendersDir: deps.rendersDir,
    framesDir: deps.framesDir,
    fetchImpl: deps.fetchImpl,
  };

  app.setErrorHandler((err, _req, reply) => sendError(err, reply));

  // Local-only app: a foreign Host means DNS rebinding; a foreign Origin on a write means some
  // website is posting to us (multipart/form posts need no CORS preflight). Both get 403.
  const port = deps.port ?? DEFAULT_PORT;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set(
    [port, DEV_WEB_PORT].flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]),
  );
  app.addHook('onRequest', (req, reply, done) => {
    const host = (req.headers.host ?? '').toLowerCase();
    const origin = req.headers.origin?.toLowerCase();
    const badOrigin = !SAFE_METHODS.has(req.method) && origin !== undefined && !allowedOrigins.has(origin);
    if (!allowedHosts.has(host) || badOrigin) {
      reply.code(403).send({ message: FORBIDDEN_MESSAGE });
      return;
    }
    done();
  });

  const webDistDir = deps.webDistDir && fs.existsSync(path.join(deps.webDistDir, 'index.html'))
    ? path.resolve(deps.webDistDir)
    : undefined;

  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0];
    const isAppRoute = !url.startsWith('/api') && !url.startsWith('/files');
    if (webDistDir && req.method === 'GET' && isAppRoute) {
      reply.type('text/html').sendFile('index.html', webDistDir);
      return;
    }
    reply.code(404).send({ message: url.startsWith('/files') ? 'ไม่พบไฟล์' : 'ไม่พบข้อมูล' });
  });

  app.register(fastifyMultipart, { limits: { fileSize: deps.maxUploadBytes ?? MAX_UPLOAD_FILE_BYTES } });
  // Only the reply.sendFile decorator; /files/* picks its folder itself (see routes/files.ts).
  app.register(fastifyStatic, { root: path.resolve(deps.dataDir), serve: false });
  if (webDistDir) {
    app.register(fastifyStatic, { root: webDistDir, prefix: '/', decorateReply: false });
  }

  app.register(
    async (api) => {
      settingsRoutes(api, ctx);
      voiceRoutes(api, ctx);
      seriesRoutes(api, ctx);
      characterRoutes(api, ctx);
      backgroundRoutes(api, ctx);
      episodeRoutes(api, ctx);
      renderRoutes(api, ctx);
    },
    { prefix: '/api' },
  );
  app.register(async (files) => fileRoutes(files, ctx));

  return app;
}

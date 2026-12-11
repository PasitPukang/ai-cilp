import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CharacterSchema, type Line } from '@clip/core';
import { NotFoundError } from '../db/repos';
import { MAX_UPLOAD_BYTES, IMAGE_TOO_LARGE_MESSAGE, UNSUPPORTED_IMAGE_MESSAGE } from '../services/backgroundService';
import { UploadError } from '../services/uploadError';
import type { AppContext } from './context';
import { readMultipart } from './multipart';

const ReviseSchema = z.object({ instruction: z.string().min(1), pastedResponse: z.string().optional() });
const CharacterUpdateSchema = CharacterSchema.pick({ name: true, personality: true, voice: true }).partial().strict();
const VoiceTestSchema = z.object({ text: z.string().optional(), voice: CharacterSchema.shape.voice.optional(), emotion: z.string().optional() });

export const VOICE_TEST_MAX_CHARS = 200;

type IdParams = { Params: { id: string } };

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

export function characterRoutes(app: FastifyInstance, ctx: AppContext) {
  const { repos } = ctx;
  const deps = () => ({ repos, llm: ctx.llm() });
  const getCharacter = (id: string) => {
    const c = repos.characters.get(id);
    if (!c) throw new NotFoundError('ไม่พบตัวละคร');
    return c;
  };

  app.get('/characters', async () => repos.characters.list());

  app.post('/characters/generate', async (req) => {
    const { fields, files } = await readMultipart(req);
    const input = z
      .object({
        name: z.string().min(1),
        personality: z.string().default(''),
        description: z.string().min(1),
        pastedResponse: z.string().optional(),
      })
      .parse(fields);

    // The optional reference image only lives on disk while the LLM looks at it.
    let imagePath: string | undefined;
    if (files.image) {
      const ext = path.extname(files.image.filename).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) throw new UploadError(UNSUPPORTED_IMAGE_MESSAGE);
      if (files.image.data.length > MAX_UPLOAD_BYTES) throw new UploadError(IMAGE_TOO_LARGE_MESSAGE);
      fs.mkdirSync(ctx.uploadsDir, { recursive: true });
      imagePath = path.join(ctx.uploadsDir, `char-ref-${randomUUID()}${ext}`);
      fs.writeFileSync(imagePath, files.image.data);
    }
    try {
      return await ctx.services.generateCharacter(
        {
          name: input.name,
          personality: input.personality,
          description: input.description,
          imagePaths: imagePath ? [imagePath] : undefined,
        },
        deps(),
        input.pastedResponse,
      );
    } finally {
      if (imagePath) fs.rmSync(imagePath, { force: true });
    }
  });

  app.post<IdParams>('/characters/:id/revise', async (req) => {
    const { instruction, pastedResponse } = ReviseSchema.parse(req.body ?? {});
    return ctx.services.reviseCharacter(req.params.id, instruction, deps(), pastedResponse);
  });

  app.post<IdParams>('/characters/:id/lock', async (req) => {
    getCharacter(req.params.id);
    return ctx.services.lockCharacter(req.params.id, deps());
  });

  app.put<IdParams>('/characters/:id', async (req) => {
    const patch = CharacterUpdateSchema.parse(req.body ?? {});
    getCharacter(req.params.id);
    return repos.characters.update(req.params.id, patch);
  });

  app.post<IdParams>('/characters/:id/voice-test', async (req) => {
    const body = VoiceTestSchema.parse(req.body ?? {});
    const character = getCharacter(req.params.id);
    const text = body.text?.trim() ?? '';
    if (!text) throw new Error('กรุณาพิมพ์ข้อความที่จะทดลองเสียง');
    if (text.length > VOICE_TEST_MAX_CHARS) throw new Error(`ข้อความทดลองเสียงยาวได้ไม่เกิน ${VOICE_TEST_MAX_CHARS} ตัวอักษร`);
    const line: Line = { id: 'voice-test', speakerId: character.id, kind: 'dialogue', emotion: body.emotion?.trim() ?? '', text, states: [], effects: [] };
    const result = await ctx.services.ensureLineAudio(line, body.voice ?? character.voice, {
      repos,
      audioDir: ctx.audioDir,
      fetchImpl: ctx.fetchImpl,
    });
    return { file: result.audio!.file, fallback: result.audio!.fallback };
  });
}

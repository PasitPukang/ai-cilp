import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from './context';
import { readMultipart } from './multipart';
import { NotFoundError } from '../db/repos';
import { UploadError } from '../services/uploadError';
import { buildImagePrompt } from '../services/imagePrompt';
import { cleanText } from '../services/scriptService';

const GenerateSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string()).optional(),
  pastedResponse: z.string().optional(),
});

const RequestSchema = z.object({
  name: cleanText(60),
  description: cleanText(400),
  tags: z.array(z.string()).optional(),
  seriesId: z.string().optional(),
});

const splitTags = (raw: string | undefined) =>
  (raw ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

export function backgroundRoutes(app: FastifyInstance, ctx: AppContext) {
  const { repos } = ctx;

  app.get('/backgrounds', async () => repos.backgrounds.list());

  app.post('/backgrounds/generate', async (req) => {
    const { pastedResponse, ...input } = GenerateSchema.parse(req.body ?? {});
    return ctx.services.generateBackground(input, { repos, llm: ctx.llm(), uploadsDir: ctx.uploadsDir }, pastedResponse);
  });

  app.post('/backgrounds/upload', async (req) => {
    const { fields, files } = await readMultipart(req);
    const name = fields.name?.trim();
    if (!name) throw new Error('กรุณาตั้งชื่อฉากหลัง');
    if (!files.file) throw new UploadError('กรุณาเลือกไฟล์รูปฉากหลัง');
    return ctx.services.uploadBackground(
      { name, tags: splitTags(fields.tags), file: files.file },
      { repos, uploadsDir: ctx.uploadsDir },
    );
  });

  app.post('/backgrounds/request', async (req) => {
    const { name, description, tags, seriesId } = RequestSchema.parse(req.body ?? {});
    let styleGuide = '';
    if (seriesId) {
      const series = repos.series.get(seriesId);
      if (!series) throw new NotFoundError('ไม่พบซีรีส์');
      styleGuide = series.styleGuide;
    }
    return repos.backgrounds.create({
      kind: 'image',
      status: 'waiting',
      name,
      description,
      tags: tags ?? [],
      prompt: buildImagePrompt(description, styleGuide),
    });
  });

  app.post<{ Params: { id: string } }>('/backgrounds/:id/image', async (req) => {
    const { files } = await readMultipart(req);
    if (!files.file) throw new UploadError('กรุณาเลือกไฟล์รูปฉากหลัง');
    return ctx.services.fillBackgroundImage(req.params.id, files.file, { repos, uploadsDir: ctx.uploadsDir });
  });
}

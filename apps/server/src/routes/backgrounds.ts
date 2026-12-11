import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from './context';
import { readMultipart } from './multipart';

const GenerateSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string()).optional(),
  pastedResponse: z.string().optional(),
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
    if (!files.file) throw new Error('กรุณาเลือกไฟล์รูปฉากหลัง');
    return ctx.services.uploadBackground(
      { name, tags: splitTags(fields.tags), file: files.file },
      { repos, uploadsDir: ctx.uploadsDir },
    );
  });
}

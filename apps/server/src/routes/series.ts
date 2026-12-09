import type { FastifyInstance } from 'fastify';
import { SeriesSchema } from '@clip/core';
import { NotFoundError } from '../db/repos';
import type { AppContext } from './context';
import { readMultipart } from './multipart';

const SeriesCreateSchema = SeriesSchema.omit({ id: true }).extend({
  styleGuide: SeriesSchema.shape.styleGuide.default(''),
  captionTemplate: SeriesSchema.shape.captionTemplate.default(''),
});
const SeriesUpdateSchema = SeriesSchema.omit({ id: true }).partial();

type IdParams = { Params: { id: string } };

export function seriesRoutes(app: FastifyInstance, ctx: AppContext) {
  const { repos } = ctx;

  const checkCharacters = (ids: string[] | undefined) => {
    const missing = (ids ?? []).filter((id) => !repos.characters.get(id));
    if (missing.length) throw new Error(`ไม่พบตัวละคร: ${missing.join(', ')}`);
  };

  app.get('/series', async () => repos.series.list());

  app.post('/series', async (req) => {
    const input = SeriesCreateSchema.parse(req.body ?? {});
    checkCharacters(input.characterIds);
    return repos.series.create(input);
  });

  app.put<IdParams>('/series/:id', async (req) => {
    const patch = SeriesUpdateSchema.parse(req.body ?? {});
    checkCharacters(patch.characterIds);
    if (!repos.series.get(req.params.id)) throw new NotFoundError('ไม่พบซีรีส์');
    return repos.series.update(req.params.id, patch);
  });

  app.post<IdParams>('/series/:id/reference', async (req) => {
    const { files } = await readMultipart(req);
    if (!files.file) throw new Error('กรุณาเลือกไฟล์คลิปอ้างอิง');
    const styleGuide = await ctx.services.analyzeReference(req.params.id, files.file, {
      repos,
      llm: ctx.llm(),
      uploadsDir: ctx.uploadsDir,
      framesDir: ctx.framesDir,
    });
    return { styleGuide };
  });
}

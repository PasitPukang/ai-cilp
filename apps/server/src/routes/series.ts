import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUBTITLE_FONT_SIZE, SeriesSchema } from '@clip/core';
import { NotFoundError } from '../db/repos';
import type { AppContext } from './context';
import { readMultipart } from './multipart';

// Stored series may predate the cap (render clamps them); new writes must respect it.
const WriteSubtitleStyle = z.object({
  fontSize: z.number().min(SUBTITLE_FONT_SIZE.min).max(SUBTITLE_FONT_SIZE.max),
  topPx: z.number(),
  position: z.enum(['top', 'bottom']),
});
const SeriesCreateSchema = SeriesSchema.omit({ id: true }).extend({
  subtitleStyle: WriteSubtitleStyle.extend({ position: WriteSubtitleStyle.shape.position.default('top') }).default({ fontSize: 84, topPx: 260, position: 'top' }),
  styleGuide: SeriesSchema.shape.styleGuide.default(''),
  captionTemplate: SeriesSchema.shape.captionTemplate.default(''),
});
const SeriesUpdateSchema = SeriesSchema.omit({ id: true }).extend({ subtitleStyle: WriteSubtitleStyle.partial() }).partial();

type IdParams = { Params: { id: string } };

export function seriesRoutes(app: FastifyInstance, ctx: AppContext) {
  const { repos } = ctx;

  const checkCharacters = (ids: string[] | undefined) => {
    const missing = (ids ?? []).filter((id) => !repos.characters.get(id));
    if (missing.length) throw new Error(`ไม่พบตัวละคร: ${missing.join(', ')}`);
  };

  const checkNarrator = (narratorId: string | undefined, characterIds: string[]) => {
    if (narratorId && !characterIds.includes(narratorId)) throw new Error('ผู้บรรยายต้องเป็นตัวละครในซีรีส์นี้');
  };

  app.get('/series', async () => repos.series.list());

  app.post('/series', async (req) => {
    const input = SeriesCreateSchema.parse(req.body ?? {});
    checkCharacters(input.characterIds);
    checkNarrator(input.narrator?.characterId, input.characterIds);
    return repos.series.create(input);
  });

  app.put<IdParams>('/series/:id', async (req) => {
    const patch = SeriesUpdateSchema.parse(req.body ?? {});
    checkCharacters(patch.characterIds);
    const stored = repos.series.get(req.params.id);
    if (!stored) throw new NotFoundError('ไม่พบซีรีส์');
    // Only when the patch touches the cast or the narrator: older rows with a dangling narrator stay saveable.
    if (patch.narrator || patch.characterIds) {
      checkNarrator((patch.narrator ?? stored.narrator)?.characterId, patch.characterIds ?? stored.characterIds);
    }
    // A partial subtitle style never resets the fields it leaves out (e.g. position).
    const { subtitleStyle: partialStyle, ...rest } = patch;
    return repos.series.update(req.params.id, partialStyle ? { ...rest, subtitleStyle: { ...stored.subtitleStyle, ...partialStyle } } : rest);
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

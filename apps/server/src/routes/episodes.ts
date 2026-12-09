import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { makeScriptSchema, type Episode, type EpisodeStatus, type Line, type Script } from '@clip/core';
import { NotFoundError } from '../db/repos';
import type { AppContext } from './context';

const ListQuerySchema = z.object({ seriesId: z.string().optional(), createdOn: z.string().optional() });
const UpdateSchema = z.object({ idea: z.string().optional(), script: z.unknown().optional() });
const DraftSchema = z.object({ seriesId: z.string().min(1), idea: z.string().optional(), pastedResponse: z.string().optional() });
const DraftTodaySchema = z.object({ seriesId: z.string().min(1) });
const RewriteSchema = z.object({ idea: z.string().optional(), pastedResponse: z.string().optional() });

export const AI_LABEL_REQUIRED_MESSAGE = 'กรุณายืนยันว่าติดป้าย AI-generated แล้ว';
export const NOT_RENDERED_MESSAGE = 'คลิปยังเรนเดอร์ไม่เสร็จ';
export const RENDERING_MESSAGE = 'กำลังเรนเดอร์ตอนนี้อยู่ รอให้เสร็จก่อนแก้บท';

/** The episode is being rendered, so its script must not change; the API maps it to 409. */
export class EpisodeRenderingError extends Error {
  constructor() {
    super(RENDERING_MESSAGE);
    this.name = 'EpisodeRenderingError';
  }
}

type IdParams = { Params: { id: string } };

/**
 * Puts freshly synthesized audio into the latest script, but only into lines whose id, speaker,
 * text and reading are unchanged (synthesis is slow; the user may have edited meanwhile).
 */
function mergeAudio(latest: Script, synthesized: Map<string, Line>): Script {
  return {
    ...latest,
    shots: latest.shots.map((shot) => ({
      ...shot,
      lines: shot.lines.map((l) => {
        const s = synthesized.get(l.id);
        const same = s && s.speakerId === l.speakerId && s.text === l.text && s.reading === l.reading;
        return same && s.audio ? { ...l, audio: s.audio } : l;
      }),
    })),
  };
}

/** Audio is server-owned: keep the stored audio of lines whose id survives, never trust client audio. */
function withStoredAudio(script: Script, stored: Script): Script {
  const audio = new Map<string, Line['audio']>();
  for (const shot of stored.shots) for (const l of shot.lines) if (l.audio) audio.set(l.id, l.audio);
  return {
    ...script,
    shots: script.shots.map((shot) => ({
      ...shot,
      lines: shot.lines.map(({ audio: _client, ...l }) => {
        const kept = audio.get(l.id);
        return kept ? { ...l, audio: kept } : l;
      }),
    })),
  };
}

export function episodeRoutes(app: FastifyInstance, ctx: AppContext) {
  const { repos } = ctx;
  const scriptDeps = () => ({ repos, llm: ctx.llm() });
  const audioDeps = () => ({ repos, audioDir: ctx.audioDir, fetchImpl: ctx.fetchImpl });
  const getEpisode = (id: string): Episode => {
    const e = repos.episodes.get(id);
    if (!e) throw new NotFoundError('ไม่พบตอนนี้');
    return e;
  };
  const getEditableEpisode = (id: string): Episode => {
    const e = getEpisode(id);
    if (e.status === 'rendering') throw new EpisodeRenderingError();
    return e;
  };

  app.get('/episodes', async (req) => repos.episodes.list(ListQuerySchema.parse(req.query ?? {})));

  app.get<IdParams>('/episodes/:id', async (req) => getEpisode(req.params.id));

  app.put<IdParams>('/episodes/:id', async (req) => {
    const body = UpdateSchema.parse(req.body ?? {});
    const episode = getEditableEpisode(req.params.id);
    const patch: Partial<Pick<Episode, 'idea' | 'script' | 'status'>> = {};
    if (body.idea !== undefined && body.idea !== episode.idea) patch.idea = body.idea;

    let scriptChanged = false;
    if (body.script !== undefined) {
      const series = repos.series.get(episode.seriesId);
      if (!series) throw new NotFoundError('ไม่พบซีรีส์ของตอนนี้');
      const schema = makeScriptSchema({
        characterIds: series.characterIds,
        backgroundIds: repos.backgrounds.list().map((b) => b.id),
      });
      const script = withStoredAudio(schema.parse(body.script), episode.script);
      scriptChanged = JSON.stringify(script) !== JSON.stringify(episode.script);
      patch.script = script;
    }

    // An edited draft becomes 'edited'; a rendered clip whose script changed needs a re-render
    // (renderFile is kept so the old clip stays viewable).
    let status: EpisodeStatus = episode.status;
    if (episode.status === 'draft' && (scriptChanged || patch.idea !== undefined)) status = 'edited';
    if ((episode.status === 'done' || episode.status === 'posted') && scriptChanged) status = 'edited';
    if (status !== episode.status) patch.status = status;

    return repos.episodes.update(episode.id, patch);
  });

  app.post('/episodes/draft', async (req) => {
    const { seriesId, idea, pastedResponse } = DraftSchema.parse(req.body ?? {});
    return ctx.services.draftEpisode(seriesId, idea, scriptDeps(), pastedResponse);
  });

  app.post('/episodes/draft-today', async (req) => {
    const { seriesId } = DraftTodaySchema.parse(req.body ?? {});
    return ctx.services.draftToday(seriesId, scriptDeps());
  });

  app.post<IdParams>('/episodes/:id/rewrite', async (req) => {
    const { idea, pastedResponse } = RewriteSchema.parse(req.body ?? {});
    getEditableEpisode(req.params.id);
    return ctx.services.rewriteEpisode(req.params.id, idea, scriptDeps(), pastedResponse);
  });

  app.post<{ Params: { id: string; lineId: string } }>('/episodes/:id/lines/:lineId/audio', async (req) => {
    const episode = getEditableEpisode(req.params.id);
    const shot = episode.script.shots.find((s) => s.lines.some((l) => l.id === req.params.lineId));
    const line = shot?.lines.find((l) => l.id === req.params.lineId);
    if (!shot || !line) throw new NotFoundError('ไม่พบบทพูดนี้');
    const speaker = repos.characters.get(line.speakerId);
    if (!speaker) throw new NotFoundError('ไม่พบตัวละครผู้พูด');

    const updated = await ctx.services.ensureLineAudio(line, speaker.voice, audioDeps());
    // Re-read: synthesis is slow and the episode may have been edited or queued meanwhile.
    const latest = getEditableEpisode(episode.id);
    repos.episodes.update(episode.id, { script: mergeAudio(latest.script, new Map([[updated.id, updated]])) });
    return updated;
  });

  app.post<IdParams>('/episodes/:id/audio', async (req) => {
    const episode = getEditableEpisode(req.params.id);
    const synthesized = new Map<string, Line>();
    for (const shot of episode.script.shots) {
      for (const line of shot.lines) {
        const speaker = repos.characters.get(line.speakerId);
        if (!speaker) throw new NotFoundError('ไม่พบตัวละครผู้พูด');
        synthesized.set(line.id, await ctx.services.ensureLineAudio(line, speaker.voice, audioDeps()));
      }
    }
    const latest = getEditableEpisode(episode.id);
    return repos.episodes.update(episode.id, { script: mergeAudio(latest.script, synthesized) });
  });

  app.post<IdParams>('/episodes/:id/render', async (req) => {
    ctx.queue.enqueue(req.params.id);
    return { queued: true };
  });

  app.post<IdParams>('/episodes/:id/posted', async (req) => {
    const body = (req.body ?? {}) as { aiLabelConfirmed?: unknown };
    if (body.aiLabelConfirmed !== true) throw new Error(AI_LABEL_REQUIRED_MESSAGE);
    const episode = getEpisode(req.params.id);
    if (episode.status !== 'done') throw new Error(NOT_RENDERED_MESSAGE);
    return repos.episodes.update(episode.id, { status: 'posted' });
  });
}

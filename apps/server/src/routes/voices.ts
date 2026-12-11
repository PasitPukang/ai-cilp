import type { FastifyInstance } from 'fastify';
import { listGeminiVoices, GEMINI_FALLBACK_VOICES } from '../voice/gemini';
import type { AppContext } from './context';

export function voiceRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/voices/gemini', async () => {
    const key = ctx.repos.settings.get().geminiApiKey;
    return { voices: key ? await listGeminiVoices(key, ctx.fetchImpl) : GEMINI_FALLBACK_VOICES };
  });
}

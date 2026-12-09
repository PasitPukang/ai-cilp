import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SettingsSchema, type Settings } from '@clip/core';
import type { AppContext } from './context';

const KEY_FIELDS = ['claudeApiKey', 'geminiApiKey', 'azureKey'] as const;
type KeyField = (typeof KEY_FIELDS)[number];

export const maskKey = (key: string | undefined): string | null => (key ? `••••${key.slice(-4)}` : null);

/** Settings as the UI sees them: API keys masked, absent keys null. */
export function publicSettings(s: Settings) {
  return {
    ...s,
    claudeApiKey: maskKey(s.claudeApiKey),
    geminiApiKey: maskKey(s.geminiApiKey),
    azureKey: maskKey(s.azureKey),
  };
}

const SettingsUpdateSchema = SettingsSchema.extend({
  episodesPerDay: z.number().int().min(1).max(10),
  renderAfterHour: z.number().int().min(0).max(23).nullable(),
  azureRegion: z.string().regex(/^[a-z0-9-]+$/),
}).partial();

export function settingsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/settings', async () => publicSettings(ctx.repos.settings.get()));

  app.put('/settings', async (req) => {
    const body = SettingsUpdateSchema.parse(req.body ?? {});
    const stored = ctx.repos.settings.get();
    const patch: Partial<Settings> = {};
    for (const [k, v] of Object.entries(body)) {
      if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
    }
    for (const field of KEY_FIELDS as readonly KeyField[]) {
      const value = body[field];
      if (value === undefined) continue;
      if (value === '') patch[field] = undefined; // clear
      else if (value === maskKey(stored[field])) delete patch[field]; // sent back masked: keep stored
    }
    return publicSettings(ctx.repos.settings.update(patch));
  });
}

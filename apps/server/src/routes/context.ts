import type { Repos } from '../db/repos';
import type { LlmClient } from '../llm/types';
import type { RenderQueue } from '../render/queue';
import { ensureLineAudio } from '../services/audioService';
import { fillBackgroundImage, generateBackground, uploadBackground } from '../services/backgroundService';
import { generateCharacter, lockCharacter, reviseCharacter } from '../services/characterService';
import { analyzeReference } from '../services/referenceService';
import { draftEpisode, draftToday, rewriteEpisode } from '../services/scriptService';

export const defaultServices = {
  draftEpisode,
  draftToday,
  rewriteEpisode,
  generateCharacter,
  reviseCharacter,
  lockCharacter,
  generateBackground,
  uploadBackground,
  fillBackgroundImage,
  analyzeReference,
  ensureLineAudio,
};

export type Services = typeof defaultServices;

/** What every route module receives. */
export interface AppContext {
  repos: Repos;
  /** A fresh LLM client built from the current settings (they can change at runtime). */
  llm: () => LlmClient;
  services: Services;
  queue: Pick<RenderQueue, 'enqueue' | 'status'>;
  audioDir: string;
  uploadsDir: string;
  rendersDir: string;
  framesDir: string;
  fetchImpl?: typeof fetch;
}

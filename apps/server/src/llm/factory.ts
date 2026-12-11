import type { spawn } from 'node:child_process';
import type { Settings } from '@clip/core';
import { createClaudeApi } from './claudeApi';
import { createClaudeCli } from './claudeCli';
import { createGemini } from './gemini';
import { createPaste } from './paste';
import {
  LlmQuotaError,
  LlmUnavailableError,
  type LlmClient,
  type LlmRequest,
} from './types';

export type LlmDeps = {
  spawnImpl?: typeof spawn;
  fetchImpl?: typeof fetch;
  anthropicClient?: { messages: { create(params: any): Promise<any> } };
};

export type FallbackLlm = LlmClient & { lastUsed: string };

function buildGemini(settings: Settings, deps: LlmDeps): LlmClient {
  if (!settings.geminiApiKey) {
    throw new LlmUnavailableError('ยังไม่ได้ใส่คีย์ Gemini ในหน้าตั้งค่า');
  }
  return createGemini({ apiKey: settings.geminiApiKey, model: settings.geminiModel, fetchImpl: deps.fetchImpl });
}

function buildPrimary(settings: Settings, deps: LlmDeps): LlmClient {
  switch (settings.llmProvider) {
    case 'claude-api':
      if (!settings.claudeApiKey) {
        throw new LlmUnavailableError('ยังไม่ได้ใส่คีย์ Claude API ในหน้าตั้งค่า');
      }
      return createClaudeApi({
        apiKey: settings.claudeApiKey,
        model: settings.claudeModel,
        client: deps.anthropicClient,
      });
    case 'gemini':
      return buildGemini(settings, deps);
    case 'paste':
      return createPaste();
    default:
      return createClaudeCli({ spawnImpl: deps.spawnImpl });
  }
}

export function createLlm(settings: Settings, deps: LlmDeps = {}): FallbackLlm {
  const primary = buildPrimary(settings, deps);
  const useFallback =
    settings.llmFallback === 'gemini' && !!settings.geminiApiKey && settings.llmProvider !== 'gemini';
  const fallback = useFallback ? buildGemini(settings, deps) : undefined;

  const wrapper: FallbackLlm = {
    name: primary.name,
    lastUsed: primary.name,
    async complete(req: LlmRequest) {
      try {
        const out = await primary.complete(req);
        wrapper.lastUsed = primary.name;
        return out;
      } catch (e) {
        if (fallback && (e instanceof LlmQuotaError || e instanceof LlmUnavailableError)) {
          const out = await fallback.complete(req);
          wrapper.lastUsed = fallback.name;
          return out;
        }
        throw e;
      }
    },
  };
  return wrapper;
}

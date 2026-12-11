import Anthropic from '@anthropic-ai/sdk';
import { loadImages } from './images';
import { LlmQuotaError, LlmUnavailableError, type LlmClient } from './types';

type ClaudeApiClient = { messages: { create(params: any): Promise<any> } };

export function createClaudeApi(opts: {
  apiKey: string;
  model: string;
  client?: ClaudeApiClient;
}): LlmClient {
  const client: ClaudeApiClient = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  return {
    name: 'claude-api',
    async complete(req) {
      const images = await loadImages(req.imagePaths);
      try {
        const msg = await client.messages.create({
          model: opts.model,
          max_tokens: 16000,
          messages: [
            {
              role: 'user',
              content: [
                ...images.map((i) => ({
                  type: 'image',
                  source: { type: 'base64', media_type: i.mime, data: i.data },
                })),
                { type: 'text', text: req.prompt },
              ],
            },
          ],
        });
        return (msg.content as { type: string; text?: string }[])
          .filter((b) => b.type === 'text')
          .map((b) => b.text ?? '')
          .join('');
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403) throw new LlmUnavailableError('คีย์ Claude API ไม่ถูกต้อง');
        if (status === 429) throw new LlmQuotaError('โควตา Claude API เต็ม ลองใหม่ภายหลัง');
        throw new LlmUnavailableError(`เรียก Claude API ไม่สำเร็จ: ${(e as Error).message}`);
      }
    },
  };
}

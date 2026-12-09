import { loadImages } from './images';
import { LlmQuotaError, LlmUnavailableError, type LlmClient } from './types';

export function createGemini(opts: {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}): LlmClient {
  const doFetch = opts.fetchImpl ?? fetch;
  return {
    name: 'gemini',
    async complete(req) {
      const images = await loadImages(req.imagePaths);
      const body = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: req.prompt },
              ...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })),
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      };
      let res: Response;
      try {
        res = await doFetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${opts.model}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
            body: JSON.stringify(body),
          },
        );
      } catch (e) {
        throw new LlmUnavailableError(`เชื่อมต่อ Gemini ไม่ได้: ${(e as Error).message}`);
      }
      if (res.status === 401 || res.status === 403) throw new LlmUnavailableError('คีย์ Gemini ไม่ถูกต้อง');
      if (res.status === 429) throw new LlmQuotaError('โควตา Gemini เต็ม ลองใหม่ภายหลัง');
      if (!res.ok) {
        throw new LlmUnavailableError(`Gemini ตอบกลับผิดพลาด (${res.status})`);
      }
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const parts = json.candidates?.[0]?.content?.parts;
      if (!parts) throw new LlmUnavailableError('Gemini ไม่ส่งคำตอบกลับมา');
      return parts.map((p) => p.text ?? '').join('');
    },
  };
}

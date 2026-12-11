import { VoiceError } from './azure';
import { parseL16Rate, pcmToWav } from './pcm';

export class VoiceQuotaError extends VoiceError {
  constructor(message = 'โควตาเสียง Gemini หมดชั่วคราว') {
    super(message);
    this.name = 'VoiceQuotaError';
  }
}

export const GEMINI_FALLBACK_VOICES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'];

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface InlineData {
  data?: string;
  mimeType?: string;
}

export async function synthesizeGemini(input: {
  text: string;
  voiceName: string;
  style: string;
  model: string;
  key: string;
  fetchImpl?: typeof fetch;
}): Promise<Buffer> {
  const doFetch = input.fetchImpl ?? fetch;
  const part: Record<string, unknown> = { text: input.text };
  if (input.style) part.speech_metadata = { style: input.style };
  const body = {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      responseMimeType: 'AUDIO_L16',
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: input.voiceName } } },
    },
  };
  let res: Response;
  try {
    res = await doFetch(`${BASE}/models/${input.model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': input.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new VoiceError('ติดต่อ Gemini ไม่ได้');
  }

  if (!res.ok) {
    if (res.status === 429) throw new VoiceQuotaError();
    const errBody = (await res.json().catch(() => null)) as { error?: { status?: string } } | null;
    if (errBody?.error?.status === 'RESOURCE_EXHAUSTED') throw new VoiceQuotaError();
    if (res.status === 400 || res.status === 403) {
      throw new VoiceError('คีย์ Gemini ใช้ไม่ได้ หรือรุ่นเสียงนี้ใช้ไม่ได้');
    }
    throw new VoiceError(`สร้างเสียงไม่สำเร็จ (Gemini ${res.status})`);
  }

  const json = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { inlineData?: InlineData }[] } }[];
  } | null;
  const audio = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!audio?.data) throw new VoiceError('Gemini ไม่ส่งเสียงกลับมา');

  const bytes = Buffer.from(audio.data, 'base64');
  const mime = audio.mimeType ?? '';
  if (/^audio\/(x-)?wav/i.test(mime)) return bytes;
  return pcmToWav(bytes, parseL16Rate(mime));
}

export async function listGeminiVoices(key: string, fetchImpl?: typeof fetch): Promise<string[]> {
  const doFetch = fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${BASE}/voices`, { headers: { 'x-goog-api-key': key } });
    if (!res.ok) return GEMINI_FALLBACK_VOICES;
    const json = (await res.json()) as { voices?: { name?: string }[] };
    const names = (json.voices ?? []).map((v) => v.name).filter((n): n is string => !!n);
    return names.length ? names : GEMINI_FALLBACK_VOICES;
  } catch {
    return GEMINI_FALLBACK_VOICES;
  }
}

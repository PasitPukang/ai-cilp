import { describe, expect, it } from 'vitest';
import { parseWav } from '../src/audio/wav';
import { VoiceError } from '../src/voice/azure';
import {
  GEMINI_FALLBACK_VOICES,
  VoiceQuotaError,
  listGeminiVoices,
  synthesizeGemini,
} from '../src/voice/gemini';
import { parseL16Rate, pcmToWav } from '../src/voice/pcm';

const base = { text: 'สวัสดีครับ', voiceName: 'Kore', style: 'ร่าเริง', model: 'gemini-3.8-flash-tts', key: 'k' };

function audioResponse(pcm: Buffer, mimeType: string): Response {
  const body = {
    candidates: [{ content: { parts: [{ inlineData: { data: pcm.toString('base64'), mimeType } }] } }],
  };
  return new Response(JSON.stringify(body), { status: 200 });
}

function capture(res: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return res();
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const pcmOf = (samples: number) => {
  const b = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) b.writeInt16LE((i % 100) * 100, i * 2);
  return b;
};

describe('synthesizeGemini', () => {
  it('builds request with speech_metadata.style and never puts emotion in text', async () => {
    const { calls, fetchImpl } = capture(() => audioResponse(pcmOf(240), 'audio/L16;codec=pcm;rate=24000'));
    await synthesizeGemini({ ...base, fetchImpl });
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent',
    );
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.contents[0].parts[0].text).toBe('สวัสดีครับ');
    expect(body.contents[0].parts[0].speech_metadata).toEqual({ style: 'ร่าเริง' });
    expect(JSON.stringify(body.contents[0].parts[0].text)).not.toContain('ร่าเริง');
    expect(body.generationConfig).toEqual({
      responseModalities: ['AUDIO'],
      responseMimeType: 'AUDIO_L16',
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
    });
  });

  it('omits speech_metadata when style is empty', async () => {
    const { calls, fetchImpl } = capture(() => audioResponse(pcmOf(240), 'audio/L16;rate=24000'));
    await synthesizeGemini({ ...base, style: '', fetchImpl });
    const part = JSON.parse(calls[0]!.init.body as string).contents[0].parts[0];
    expect(part).toEqual({ text: 'สวัสดีครับ' });
    expect('speech_metadata' in part).toBe(false);
  });

  it('wraps L16 24000 Hz pcm into a valid wav', async () => {
    const { fetchImpl } = capture(() => audioResponse(pcmOf(24000), 'audio/L16;codec=pcm;rate=24000'));
    const wav = parseWav(await synthesizeGemini({ ...base, fetchImpl }));
    expect(wav.sampleRate).toBe(24000);
    expect(wav.channels).toBe(1);
    expect(wav.samples.length).toBe(24000);
    expect(wav.durationMs).toBe(1000);
  });

  it('uses rate from mimeType 16000', async () => {
    const { fetchImpl } = capture(() => audioResponse(pcmOf(8000), 'audio/L16;rate=16000'));
    const wav = parseWav(await synthesizeGemini({ ...base, fetchImpl }));
    expect(wav.sampleRate).toBe(16000);
    expect(wav.durationMs).toBe(500);
  });

  it('returns audio/wav data as-is', async () => {
    const wavBytes = pcmToWav(pcmOf(100), 24000);
    const { fetchImpl } = capture(() => audioResponse(wavBytes, 'audio/wav'));
    const out = await synthesizeGemini({ ...base, fetchImpl });
    expect(out.equals(wavBytes)).toBe(true);
  });

  it('maps 429 to VoiceQuotaError', async () => {
    const { fetchImpl } = capture(() => new Response('{}', { status: 429 }));
    const err = await synthesizeGemini({ ...base, fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(VoiceQuotaError);
    expect(err).toBeInstanceOf(VoiceError);
    expect(err.message).toBe('โควตาเสียง Gemini หมดชั่วคราว');
  });

  it('maps RESOURCE_EXHAUSTED body to VoiceQuotaError', async () => {
    const { fetchImpl } = capture(
      () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 500 }),
    );
    await expect(synthesizeGemini({ ...base, fetchImpl })).rejects.toBeInstanceOf(VoiceQuotaError);
  });

  it('maps 403 to Thai key error', async () => {
    const { fetchImpl } = capture(() => new Response('{}', { status: 403 }));
    const err = await synthesizeGemini({ ...base, fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(VoiceError);
    expect(err).not.toBeInstanceOf(VoiceQuotaError);
    expect(err.message).toBe('คีย์ Gemini ใช้ไม่ได้ หรือรุ่นเสียงนี้ใช้ไม่ได้');
  });

  it('maps network failure and missing audio', async () => {
    const down = (async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;
    await expect(synthesizeGemini({ ...base, fetchImpl: down })).rejects.toThrow('ติดต่อ Gemini ไม่ได้');
    const { fetchImpl } = capture(
      () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x' }] } }] }), { status: 200 }),
    );
    await expect(synthesizeGemini({ ...base, fetchImpl })).rejects.toThrow('Gemini ไม่ส่งเสียงกลับมา');
  });
});

describe('pcm helpers', () => {
  it('parseL16Rate reads rate and throws when absent', () => {
    expect(parseL16Rate('audio/L16;codec=pcm;rate=16000')).toBe(16000);
    expect(() => parseL16Rate('audio/L16')).toThrow('รูปแบบเสียงจาก Gemini ไม่รองรับ');
  });
});

describe('listGeminiVoices', () => {
  it('maps voices[].name', async () => {
    const { calls, fetchImpl } = capture(
      () => new Response(JSON.stringify({ voices: [{ name: 'Kore' }, { name: 'Puck' }] }), { status: 200 }),
    );
    expect(await listGeminiVoices('k', fetchImpl)).toEqual(['Kore', 'Puck']);
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/voices');
  });

  it('listGeminiVoices falls back on 500', async () => {
    const { fetchImpl } = capture(() => new Response('x', { status: 500 }));
    expect(await listGeminiVoices('k', fetchImpl)).toEqual(GEMINI_FALLBACK_VOICES);
  });
});

describe('round A review fixes', () => {
  it('passes an AbortSignal timeout and maps a timeout to Thai VoiceError', async () => {
    let signal: AbortSignal | undefined;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(synthesizeGemini({ ...base, fetchImpl })).rejects.toThrow('ติดต่อ Gemini ไม่ได้');
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('treats audio/x-wav and audio/WAV as wav', async () => {
    const wavBytes = pcmToWav(pcmOf(100), 24000);
    for (const mime of ['audio/x-wav', 'audio/WAV']) {
      const { fetchImpl } = capture(() => audioResponse(wavBytes, mime));
      expect((await synthesizeGemini({ ...base, fetchImpl })).equals(wavBytes)).toBe(true);
    }
  });

  it('trims odd-length pcm to an even byte count', () => {
    const wav = pcmToWav(Buffer.alloc(101), 24000);
    expect(wav.length).toBe(44 + 100);
    expect(wav.readUInt32LE(40)).toBe(100);
    expect(wav.readUInt32LE(4)).toBe(36 + 100);
  });
});

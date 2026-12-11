import type { CharacterVoice } from '@clip/core';

export class VoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceError';
  }
}

const escapeXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const signedPct = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(n)}%`;

export function buildSsml(text: string, voice: CharacterVoice): string {
  if (voice.provider !== 'azure') throw new VoiceError('ยังไม่รองรับเสียง Gemini');
  return (
    `<speak version="1.0" xml:lang="th-TH"><voice name="${escapeXml(voice.voiceName)}">` +
    `<prosody pitch="${signedPct(voice.pitchPct)}" rate="${signedPct(voice.ratePct)}">${escapeXml(text)}</prosody>` +
    `</voice></speak>`
  );
}

export async function synthesizeAzure(
  ssml: string,
  opts: { key: string; region: string; fetchImpl?: typeof fetch },
): Promise<Buffer> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`https://${opts.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': opts.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
        'User-Agent': 'ai-clip-system',
      },
      body: ssml,
    });
  } catch {
    throw new VoiceError('เชื่อมต่อ Azure ไม่ได้');
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new VoiceError('คีย์ Azure ไม่ถูกต้อง');
    if (res.status === 429) throw new VoiceError('โควตา Azure เต็ม ลองใหม่ภายหลัง');
    throw new VoiceError(`สร้างเสียงไม่สำเร็จ (Azure ${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

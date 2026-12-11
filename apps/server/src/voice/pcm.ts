import { VoiceError } from './azure';

/** Wrap raw 16-bit little-endian PCM in a RIFF/WAVE container. */
export function pcmToWav(input: Buffer, sampleRate: number, channels = 1): Buffer {
  // A truncated response can end mid-sample; drop the stray byte so the data chunk stays aligned.
  const pcm = input.length % 2 ? input.subarray(0, input.length - 1) : input;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Read the sample rate from a mimeType such as `audio/L16;codec=pcm;rate=24000`. */
export function parseL16Rate(mimeType: string): number {
  const m = /rate=(\d+)/i.exec(mimeType);
  const rate = m ? Number(m[1]) : 0;
  if (!rate) throw new VoiceError('รูปแบบเสียงจาก Gemini ไม่รองรับ');
  return rate;
}

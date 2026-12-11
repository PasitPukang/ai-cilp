import type { CharacterVoice } from './schemas';
import type { Line } from './schemas';

const OFFSET_BASIS = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** 64-bit FNV-1a over UTF-8 bytes; 16-char zero-padded lowercase hex. Sync and isomorphic. */
function fnv1a64(input: string): string {
  let hash = OFFSET_BASIS;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = (hash * PRIME) & MASK;
  }
  return hash.toString(16).padStart(16, '0');
}

/** Identifies the audio a line needs: changes when voice settings, model, emotion or the spoken text change. */
export function audioHash(line: Line, voice: CharacterVoice, model?: string): string {
  return fnv1a64(
    JSON.stringify([
      voice.provider,
      voice.voiceName,
      voice.provider === 'azure' ? voice.pitchPct : voice.stylePrompt,
      voice.provider === 'azure' ? voice.ratePct : (model ?? ''),
      line.emotion,
      line.reading ?? line.text,
    ]),
  );
}

export function isAudioFresh(line: Line, voice: CharacterVoice, model?: string): boolean {
  return line.audio?.hash === audioHash(line, voice, model);
}

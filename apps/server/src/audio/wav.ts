export interface ParsedWav {
  sampleRate: number;
  channels: number;
  /** Mono samples in -1..1 (multi-channel input is downmixed by averaging). */
  samples: Float32Array;
  durationMs: number;
}

/** Parse a PCM 16-bit WAV (mono or stereo). Chunks are found by scanning, not by fixed offsets. */
export function parseWav(buf: Buffer): ParsedWav {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV: not a RIFF/WAVE file');
  }

  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  let data: Buffer | null = null;

  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    const end = Math.min(start + size, buf.length);
    if (id === 'fmt ') {
      if (end - start < 16) throw new Error('Invalid WAV: fmt chunk too short');
      fmt = {
        format: buf.readUInt16LE(start),
        channels: buf.readUInt16LE(start + 2),
        sampleRate: buf.readUInt32LE(start + 4),
        bits: buf.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(start, end);
    }
    pos = start + size + (size % 2); // chunks are padded to even size
  }

  if (!fmt) throw new Error('Invalid WAV: missing fmt chunk');
  if (!data) throw new Error('Invalid WAV: missing data chunk');
  if (fmt.format !== 1) throw new Error(`Unsupported WAV: only PCM is supported (format tag ${fmt.format})`);
  if (fmt.bits !== 16) throw new Error(`Unsupported WAV: only 16-bit is supported (got ${fmt.bits}-bit)`);
  if (fmt.channels < 1) throw new Error('Invalid WAV: zero channels');

  const frameBytes = 2 * fmt.channels;
  const frames = Math.floor(data.length / frameBytes);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.channels; c++) sum += data.readInt16LE(i * frameBytes + c * 2) / 32768;
    samples[i] = sum / fmt.channels;
  }

  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    samples,
    durationMs: Math.round((frames / fmt.sampleRate) * 1000),
  };
}

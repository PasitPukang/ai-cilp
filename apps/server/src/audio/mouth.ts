const THRESHOLDS = [0.08, 0.2, 0.35, 0.5, 0.7];
const SILENCE_RMS = 0.01;

/** Mouth shape 0..5 for each video frame, derived from per-frame RMS loudness. */
export function mouthEnvelope(samples: Float32Array, sampleRate: number, fps = 30): number[] {
  const window = sampleRate / fps;
  const frameCount = Math.ceil((samples.length * fps) / sampleRate);
  const rms: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    const from = Math.floor(f * window);
    const to = Math.min(Math.floor((f + 1) * window), samples.length);
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    rms.push(to > from ? Math.sqrt(sum / (to - from)) : 0);
  }
  if (rms.length === 0) return [];

  const sorted = [...rms].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(0.95 * (sorted.length - 1))];
  if (p95 < SILENCE_RMS) return rms.map(() => 0);

  return rms.map((r) => {
    if (r < SILENCE_RMS) return 0;
    const norm = r / p95;
    let shape = 0;
    for (const t of THRESHOLDS) if (norm >= t) shape++;
    return shape;
  });
}

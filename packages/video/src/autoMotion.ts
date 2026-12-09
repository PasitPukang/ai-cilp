import { FPS } from '@clip/core';
import { NEUTRAL_POSE, type Pose } from './pose';

const BLINK_FRAMES = 3;

/** Breathing: scaleY 1 ± 0.01 at 0.25 Hz. */
export function breathe(frame: number): Pose {
  return {
    ...NEUTRAL_POSE,
    rotations: {},
    offset: { x: 0, y: 0 },
    scaleY: 1 + 0.01 * Math.sin(2 * Math.PI * 0.25 * (frame / FPS)),
  };
}

/** Talk bounce: louder mouth shapes lift the character slightly. */
export function talkBounce(frame: number, mouth: number): Pose {
  void frame;
  return { ...NEUTRAL_POSE, rotations: {}, offset: { x: 0, y: -mouth * 1.5 }, scaleY: 1 };
}

/** Small deterministic integer hash (32-bit) of a seed. */
function hash(seed: number, salt: number): number {
  let h = (Math.imul(Math.floor(seed) | 0, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Pure: eyes closed for 3 frames every 90–150 frames (period and phase derived from seed). */
export function isBlinking(frame: number, seed: number): boolean {
  const period = 90 + (hash(seed, 1) % 61);
  const phase = hash(seed, 2) % period;
  const pos = (((Math.floor(frame) + phase) % period) + period) % period;
  return pos < BLINK_FRAMES;
}

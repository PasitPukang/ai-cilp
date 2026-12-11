import type { Bone } from '@clip/core';

export type Pose = {
  /** degrees, positive = clockwise in SVG coordinates */
  rotations: Partial<Record<Bone, number>>;
  /** px in video space */
  offset: { x: number; y: number };
  scaleY: number;
  flip: boolean;
};

export const NEUTRAL_POSE: Pose = {
  rotations: {},
  offset: { x: 0, y: 0 },
  scaleY: 1,
  flip: false,
};

/** Rotations and offsets add, scaleY multiplies, flip XORs. */
export function combinePoses(...poses: Pose[]): Pose {
  const out: Pose = { rotations: {}, offset: { x: 0, y: 0 }, scaleY: 1, flip: false };
  for (const p of poses) {
    for (const [bone, deg] of Object.entries(p.rotations) as [Bone, number][]) {
      out.rotations[bone] = (out.rotations[bone] ?? 0) + deg;
    }
    out.offset.x += p.offset.x;
    out.offset.y += p.offset.y;
    out.scaleY *= p.scaleY;
    out.flip = out.flip !== p.flip;
  }
  return out;
}

import type { Action } from '@clip/core';
import { NEUTRAL_POSE, type Pose } from './pose';

export type ActionTime = { frame: number; durationInFrames: number; fps: number };

const WALK_FRAMES = 20;
const OFFSCREEN_PX = 700;
const SCREEN_CENTER_X = 540;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Avoids returning -0 so offsets compare cleanly. */
const norm = (v: number) => v + 0;

/** Off-screen side nearest to slotX: left of centre -> -700, otherwise +700. */
function offscreenX(slotX: number): number {
  return slotX < SCREEN_CENTER_X ? -OFFSCREEN_PX : OFFSCREEN_PX;
}

function legSwing(frame: number, fps: number): Pose['rotations'] {
  const swing = 20 * Math.sin(2 * Math.PI * 3 * (frame / fps));
  return { leg_l: swing, leg_r: -swing };
}

export function actionPose(action: Action, t: ActionTime, slotX: number): Pose {
  const { frame, durationInFrames, fps } = t;
  switch (action) {
    case 'idle':
      return { ...NEUTRAL_POSE, rotations: {}, offset: { x: 0, y: 0 } };
    case 'point': {
      const p = clamp01(frame / 8);
      return {
        ...NEUTRAL_POSE,
        offset: { x: 0, y: 0 },
        rotations: { arm_r_upper: norm(-70 * p), arm_r_lower: norm(-10 * p) },
      };
    }
    case 'wave':
      return {
        ...NEUTRAL_POSE,
        offset: { x: 0, y: 0 },
        rotations: {
          arm_r_upper: -140,
          arm_r_lower: 25 * Math.sin(2 * Math.PI * 2 * (frame / fps)),
        },
      };
    case 'walk_in': {
      const p = clamp01(frame / WALK_FRAMES);
      return {
        ...NEUTRAL_POSE,
        offset: { x: norm(offscreenX(slotX) * (1 - p)), y: 0 },
        rotations: p < 1 ? legSwing(frame, fps) : {},
      };
    }
    case 'walk_out': {
      const p = clamp01((frame - (durationInFrames - WALK_FRAMES)) / WALK_FRAMES);
      return {
        ...NEUTRAL_POSE,
        offset: { x: norm(offscreenX(slotX) * p), y: 0 },
        rotations: p > 0 ? legSwing(frame, fps) : {},
      };
    }
  }
}

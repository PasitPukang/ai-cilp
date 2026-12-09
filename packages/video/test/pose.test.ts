import { describe, expect, it } from 'vitest';
import { CharacterRigSchema, CharacterSchema, BackgroundSchema } from '@clip/core';
import {
  NEUTRAL_POSE,
  combinePoses,
  actionPose,
  breathe,
  talkBounce,
  isBlinking,
  PLACEHOLDER_CHARACTERS,
  PLACEHOLDER_BACKGROUND,
  type Pose,
} from '../src';

const t = (frame: number, durationInFrames = 90) => ({ frame, durationInFrames, fps: 30 });

describe('poses', () => {
  it('combinePoses adds rotations and offsets, multiplies scaleY, XORs flip', () => {
    const a: Pose = { rotations: { torso: 10, head: 5 }, offset: { x: 1, y: 2 }, scaleY: 1.5, flip: true };
    const b: Pose = { rotations: { torso: -4, leg_l: 7 }, offset: { x: 10, y: 20 }, scaleY: 2, flip: true };
    const c = combinePoses(a, b);
    expect(c.rotations).toEqual({ torso: 6, head: 5, leg_l: 7 });
    expect(c.offset).toEqual({ x: 11, y: 22 });
    expect(c.scaleY).toBe(3);
    expect(c.flip).toBe(false);
    expect(combinePoses()).toEqual(NEUTRAL_POSE);
  });

  it('walk_in starts off-screen and ends at offset 0 by frame 20', () => {
    expect(actionPose('walk_in', t(0), 270).offset.x).toBe(-700);
    expect(actionPose('walk_in', t(0), 810).offset.x).toBe(700);
    expect(actionPose('walk_in', t(0), 540).offset.x).toBe(700);
    expect(actionPose('walk_in', t(20), 270).offset.x).toBe(0);
    expect(actionPose('walk_in', t(60), 270).offset.x).toBe(0);
    const mid = actionPose('walk_in', t(10), 270);
    expect(mid.offset.x).toBeGreaterThan(-700);
    expect(mid.offset.x).toBeLessThan(0);
    expect(Math.abs(mid.rotations.leg_l ?? 0)).toBeLessThanOrEqual(20);
  });

  it('walk_out leaves over the last 20 frames', () => {
    expect(actionPose('walk_out', t(70), 810).offset.x).toBe(0);
    expect(actionPose('walk_out', t(89), 810).offset.x).toBeGreaterThan(0);
    expect(actionPose('walk_out', t(90), 810).offset.x).toBe(700);
    expect(actionPose('walk_out', t(90), 270).offset.x).toBe(-700);
  });

  it('point raises the arm within 8 frames and holds', () => {
    expect(actionPose('point', t(0), 270).rotations.arm_r_upper).toBe(0);
    expect(actionPose('point', t(8), 270).rotations.arm_r_upper).toBe(-70);
    expect(actionPose('point', t(50), 270).rotations.arm_r_lower).toBe(-10);
  });

  it('wave oscillates arm_r_lower within ±25°', () => {
    const vals: number[] = [];
    for (let f = 0; f < 60; f++) {
      const p = actionPose('wave', t(f), 270);
      expect(p.rotations.arm_r_upper).toBe(-140);
      vals.push(p.rotations.arm_r_lower ?? 0);
    }
    expect(Math.max(...vals)).toBeGreaterThan(20);
    expect(Math.min(...vals)).toBeLessThan(-20);
    expect(Math.max(...vals.map(Math.abs))).toBeLessThanOrEqual(25 + 1e-9);
  });

  it('idle is neutral; breathe and talkBounce are small', () => {
    expect(actionPose('idle', t(5), 270)).toEqual(NEUTRAL_POSE);
    for (let f = 0; f < 120; f++) expect(Math.abs(breathe(f).scaleY - 1)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(talkBounce(0, 4).offset.y).toBe(-6);
    expect(talkBounce(0, 0).offset.y).toBeCloseTo(0);
  });

  it('isBlinking is deterministic for the same seed and blinks between 1 and 4 times in 300 frames', () => {
    for (const seed of [0, 1, 7, 42, 12345]) {
      const run = () => Array.from({ length: 300 }, (_, f) => isBlinking(f, seed));
      const a = run();
      expect(a).toEqual(run());
      let blinks = 0;
      for (let f = 0; f < 300; f++) if (a[f] && !(f > 0 && a[f - 1])) blinks++;
      expect(blinks).toBeGreaterThanOrEqual(1);
      expect(blinks).toBeLessThanOrEqual(4);
    }
  });
});

describe('placeholders', () => {
  it('PLACEHOLDER_CHARACTERS rigs pass CharacterRigSchema', () => {
    expect(PLACEHOLDER_CHARACTERS.map((c) => c.id)).toEqual(['ph-a', 'ph-b']);
    for (const c of PLACEHOLDER_CHARACTERS) {
      expect(CharacterRigSchema.safeParse(c.rig).success).toBe(true);
      expect(CharacterSchema.safeParse(c).success).toBe(true);
      expect(new Set(Object.values(c.rig.face.eyes)).size).toBe(7);
      expect(new Set(c.rig.face.mouths).size).toBe(6);
    }
  });

  it('PLACEHOLDER_BACKGROUND is a valid svg background', () => {
    expect(BackgroundSchema.safeParse(PLACEHOLDER_BACKGROUND).success).toBe(true);
    expect(PLACEHOLDER_BACKGROUND.id).toBe('ph-bg');
  });
});

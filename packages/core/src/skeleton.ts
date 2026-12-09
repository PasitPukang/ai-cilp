export const BONES = [
  'torso',
  'head',
  'arm_l_upper',
  'arm_l_lower',
  'hand_l',
  'arm_r_upper',
  'arm_r_lower',
  'hand_r',
  'leg_l',
  'leg_r',
] as const;
export const OPTIONAL_BONES = ['tail', 'ear_l', 'ear_r'] as const;

export type Bone = (typeof BONES)[number] | (typeof OPTIONAL_BONES)[number];

export const SKELETON_PARENT: Record<Bone, Bone | null> = {
  torso: null,
  head: 'torso',
  arm_l_upper: 'torso',
  arm_l_lower: 'arm_l_upper',
  hand_l: 'arm_l_lower',
  arm_r_upper: 'torso',
  arm_r_lower: 'arm_r_upper',
  hand_r: 'arm_r_lower',
  leg_l: 'torso',
  leg_r: 'torso',
  tail: 'torso',
  ear_l: 'head',
  ear_r: 'head',
};

export const RIG_CANVAS = { width: 400, height: 800 } as const;

/** Default joint pivots [x, y] in the 400x800 rig canvas (feet at y~780). */
export const DEFAULT_PIVOTS: Record<Bone, [number, number]> = {
  torso: [200, 420],
  head: [200, 300],
  arm_l_upper: [150, 340],
  arm_l_lower: [110, 440],
  hand_l: [90, 520],
  arm_r_upper: [250, 340],
  arm_r_lower: [290, 440],
  hand_r: [310, 520],
  leg_l: [175, 560],
  leg_r: [225, 560],
  tail: [200, 540],
  ear_l: [165, 200],
  ear_r: [235, 200],
};

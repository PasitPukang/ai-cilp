import {
  DEFAULT_PIVOTS,
  type AzureThaiVoice,
  type Background,
  type Bone,
  type Character,
  type CharacterRig,
  type CharacterVoice,
} from '@clip/core';

const INK = '#222';
const OUTLINE = 6;
const CREATED_AT = '2026-01-01T00:00:00.000Z';

type Palette = { skin: string; shirt: string; pants: string; accent: string; head: 'round' | 'square' };

const part = (bone: Bone, z: number, svg: string) => ({ pivot: [...DEFAULT_PIVOTS[bone]] as [number, number], z, svg });

/** A thick limb segment: dark outline stroke under a coloured stroke. */
function limb(x1: number, y1: number, x2: number, y2: number, width: number, color: string): string {
  const line = (w: number, c: string) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
  return line(width + OUTLINE * 2, INK) + line(width, color);
}

const circle = (cx: number, cy: number, r: number, fill: string) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${INK}" stroke-width="${OUTLINE}"/>`;

const stroke = (d: string, w = 6, extra = '') =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;

// ---- Face parts, relative to face.anchor; eyes sit at x = ±40 ----

const eyeOpen = (x: number, pupil: number, dy = 0) =>
  `<circle cx="${x}" cy="${dy}" r="15" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="${x}" cy="${dy}" r="${pupil}" fill="${INK}"/>`;

const EYES: Record<string, string> = {
  normal: eyeOpen(-40, 6) + eyeOpen(40, 6),
  happy: stroke('M-56 6 Q-40 -16 -24 6') + stroke('M24 6 Q40 -16 56 6'),
  smug:
    eyeOpen(-40, 6, 2) + eyeOpen(40, 6, 2) +
    `<path d="M-57 -2 L-23 -2 M23 -2 L57 -2" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`,
  angry:
    `<circle cx="-40" cy="2" r="13" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="-36" cy="4" r="5" fill="${INK}"/>` +
    `<circle cx="40" cy="2" r="13" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="36" cy="4" r="5" fill="${INK}"/>`,
  sad:
    `<circle cx="-40" cy="4" r="14" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="-40" cy="9" r="6" fill="${INK}"/>` +
    `<circle cx="40" cy="4" r="14" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="40" cy="9" r="6" fill="${INK}"/>`,
  shocked:
    `<circle cx="-40" cy="-2" r="21" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="-40" cy="-2" r="4" fill="${INK}"/>` +
    `<circle cx="40" cy="-2" r="21" fill="#fff" stroke="${INK}" stroke-width="5"/><circle cx="40" cy="-2" r="4" fill="${INK}"/>`,
  crying:
    stroke('M-56 2 Q-40 18 -24 2') + stroke('M24 2 Q40 18 56 2') +
    `<path d="M-40 14 Q-52 36 -40 46 Q-28 36 -40 14Z M40 14 Q28 36 40 46 Q52 36 40 14Z" fill="#6ec6ff" stroke="${INK}" stroke-width="3"/>`,
};

const BROWS: Record<string, string> = {
  normal: stroke('M-58 -30 L-22 -30') + stroke('M22 -30 L58 -30'),
  happy: stroke('M-58 -32 Q-40 -46 -22 -32') + stroke('M22 -32 Q40 -46 58 -32'),
  smug: stroke('M-58 -26 L-22 -32') + stroke('M22 -42 Q40 -52 58 -40'),
  angry: stroke('M-60 -44 L-20 -26', 8) + stroke('M20 -26 L60 -44', 8),
  sad: stroke('M-58 -24 L-22 -38') + stroke('M22 -38 L58 -24'),
  shocked: stroke('M-58 -52 Q-40 -64 -22 -52') + stroke('M22 -52 Q40 -64 58 -52'),
  crying: stroke('M-58 -22 L-22 -38', 7) + stroke('M22 -38 L58 -22', 7),
};

const MOUTH_Y = 48;
const MOUTHS: [string, string, string, string, string, string] = [
  stroke(`M-20 ${MOUTH_Y} L20 ${MOUTH_Y}`),
  `<ellipse cx="0" cy="${MOUTH_Y}" rx="14" ry="5" fill="#7a1f2b" stroke="${INK}" stroke-width="4"/>`,
  `<ellipse cx="0" cy="${MOUTH_Y + 2}" rx="16" ry="10" fill="#7a1f2b" stroke="${INK}" stroke-width="5"/>`,
  `<ellipse cx="0" cy="${MOUTH_Y + 4}" rx="22" ry="15" fill="#7a1f2b" stroke="${INK}" stroke-width="5"/>`,
  `<path d="M-30 ${MOUTH_Y - 4} Q0 ${MOUTH_Y + 8} 30 ${MOUTH_Y - 4} Q26 ${MOUTH_Y + 30} 0 ${MOUTH_Y + 32} Q-26 ${MOUTH_Y + 30} -30 ${MOUTH_Y - 4}Z" fill="#7a1f2b" stroke="${INK}" stroke-width="5"/>`,
  `<path d="M-38 ${MOUTH_Y - 6} Q0 ${MOUTH_Y + 6} 38 ${MOUTH_Y - 6} Q34 ${MOUTH_Y + 42} 0 ${MOUTH_Y + 44} Q-34 ${MOUTH_Y + 42} -38 ${MOUTH_Y - 6}Z" fill="#7a1f2b" stroke="${INK}" stroke-width="5"/>` +
    `<ellipse cx="0" cy="${MOUTH_Y + 32}" rx="18" ry="9" fill="#ff8fa3"/>`,
];

function makeRig(p: Palette): CharacterRig {
  const head =
    p.head === 'round'
      ? circle(200, 250, 88, p.skin)
      : `<rect x="114" y="164" width="172" height="170" rx="46" fill="${p.skin}" stroke="${INK}" stroke-width="${OUTLINE}"/>`;
  const hair = `<path d="M118 232 Q130 168 200 164 Q270 168 282 232 Q240 200 200 204 Q160 200 118 232Z" fill="${p.accent}" stroke="${INK}" stroke-width="${OUTLINE}" stroke-linejoin="round"/>`;
  const foot = (cx: number) =>
    `<ellipse cx="${cx}" cy="770" rx="34" ry="12" fill="${INK}"/>`;
  return {
    canvas: { width: 400, height: 800 },
    bones: {
      torso: part('torso', 1, `<rect x="146" y="330" width="108" height="240" rx="34" fill="${p.shirt}" stroke="${INK}" stroke-width="${OUTLINE}"/>`),
      head: part('head', 6, head + hair),
      arm_l_upper: part('arm_l_upper', 3, limb(150, 340, 110, 440, 30, p.shirt)),
      arm_l_lower: part('arm_l_lower', 4, limb(110, 440, 90, 520, 26, p.skin)),
      hand_l: part('hand_l', 5, circle(90, 526, 18, p.skin)),
      arm_r_upper: part('arm_r_upper', 3, limb(250, 340, 290, 440, 30, p.shirt)),
      arm_r_lower: part('arm_r_lower', 4, limb(290, 440, 310, 520, 26, p.skin)),
      hand_r: part('hand_r', 5, circle(310, 526, 18, p.skin)),
      leg_l: part('leg_l', 0, foot(168) + limb(175, 560, 172, 758, 34, p.pants)),
      leg_r: part('leg_r', 0, foot(232) + limb(225, 560, 228, 758, 34, p.pants)),
    },
    face: {
      anchor: [200, 255],
      eyes: EYES as CharacterRig['face']['eyes'],
      brows: BROWS as CharacterRig['face']['brows'],
      mouths: MOUTHS,
    },
  };
}

const voice = (voiceName: AzureThaiVoice): CharacterVoice => ({
  provider: 'azure',
  voiceName,
  pitchPct: 0,
  ratePct: 0,
});

export const PLACEHOLDER_CHARACTERS: Character[] = [
  {
    id: 'ph-a',
    name: 'น้องเหลือง',
    personality: 'ร่าเริง กระตือรือร้น ชอบทดลองอะไรใหม่ ๆ',
    rig: makeRig({ skin: '#ffd84d', shirt: '#ff7a59', pants: '#4a5a8a', accent: '#8a5a2b', head: 'round' }),
    voice: voice('th-TH-PremwadeeNeural'),
    locked: true,
    createdAt: CREATED_AT,
  },
  {
    id: 'ph-b',
    name: 'น้องฟ้า',
    personality: 'ใจเย็น มีเหตุผล ชอบแซวเพื่อนเบา ๆ',
    rig: makeRig({ skin: '#8fd3ff', shirt: '#f2f2f2', pants: '#2f6f5e', accent: '#2b3a67', head: 'square' }),
    voice: voice('th-TH-NiwatNeural'),
    locked: true,
    createdAt: CREATED_AT,
  },
];

const flask = (x: number, y: number, color: string) =>
  `<path d="M${x - 12} ${y - 70} L${x - 12} ${y - 30} L${x - 40} ${y} Q${x - 46} ${y + 14} ${x - 28} ${y + 14} L${x + 28} ${y + 14} Q${x + 46} ${y + 14} ${x + 40} ${y} L${x + 12} ${y - 30} L${x + 12} ${y - 70}Z" fill="${color}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;

export const PLACEHOLDER_BACKGROUND: Background = {
  id: 'ph-bg',
  name: 'ห้องทดลอง',
  tags: ['placeholder', 'lab', 'indoor'],
  status: 'ready',
  description: '',
  prompt: '',
  kind: 'svg',
  layers: {
    far:
      `<rect x="0" y="0" width="1300" height="1750" fill="#dfe9f3"/>` +
      `<rect x="0" y="1750" width="1300" height="170" fill="#c9b79c"/>` +
      `<line x1="0" y1="1750" x2="1300" y2="1750" stroke="${INK}" stroke-width="8"/>` +
      `<rect x="180" y="420" width="360" height="420" rx="20" fill="#bfe3ff" stroke="${INK}" stroke-width="8"/>` +
      `<line x1="360" y1="420" x2="360" y2="840" stroke="${INK}" stroke-width="6"/>` +
      `<line x1="180" y1="630" x2="540" y2="630" stroke="${INK}" stroke-width="6"/>` +
      `<rect x="800" y="380" width="320" height="220" rx="12" fill="#fff" stroke="${INK}" stroke-width="8"/>` +
      `<path d="M830 560 L900 480 L950 520 L1010 440 L1090 540" fill="none" stroke="#ff7a59" stroke-width="8" stroke-linejoin="round"/>`,
    mid:
      `<rect x="760" y="1330" width="480" height="420" rx="14" fill="#9c7b55" stroke="${INK}" stroke-width="8"/>` +
      `<rect x="740" y="1300" width="520" height="40" rx="10" fill="#b8956a" stroke="${INK}" stroke-width="8"/>` +
      flask(880, 1290, '#7be0a4') +
      flask(1010, 1290, '#ff9ec2') +
      `<rect x="60" y="1100" width="300" height="24" rx="8" fill="#9c7b55" stroke="${INK}" stroke-width="6"/>` +
      flask(150, 1086, '#ffd84d') +
      flask(260, 1086, '#8fd3ff'),
    near:
      `<rect x="0" y="1790" width="1300" height="130" fill="#000" opacity="0.06"/>` +
      `<ellipse cx="60" cy="1900" rx="120" ry="60" fill="#5a9a4a" opacity="0.5"/>`,
  },
};

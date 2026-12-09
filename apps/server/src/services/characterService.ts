import {
  BONES,
  CharacterRigSchema,
  DEFAULT_PIVOTS,
  EXPRESSIONS,
  OPTIONAL_BONES,
  RIG_CANVAS,
  SKELETON_PARENT,
  type Character,
  type CharacterRig,
} from '@clip/core';
import { LockedError, NotFoundError, type Repos } from '../db/repos';
import { generateValidated } from '../llm/generateValidated';
import type { LlmClient } from '../llm/types';
import { ALLOWED_ATTRIBUTES, ALLOWED_ELEMENTS, ALLOWED_STYLE_PROPERTIES, findRigViolations } from '../svg/sanitize';

export interface CharacterDeps {
  repos: Repos;
  llm: LlmClient;
}

export type CharacterInput = { name: string; personality: string; description: string; imagePaths?: string[] };

const DEFAULT_VOICE: Character['voice'] = {
  provider: 'azure',
  voiceName: 'th-TH-PremwadeeNeural',
  pitchPct: 0,
  ratePct: 0,
};

/** CharacterRigSchema plus SVG sanitizing, so a rejected part becomes a retryable validation issue. */
const SanitizedRigSchema = CharacterRigSchema.superRefine((rig, ctx) => {
  for (const { path, detail } of findRigViolations(rig)) {
    ctx.addIssue({ code: 'custom', path, message: `SVG rejected: ${detail}` });
  }
});

const EXPRESSION_TH: Record<(typeof EXPRESSIONS)[number], string> = {
  normal: 'ปกติ',
  happy: 'ดีใจ ตาหยี/ยิ้ม',
  smug: 'ยิ้มกวนๆ ภูมิใจ',
  angry: 'โกรธ คิ้วตกเข้าหากัน',
  sad: 'เศร้า คิ้วตกปลายตก',
  shocked: 'ตกใจ ตาโต',
  crying: 'ร้องไห้ ตาปิดน้ำตาไหล',
};

export function buildCharacterPrompt(input: {
  description: string;
  imagePaths?: string[];
  previous?: CharacterRig;
  instruction?: string;
}): string {
  const bones = [...BONES, ...OPTIONAL_BONES]
    .map((b) => `- ${b}: parent=${SKELETON_PARENT[b] ?? 'ไม่มี (root)'}, pivot แนะนำ [${DEFAULT_PIVOTS[b][0]},${DEFAULT_PIVOTS[b][1]}]${(OPTIONAL_BONES as readonly string[]).includes(b) ? ' (ไม่บังคับ)' : ''}`)
    .join('\n');
  const expressions = EXPRESSIONS.map((e) => `${e} = ${EXPRESSION_TH[e]}`).join(', ');
  const shape = JSON.stringify(
    {
      canvas: RIG_CANVAS,
      bones: { torso: { pivot: [200, 420], z: 0, svg: '<g>...</g>' }, '...': '(ครบทุกกระดูกที่บังคับ)' },
      face: {
        anchor: [200, 260],
        eyes: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g>...</g>'])),
        brows: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g>...</g>'])),
        mouths: ['<g>ปิดสนิท</g>', '...', '...', '...', '...', '<g>อ้ากว้างสุด</g>'],
        tongue: '<g>...</g> (ไม่บังคับ)',
      },
    },
    null,
    2,
  );
  const lines: string[] = [
    'คุณเป็นนักวาดการ์ตูนที่วาดตัวละครเป็น SVG แบบแยกชิ้น (cut-out rig) สำหรับทำแอนิเมชัน',
    '',
    `## ตัวละครที่ต้องการ\n${input.description}`,
  ];
  if (input.imagePaths?.length) lines.push('', 'มีรูปอ้างอิงแนบมา ใช้เป็นแรงบันดาลใจด้านรูปร่างและสี แต่ออกแบบให้เป็นตัวละครใหม่ของเราเอง');
  if (input.previous) {
    lines.push(
      '',
      '## ตัวละครเดิม (JSON)',
      JSON.stringify(input.previous),
      '',
      `## คำสั่งแก้ไข\n${input.instruction ?? ''}`,
      'แก้ตามคำสั่งเท่านั้น ส่วนที่ไม่เกี่ยวข้องให้คงเดิม แล้วตอบ JSON ของตัวละครฉบับสมบูรณ์',
    );
  }
  lines.push(
    '',
    '## พื้นที่วาด',
    `- canvas กว้าง ${RIG_CANVAS.width} สูง ${RIG_CANVAS.height} (พิกัด x 0-${RIG_CANVAS.width}, y 0-${RIG_CANVAS.height}) ตัวละครยืนหันหน้าตรง เท้าอยู่ที่ y≈780`,
    '',
    '## กระดูก (bones) พร้อมกระดูกแม่ และ pivot แนะนำ [x,y]',
    bones,
    '',
    '- pivot = จุดหมุนของชิ้นส่วนนั้น (ข้อต่อ) ใช้ค่าแนะนำข้างบนได้ ปรับเล็กน้อยได้ถ้าดีไซน์ต่างไป',
    '- วาดแต่ละชิ้นด้วยพิกัดของ canvas จริง เมื่อไม่มีการหมุนเลย ทุกชิ้นต้องประกอบกันเป็นตัวละครเต็มตัวพอดี (แขนขาวาดห้อยลงจากจุด pivot)',
    '- z = ลำดับการซ้อน (ค่ามากอยู่ด้านหน้า) เช่น torso 0, ขา -1, หัว 2, แขน 1',
    '- ไม่ต้องวาดหน้า (ตา คิ้ว ปาก) ลงใน head ส่วนหน้าวาดแยกใน face',
    '',
    '## หน้า (face)',
    '- face.anchor = จุดกึ่งกลางหน้าบน canvas',
    '- ชิ้นส่วนใบหน้าทุกชิ้นวาดโดยเทียบกับ anchor: (0,0) = กึ่งกลางใบหน้า ขนาดโดยรวมประมาณ ±80px',
    `- eyes และ brows ต้องมีครบทุกอารมณ์: ${expressions} (อารมณ์ต้องต่างกันชัดเจน)`,
    '- mouths ต้องมี 6 แบบ เรียงจากปากปิด (เส้น) ไปจนอ้ากว้างที่สุด',
    '- tongue (ไม่บังคับ) = ลิ้น วาดเทียบ anchor เช่นกัน',
    '',
    '## สไตล์',
    '- การ์ตูนสีเรียบ (flat color) เส้นขอบหนาสีเข้ม: stroke="#222" stroke-width 6-8',
    '- ออกแบบตัวละครต้นฉบับ ห้ามเลียนแบบตัวละครหรือแบรนด์ที่มีอยู่แล้ว',
    '- ห้ามมีตัวอักษร ห้ามมีรูปภาพ',
    '',
    '## ข้อจำกัดของ SVG (ถ้าผิดจะถูกปฏิเสธและต้องวาดใหม่)',
    '- ทุกชิ้นเป็น SVG fragment (ไม่มี <svg> ครอบ ไม่มี <?xml ไม่มี DOCTYPE) ที่เป็น XML สมบูรณ์',
    `- ใช้เฉพาะ element: ${[...ALLOWED_ELEMENTS].join(', ')}`,
    `- ใช้เฉพาะ attribute: ${[...ALLOWED_ATTRIBUTES].join(', ')}`,
    `- style="" ใช้ได้เฉพาะ property: ${[...ALLOWED_STYLE_PROPERTIES].join(', ')} ค่าห้ามมีเครื่องหมายคำพูด`,
    '- ฟังก์ชัน CSS ที่ใช้ได้มีแค่ url(#id), rgb(), rgba(), hsl(), hsla() (transform ใช้ translate/rotate/scale/matrix/skewX/skewY ได้) ห้าม image-set(), path(), linear-gradient() ฯลฯ',
    '- mask และ clip-path ใช้ได้เฉพาะ none หรือ url(#id)',
    '- ห้ามมีคอมเมนต์ <!-- --> ห้าม CDATA และห้ามใช้ entity ชื่ออื่นนอกจาก &amp; &lt; &gt; &quot; &apos; และ &#123; แบบตัวเลข (รวมถึงห้ามพิมพ์ใหญ่ เช่น &AMP;)',
    '- url() ใช้ได้เฉพาะ url(#id) ที่อยู่ใน fragment เดียวกัน ห้าม script, style element, href, onXXX, javascript:',
    '',
    '## รูปแบบคำตอบ',
    'ตอบเป็น JSON อย่างเดียว ไม่มีคำอธิบายหรือ markdown:',
    shape,
  );
  return lines.join('\n');
}

export async function generateCharacter(
  input: CharacterInput,
  deps: CharacterDeps,
  pastedResponse?: string,
): Promise<Character> {
  const prompt = buildCharacterPrompt({ description: input.description, imagePaths: input.imagePaths });
  const rig = await generateValidated(
    deps.llm,
    { prompt, imagePaths: input.imagePaths, pastedResponse },
    SanitizedRigSchema,
  );
  return deps.repos.characters.create({
    name: input.name,
    personality: input.personality,
    rig,
    voice: { ...DEFAULT_VOICE },
    locked: false,
  });
}

export async function reviseCharacter(
  id: string,
  instruction: string,
  deps: CharacterDeps,
  pastedResponse?: string,
): Promise<Character> {
  const existing = deps.repos.characters.get(id);
  if (!existing) throw new NotFoundError();
  if (existing.locked) throw new LockedError();
  const prompt = buildCharacterPrompt({
    description: `${existing.name} — ${existing.personality}`,
    previous: existing.rig,
    instruction,
  });
  const rig = await generateValidated(deps.llm, { prompt, pastedResponse }, SanitizedRigSchema);
  return deps.repos.characters.update(id, { rig });
}

export function lockCharacter(id: string, deps: CharacterDeps): Character {
  return deps.repos.characters.update(id, { locked: true });
}

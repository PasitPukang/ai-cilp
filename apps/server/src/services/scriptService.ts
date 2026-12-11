import crypto from 'node:crypto';
import { z } from 'zod';
import {
  ACTIONS,
  CAMERAS,
  EFFECTS,
  EXPRESSIONS,
  SLOTS,
  NARRATOR_ID,
  makeScriptSchema,
  type Background,
  type Character,
  type Episode,
  type Script,
  type Series,
} from '@clip/core';
import { generateValidated } from '../llm/generateValidated';
import type { LlmClient } from '../llm/types';
import { NotFoundError, type Repos } from '../db/repos';
import { EpisodeRenderingError } from './episodeErrors';
import { buildImagePrompt } from './imagePrompt';

export interface ScriptDeps {
  repos: Repos;
  llm: LlmClient;
  now?: () => Date;
}

type Recent = { number: number; title: string; summary: string };

const EXPRESSION_TH: Record<(typeof EXPRESSIONS)[number], string> = {
  normal: 'ปกติ',
  happy: 'ดีใจ',
  smug: 'ยิ้มกวนๆ ภูมิใจ',
  angry: 'โกรธ',
  sad: 'เศร้า',
  shocked: 'ตกใจ',
  crying: 'ร้องไห้',
};
const ACTION_TH: Record<(typeof ACTIONS)[number], string> = {
  idle: 'ยืนเฉยๆ',
  point: 'ชี้มือ',
  wave: 'โบกมือ',
  walk_in: 'เดินเข้าฉาก',
  walk_out: 'เดินออกจากฉาก',
};
const EFFECT_TH: Record<(typeof EFFECTS)[number], string> = {
  tears: 'น้ำตา',
  sweat: 'เหงื่อตก',
  anger_mark: 'สัญลักษณ์โมโห',
  shock_lines: 'เส้นตกใจ',
};
const CAMERA_TH: Record<(typeof CAMERAS)[number], string> = {
  static: 'กล้องนิ่ง',
  zoom_in: 'ซูมเข้า',
  zoom_out: 'ซูมออก',
  pan_left: 'แพนไปทางซ้าย',
  pan_right: 'แพนไปทางขวา',
  shake: 'กล้องสั่น',
};
const SLOT_TH: Record<(typeof SLOTS)[number], string> = {
  left: 'ซ้าย',
  center: 'กลาง',
  right: 'ขวา',
};

const list = <K extends string>(values: readonly K[], th: Record<K, string>) =>
  values.map((v) => `- ${v} = ${th[v]}`).join('\n');

/** One line, single spaces, no leading `#` so LLM/user text cannot inject prompt headings. */
function collapse(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*#+\s*/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildScriptPrompt(ctx: {
  series: Series;
  characters: Character[];
  backgrounds: Background[];
  recent: Recent[];
  idea?: string;
}): string {
  const { series, characters, backgrounds, recent, idea } = ctx;
  const parts: string[] = [];
  parts.push('คุณคือคนเขียนบทการ์ตูนตลกสั้นแนวตั้งสำหรับ TikTok/Facebook เขียนบทตอนใหม่ 1 ตอนของซีรีส์ด้านล่าง');
  parts.push(`## ซีรีส์: ${series.name}\n${series.bible}`);
  if (series.styleGuide.trim()) parts.push(`## แนวทางสไตล์\n${series.styleGuide}`);
  parts.push(
    '## ตัวละคร (ใช้ id ตามที่ระบุเท่านั้น)\n' +
      characters.map((c) => `- id: ${c.id} | ชื่อ: ${c.name} | นิสัย: ${c.personality}`).join('\n'),
  );
  const ready = backgrounds.filter((b) => b.status === 'ready');
  parts.push(
    '## ฉากหลัง (ใช้ id ตามที่ระบุเท่านั้น)\n' +
      ready
        .map(
          (b) =>
            `- id: ${b.id} | ชื่อ: ${collapse(b.name)}${b.description ? ` | ลักษณะ: ${collapse(b.description)}` : ''}`,
        )
        .join('\n'),
  );
  const requested = backgrounds.filter((b) => b.status === 'waiting' && b.key);
  const requestedList =
    requested.length > 0
      ? 'ฉากที่เคยขอไว้แล้ว (ยังรอรูป) ถ้าต้องการฉากเหล่านี้ให้ใช้ key เดิม ห้ามคิด key ใหม่ซ้ำ:\n' +
        requested.map((b) => `- new:${b.key} | ${collapse(b.name)}`).join('\n') +
        '\n'
      : '';
  parts.push(
    series.allowNewBackgrounds
      ? '## ฉากหลังใหม่\n' +
          (ready.length > 0
            ? 'ควรใช้ฉากหลังในรายการก่อน แต่ถ้าจำเป็นจริงๆ '
            : 'ในรายการยังไม่มีฉากหลังที่พร้อมใช้ ให้ขอฉากใหม่ได้ ') +
          'ให้ใช้ backgroundId เป็น "new:<key>" (key = ชื่อสั้นภาษาอังกฤษตัวพิมพ์เล็กแบบ slug เช่น "new:night-market") ' +
          'และใส่ฉากนั้นใน newBackgrounds ระดับบนสุดของ JSON เป็น [{ "key": "night-market", "name": "ชื่อฉาก", "description": "คำอธิบายฉากหลังให้ละเอียด (ไม่มีคน ไม่มีตัวหนังสือ)" }]\n' +
          requestedList.trimEnd()
      : '## ฉากหลังใหม่\nใช้ได้เฉพาะฉากหลังในรายการเท่านั้น',
  );
  parts.push(
    '## ค่าที่อนุญาต (ต้องใช้ค่าภาษาอังกฤษตามนี้เท่านั้น)\n' +
      `expression (สีหน้า):\n${list(EXPRESSIONS, EXPRESSION_TH)}\n\n` +
      `action (ท่าทาง):\n${list(ACTIONS, ACTION_TH)}\n\n` +
      `effects (เอฟเฟกต์ ใส่ได้หลายอัน หรือ [] ถ้าไม่มี):\n${list(EFFECTS, EFFECT_TH)}\n\n` +
      `camera (กล้อง):\n${list(CAMERAS, CAMERA_TH)}\n\n` +
      `slot (ตำแหน่งตัวละครในฉาก):\n${list(SLOTS, SLOT_TH)}`,
  );
  parts.push(
    [
      '## กติกา',
      '- มี 2–4 ช็อต และมีบทพูดรวม 6–14 บรรทัด',
      '- ความยาวรวมประมาณ 30–60 วินาที',
      '- บทพูดแต่ละบรรทัดยาวไม่เกิน 60 ตัวอักษรไทย',
      '- บรรทัดแรกต้องเป็นฮุกที่ดึงคนดูทันที',
      '- ตอนท้ายต้องมีมุกตบ (punchline)',
      '- ทุกบรรทัดต้องมี states ของตัวละครทุกตัวที่อยู่ในช็อตนั้นครบ',
      `- เรื่องเล่าบางส่วนเป็นเสียงบรรยาย (kind: "narration") ผู้เล่าคือผู้บรรยายตามที่อธิบายในซีรีส์ เล่าเป็นบุรุษที่หนึ่งว่า "ฉัน" และ speakerId ของบรรทัดบรรยายต้องเป็น "${NARRATOR_ID}" เท่านั้น`,
      '- บทพูดของตัวละคร (kind: "dialogue") ต้องมี speakerId เป็นตัวละครที่อยู่ในช็อตนั้น',
      '- ช็อตที่ไม่มีตัวละครเลย (characters: []) ใช้ได้เฉพาะเมื่อทุกบรรทัดในช็อตเป็นบรรยาย',
      '- ผสมเสียงบรรยายกับบทพูดให้สมดุล โดยมีบทพูดอย่างน้อย 30% ของทุกบรรทัด',
      '- ทุกบรรทัดต้องมี emotion เป็นวลีไทยสั้นๆ บอกอารมณ์การพูด เช่น ตื่นเต้น, สะอื้น, กระซิบ',
      '- หนึ่งช็อตมีตัวละครได้ไม่เกิน 3 ตัว',
      '- เนื้อหาต้องคิดขึ้นใหม่เองทั้งหมด ห้ามลอกเนื้อเรื่อง ตัวละคร หรือมุกจากช่องอื่น',
      '- caption ยาวไม่เกิน 150 ตัวอักษร',
      '- hashtags 3–6 อัน แต่ละอันขึ้นต้นด้วย #',
    ].join('\n'),
  );
  if (recent.length > 0) {
    parts.push(
      '## ตอนก่อนหน้า (ห้ามซ้ำพล็อตและมุกเดิม)\n' +
        recent.map((r) => `- ตอนที่ ${r.number} "${r.title}": ${r.summary}`).join('\n'),
    );
  }
  parts.push(idea?.trim() ? `## ไอเดียของตอนนี้\n${idea.trim()}` : '## ไอเดียของตอนนี้\nไม่มีไอเดียให้ คิดไอเดียใหม่เอง');
  parts.push(
    '## รูปแบบ JSON ที่ต้องตอบ\n' +
      JSON.stringify(
        {
          title: 'ชื่อตอน',
          summary: 'สรุปเรื่องย่อ 1–2 ประโยค',
          caption: 'แคปชันสำหรับโพสต์',
          hashtags: ['#แท็ก1', '#แท็ก2', '#แท็ก3'],
          shots: [
            {
              backgroundId: '<id ฉากหลัง>',
              camera: 'static',
              characters: [{ characterId: '<id ตัวละคร>', slot: 'center', facing: 'right' }],
              lines: [
                {
                  kind: 'dialogue',
                  speakerId: '<id ตัวละคร>',
                  text: 'บทพูด',
                  emotion: 'ตื่นเต้น',
                  states: [{ characterId: '<id ตัวละคร>', expression: 'happy', action: 'idle' }],
                  effects: [],
                },
              ],
            },
          ],
        },
        null,
        2,
      ) +
      `\n(บรรทัดบรรยายใช้ kind: "narration", speakerId: "${NARRATOR_ID}")`,
  );
  parts.push('ตอบเป็น JSON อย่างเดียว ไม่ต้องมีคำอธิบาย');
  return parts.join('\n\n');
}

/** Overwrites every shot/line id with a fresh uuid and drops any LLM-sent audio. */
function freshIds(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const script = structuredClone(raw) as { shots?: unknown };
  if (!Array.isArray(script.shots)) return script;
  for (const shot of script.shots) {
    if (!shot || typeof shot !== 'object') continue;
    const s = shot as { id?: string; lines?: unknown };
    s.id = crypto.randomUUID();
    if (!Array.isArray(s.lines)) continue;
    for (const line of s.lines) {
      if (!line || typeof line !== 'object') continue;
      const l = line as { id?: string; audio?: unknown };
      l.id = crypto.randomUUID();
      delete l.audio;
    }
  }
  return script;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const cleanText = (max: number) =>
  z
    .string()
    .transform(collapse)
    .pipe(z.string().min(1).max(max));
const NewBackgroundsSchema = z
  .array(z.object({ key: z.string().regex(SLUG).max(40), name: cleanText(60), description: cleanText(400) }))
  .default([]);
type NewBackground = z.infer<typeof NewBackgroundsSchema>[number];

/** Replaces every `new:<key>` background id with a library background (reused by key, else a new waiting one). */
export function resolveNewBackgrounds(
  script: Script,
  newBackgrounds: NewBackground[],
  repos: Repos,
  styleGuide: string,
): Script {
  const resolved = new Map<string, string>();
  const out = structuredClone(script);
  for (const shot of out.shots) {
    if (!shot.backgroundId.startsWith('new:')) continue;
    const key = shot.backgroundId.slice('new:'.length);
    let id = resolved.get(key);
    if (!id) {
      const existing = repos.backgrounds.list().find((b) => b.key === key);
      if (existing) id = existing.id;
      else {
        const def = newBackgrounds.find((n) => n.key === key);
        if (!def) throw new Error(`ไม่พบรายละเอียดฉากหลังใหม่ "${key}"`);
        id = repos.backgrounds.create({
          kind: 'image',
          status: 'waiting',
          name: def.name,
          description: def.description,
          key,
          prompt: buildImagePrompt(def.description, styleGuide),
          tags: [],
        }).id;
      }
      resolved.set(key, id);
    }
    shot.backgroundId = id;
  }
  return out;
}

function loadContext(seriesId: string, repos: Repos) {
  const series = repos.series.get(seriesId);
  if (!series) throw new NotFoundError('ไม่พบซีรีส์');
  const characters = series.characterIds
    .map((id) => repos.characters.get(id))
    .filter((c): c is Character => !!c);
  if (characters.length === 0) throw new Error('ซีรีส์นี้ยังไม่มีตัวละคร');
  const allBackgrounds = repos.backgrounds.list();
  const backgrounds = allBackgrounds.filter((b) => b.status === 'ready');
  if (backgrounds.length === 0 && !series.allowNewBackgrounds) {
    throw new Error(
      allBackgrounds.length > 0
        ? 'ฉากหลังในคลังยังรอรูปอยู่ อัปโหลดรูปในหน้า ฉากหลัง ก่อน'
        : 'ยังไม่มีฉากหลัง',
    );
  }
  return { series, characters, backgrounds, allBackgrounds };
}

async function generateScript(
  seriesId: string,
  idea: string | undefined,
  deps: ScriptDeps,
  pastedResponse: string | undefined,
  excludeNumber?: number,
): Promise<Script> {
  const { repos, llm } = deps;
  const { series, characters, backgrounds, allBackgrounds } = loadContext(seriesId, repos);
  const recent = repos.episodes
    .recentSummaries(seriesId, 11)
    .filter((r) => r.number !== excludeNumber)
    .slice(0, 10);
  const prompt = buildScriptPrompt({ series, characters, backgrounds: allBackgrounds, recent, idea });
  const scriptSchema = makeScriptSchema({
    characterIds: characters.map((c) => c.id),
    backgroundIds: backgrounds.map((b) => b.id),
    allowNewBackgrounds: series.allowNewBackgrounds,
  });
  // The LLM answer is the script plus an optional top-level `newBackgrounds`, which is not part of Script.
  const schema = z.unknown().transform((raw, ctx) => {
    const parsed = scriptSchema.safeParse(freshIds(raw));
    if (!parsed.success) {
      parsed.error.issues.forEach((i) => ctx.addIssue(i));
      return z.NEVER;
    }
    const rawNew = (raw as { newBackgrounds?: unknown } | null)?.newBackgrounds;
    const nb = NewBackgroundsSchema.safeParse(rawNew);
    if (!nb.success) {
      nb.error.issues.forEach((i) => ctx.addIssue({ ...i, path: ['newBackgrounds', ...i.path] }));
      return z.NEVER;
    }
    const known = new Set(nb.data.map((n) => n.key));
    parsed.data.shots.forEach((shot, si) => {
      if (shot.backgroundId.startsWith('new:') && !SLUG.test(shot.backgroundId.slice(4))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shots', si, 'backgroundId'],
          message: `invalid new background key in "${shot.backgroundId}" (use lowercase a-z, 0-9 and hyphens)`,
        });
        return;
      }
      if (shot.backgroundId.startsWith('new:') && !known.has(shot.backgroundId.slice(4))) {
        const key = shot.backgroundId.slice(4);
        const exists = repos.backgrounds.list().some((b) => b.key === key);
        if (!exists)
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['shots', si, 'backgroundId'],
            message: `"${shot.backgroundId}" is missing from newBackgrounds`,
          });
      }
    });
    return { script: parsed.data, newBackgrounds: nb.data };
  });
  const result = await generateValidated(llm, { prompt, pastedResponse }, schema);
  return resolveNewBackgrounds(result.script, result.newBackgrounds, repos, series.styleGuide);
}

export async function draftEpisode(
  seriesId: string,
  idea: string | undefined,
  deps: ScriptDeps,
  pastedResponse?: string,
): Promise<Episode> {
  const script = await generateScript(seriesId, idea, deps, pastedResponse);
  return deps.repos.episodes.create({
    seriesId,
    idea: idea?.trim() ? idea : script.title,
    script,
    status: 'draft',
  });
}

const localDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export async function draftToday(seriesId: string, deps: ScriptDeps): Promise<Episode[]> {
  const today = localDate((deps.now ?? (() => new Date()))());
  const existing = deps.repos.episodes.list({ seriesId, createdOn: today }).length;
  const missing = Math.max(0, deps.repos.settings.get().episodesPerDay - existing);
  const created: Episode[] = [];
  for (let i = 0; i < missing; i++) created.push(await draftEpisode(seriesId, undefined, deps));
  return created;
}

export async function rewriteEpisode(
  episodeId: string,
  idea: string | undefined,
  deps: ScriptDeps,
  pastedResponse?: string,
): Promise<Episode> {
  const episode = deps.repos.episodes.get(episodeId);
  if (!episode) throw new NotFoundError('ไม่พบตอนนี้');
  const script = await generateScript(episode.seriesId, idea, deps, pastedResponse, episode.number);
  // The LLM call is slow: a render may have been queued meanwhile; never replace a script it is using.
  const latest = deps.repos.episodes.get(episodeId);
  if (!latest) throw new NotFoundError('ไม่พบตอนนี้');
  if (latest.status === 'rendering') throw new EpisodeRenderingError();
  return deps.repos.episodes.update(episodeId, {
    script,
    idea: idea?.trim() ? idea : script.title,
    status: 'draft',
    renderFile: undefined,
  });
}

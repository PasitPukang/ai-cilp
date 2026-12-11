import { z } from 'zod';
import {
  ACTIONS,
  AZURE_THAI_VOICES,
  CAMERAS,
  EFFECTS,
  EXPRESSIONS,
  LINE_KINDS,
  NARRATOR_ID,
  SLOTS,
  type Expression,
} from './registries';
import { BONES, OPTIONAL_BONES } from './skeleton';

const ExpressionSchema = z.enum(EXPRESSIONS);
const ActionSchema = z.enum(ACTIONS);
const EffectSchema = z.enum(EFFECTS);
const CameraSchema = z.enum(CAMERAS);
const SlotSchema = z.enum(SLOTS);

// ---- Script ----

export const LineAudioSchema = z.object({
  file: z.string(),
  durationMs: z.number(),
  mouth: z.array(z.number()),
  hash: z.string(),
  provider: z.enum(['azure', 'gemini']).default('azure'),
  fallback: z.boolean().default(false),
});

export const LineSchema = z.object({
  id: z.string(),
  speakerId: z.string(),
  kind: z.enum(LINE_KINDS).default('dialogue'),
  emotion: z.string().max(60).default(''),
  text: z.string(),
  reading: z.string().optional(),
  states: z.array(
    z.object({
      characterId: z.string(),
      expression: ExpressionSchema,
      action: ActionSchema,
    }),
  ),
  effects: z.array(EffectSchema),
  audio: LineAudioSchema.optional(),
});
export type Line = z.infer<typeof LineSchema>;

export const ShotSchema = z.object({
  id: z.string(),
  backgroundId: z.string(),
  camera: CameraSchema,
  characters: z
    .array(
      z.object({
        characterId: z.string(),
        slot: SlotSchema,
        facing: z.enum(['left', 'right']),
      }),
    )
    .min(0)
    .max(3),
  lines: z.array(LineSchema).min(1),
});
export type Shot = z.infer<typeof ShotSchema>;

export const ScriptSchema = z.object({
  title: z.string(),
  summary: z.string(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  shots: z.array(ShotSchema).min(1),
});
export type Script = z.infer<typeof ScriptSchema>;

export function makeScriptSchema(ctx: {
  characterIds: string[];
  backgroundIds: string[];
  allowNewBackgrounds?: boolean;
}) {
  const characterIds = new Set(ctx.characterIds);
  const backgroundIds = new Set(ctx.backgroundIds);
  return ScriptSchema.superRefine((script, issue) => {
    script.shots.forEach((shot, si) => {
      const isNewBackground = ctx.allowNewBackgrounds === true && /^new:.+/.test(shot.backgroundId);
      if (!backgroundIds.has(shot.backgroundId) && !isNewBackground) {
        issue.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shots', si, 'backgroundId'],
          message: `unknown backgroundId "${shot.backgroundId}"`,
        });
      }
      const inShot = new Set(shot.characters.map((c) => c.characterId));
      shot.characters.forEach((c, ci) => {
        if (!characterIds.has(c.characterId)) {
          issue.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['shots', si, 'characters', ci, 'characterId'],
            message: `unknown characterId "${c.characterId}"`,
          });
        }
      });
      shot.lines.forEach((l, li) => {
        const speakerPath = ['shots', si, 'lines', li, 'speakerId'];
        if (l.kind === 'narration') {
          if (l.speakerId !== NARRATOR_ID) {
            issue.addIssue({
              code: z.ZodIssueCode.custom,
              path: speakerPath,
              message: `narration line must have speakerId "${NARRATOR_ID}", got "${l.speakerId}"`,
            });
          }
        } else if (shot.characters.length === 0) {
          issue.addIssue({
            code: z.ZodIssueCode.custom,
            path: speakerPath,
            message: 'a shot with 0 characters may only contain narration lines',
          });
        } else if (!characterIds.has(l.speakerId)) {
          issue.addIssue({
            code: z.ZodIssueCode.custom,
            path: speakerPath,
            message: `unknown speakerId "${l.speakerId}"`,
          });
        } else if (!inShot.has(l.speakerId)) {
          issue.addIssue({
            code: z.ZodIssueCode.custom,
            path: speakerPath,
            message: `speaker "${l.speakerId}" is not in this shot's characters`,
          });
        }
        l.states.forEach((st, sti) => {
          if (!characterIds.has(st.characterId)) {
            issue.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['shots', si, 'lines', li, 'states', sti, 'characterId'],
              message: `unknown characterId "${st.characterId}"`,
            });
          } else if (!inShot.has(st.characterId)) {
            issue.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['shots', si, 'lines', li, 'states', sti, 'characterId'],
              message: `state character "${st.characterId}" is not in this shot's characters`,
            });
          }
        });
      });
    });
  });
}

// ---- Character ----

const PointSchema = z.tuple([z.number(), z.number()]);
const BonePartSchema = z.object({ pivot: PointSchema, z: z.number(), svg: z.string() });

const perExpression = () =>
  z.object(Object.fromEntries(EXPRESSIONS.map((e) => [e, z.string()])) as Record<Expression, z.ZodString>);

const boneShape = {
  ...Object.fromEntries(BONES.map((b) => [b, BonePartSchema])),
  ...Object.fromEntries(OPTIONAL_BONES.map((b) => [b, BonePartSchema.optional()])),
} as Record<(typeof BONES)[number], typeof BonePartSchema> &
  Record<(typeof OPTIONAL_BONES)[number], z.ZodOptional<typeof BonePartSchema>>;

export const CharacterRigSchema = z.object({
  canvas: z.object({ width: z.literal(400), height: z.literal(800) }),
  bones: z.object(boneShape),
  face: z.object({
    anchor: PointSchema,
    eyes: perExpression(),
    brows: perExpression(),
    mouths: z.tuple([z.string(), z.string(), z.string(), z.string(), z.string(), z.string()]),
    tongue: z.string().optional(),
  }),
});
export type CharacterRig = z.infer<typeof CharacterRigSchema>;

export const CharacterVoiceSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('azure'),
    voiceName: z.enum(AZURE_THAI_VOICES),
    pitchPct: z.number().min(-50).max(50),
    ratePct: z.number().min(-50).max(50),
  }),
  z.object({
    provider: z.literal('gemini'),
    voiceName: z.string().min(1),
    stylePrompt: z.string().max(200).default(''),
  }),
]);
export type CharacterVoice = z.infer<typeof CharacterVoiceSchema>;

export const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  personality: z.string(),
  rig: CharacterRigSchema,
  voice: CharacterVoiceSchema,
  locked: z.boolean(),
  createdAt: z.string(),
});
export type Character = z.infer<typeof CharacterSchema>;

// ---- Background ----

export const BackgroundSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    tags: z.array(z.string()),
    kind: z.enum(['svg', 'image']),
    /** svg layers use viewBox 0 0 1300 1920 (wider than the frame for panning) */
    layers: z.object({ far: z.string(), mid: z.string(), near: z.string() }).optional(),
    imageFile: z.string().optional(),
    status: z.enum(['ready', 'waiting']).default('ready'),
    description: z.string().default(''),
    prompt: z.string().default(''),
    key: z.string().optional(),
  })
  .refine((b) => !(b.kind === 'image' && b.status === 'ready' && !b.imageFile), {
    path: ['imageFile'],
    message: 'ready image background requires imageFile',
  });
export type Background = z.infer<typeof BackgroundSchema>;

// ---- Series / Episode ----

export const SeriesSchema = z.object({
  id: z.string(),
  name: z.string(),
  bible: z.string(),
  styleGuide: z.string(),
  characterIds: z.array(z.string()),
  captionTemplate: z.string(),
  subtitleStyle: z
    .object({
      fontSize: z.number(),
      topPx: z.number(),
      position: z.enum(['top', 'bottom']).default('top'),
    })
    .default({ fontSize: 84, topPx: 260, position: 'top' }),
  narrator: z
    .object({ characterId: z.string().optional(), voice: CharacterVoiceSchema.optional() })
    .default({}),
  allowNewBackgrounds: z.boolean().default(false),
});
export type Series = z.infer<typeof SeriesSchema>;

export const EPISODE_STATUSES = ['draft', 'edited', 'rendering', 'done', 'posted'] as const;
export const EpisodeStatusSchema = z.enum(EPISODE_STATUSES);
export type EpisodeStatus = z.infer<typeof EpisodeStatusSchema>;

export const EpisodeSchema = z.object({
  id: z.string(),
  seriesId: z.string(),
  number: z.number(),
  idea: z.string(),
  status: EpisodeStatusSchema,
  script: ScriptSchema,
  renderFile: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Episode = z.infer<typeof EpisodeSchema>;

// ---- Settings ----

export const SettingsSchema = z.object({
  episodesPerDay: z.number().default(2),
  llmProvider: z.enum(['claude-cli', 'claude-api', 'gemini', 'paste']).default('claude-cli'),
  llmFallback: z.enum(['none', 'gemini']).default('none'),
  claudeApiKey: z.string().optional(),
  claudeModel: z.string().default('claude-sonnet-5-5'),
  geminiApiKey: z.string().optional(),
  geminiModel: z.string().default('gemini-flash-latest'),
  azureKey: z.string().optional(),
  azureRegion: z.string().default('southeastasia'),
  renderSafeMode: z.boolean().default(true),
  renderAfterHour: z.number().nullable().default(null),
  ttsModel: z.string().default('gemini-3.8-flash-tts'),
  voiceFallback: z.enum(['none', 'azure']).default('azure'),
  schemaVersion: z.number().default(1),
});
export type Settings = z.infer<typeof SettingsSchema>;

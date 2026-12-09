import { describe, it, expect } from 'vitest';
import {
  BONES,
  EXPRESSIONS,
  SKELETON_PARENT,
  CharacterRigSchema,
  ScriptSchema,
  SettingsSchema,
  makeScriptSchema,
  type Bone,
} from '../src/index';

const line = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  speakerId: 'c1',
  text: 'สวัสดี',
  states: [{ characterId: 'c1', expression: 'happy', action: 'wave' }],
  effects: [],
  ...over,
});

const shot = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  backgroundId: 'b1',
  camera: 'static',
  characters: [{ characterId: 'c1', slot: 'center', facing: 'right' }],
  lines: [line()],
  ...over,
});

const script = (over: Record<string, unknown> = {}) => ({
  title: 'เรื่อง',
  summary: 'สรุป',
  caption: 'แคปชัน',
  hashtags: ['#a'],
  shots: [shot()],
  ...over,
});

const ctx = { characterIds: ['c1', 'c2'], backgroundIds: ['b1'] };

const rig = () => {
  const bones: Record<string, unknown> = {};
  for (const b of BONES) bones[b] = { pivot: [0, 0], z: 0, svg: '<g/>' };
  const byExpr = Object.fromEntries(EXPRESSIONS.map((e) => [e, '<g/>']));
  return {
    canvas: { width: 400, height: 800 },
    bones,
    face: {
      anchor: [200, 100],
      eyes: byExpr,
      brows: byExpr,
      mouths: ['<g/>', '<g/>', '<g/>', '<g/>', '<g/>', '<g/>'],
    },
  };
};

describe('ScriptSchema', () => {
  it('accepts a minimal valid script', () => {
    expect(ScriptSchema.safeParse(script()).success).toBe(true);
  });

  it("rejects unknown expression 'furious'", () => {
    const bad = script({
      shots: [shot({ lines: [line({ states: [{ characterId: 'c1', expression: 'furious', action: 'idle' }] })] })],
    });
    expect(ScriptSchema.safeParse(bad).success).toBe(false);
  });
});

describe('makeScriptSchema', () => {
  const schema = makeScriptSchema(ctx);

  it('accepts a script consistent with the context', () => {
    expect(schema.safeParse(script()).success).toBe(true);
  });

  it('rejects speakerId not in characterIds', () => {
    const bad = script({
      shots: [
        shot({
          characters: [{ characterId: 'zzz', slot: 'center', facing: 'left' }],
          lines: [line({ speakerId: 'zzz', states: [{ characterId: 'zzz', expression: 'normal', action: 'idle' }] })],
        }),
      ],
    });
    expect(schema.safeParse(bad).success).toBe(false);
  });

  it('rejects backgroundId not in backgroundIds', () => {
    expect(schema.safeParse(script({ shots: [shot({ backgroundId: 'nope' })] })).success).toBe(false);
  });

  it("rejects a line whose speaker is not in the shot's characters", () => {
    const bad = script({ shots: [shot({ lines: [line({ speakerId: 'c2' })] })] });
    expect(schema.safeParse(bad).success).toBe(false);
  });

  it("rejects a state whose characterId is not in the shot's characters", () => {
    const bad = script({
      shots: [shot({ lines: [line({ states: [{ characterId: 'c2', expression: 'happy', action: 'idle' }] })] })],
    });
    expect(schema.safeParse(bad).success).toBe(false);
  });
});

describe('CharacterRigSchema', () => {
  it('accepts a complete rig', () => {
    expect(CharacterRigSchema.safeParse(rig()).success).toBe(true);
  });

  it("rejects a rig missing bone 'hand_l'", () => {
    const r = rig();
    delete (r.bones as Record<string, unknown>).hand_l;
    expect(CharacterRigSchema.safeParse(r).success).toBe(false);
  });

  it('rejects mouths length 5', () => {
    const r = rig();
    r.face.mouths = ['<g/>', '<g/>', '<g/>', '<g/>', '<g/>'];
    expect(CharacterRigSchema.safeParse(r).success).toBe(false);
  });

  it('rejects face.eyes missing an expression', () => {
    const r = rig();
    delete (r.face.eyes as Record<string, unknown>).crying;
    expect(CharacterRigSchema.safeParse(r).success).toBe(false);
  });
});

describe('SKELETON_PARENT', () => {
  it('has no cycles and every bone reaches torso', () => {
    for (const bone of Object.keys(SKELETON_PARENT) as Bone[]) {
      const seen = new Set<Bone>();
      let cur: Bone | null = bone;
      while (cur !== null && cur !== 'torso') {
        expect(seen.has(cur)).toBe(false);
        seen.add(cur);
        cur = SKELETON_PARENT[cur];
      }
      expect(cur).toBe('torso');
    }
  });
});

describe('SettingsSchema', () => {
  it('parse({}) yields defaults', () => {
    const s = SettingsSchema.parse({});
    expect(s.episodesPerDay).toBe(2);
    expect(s.llmProvider).toBe('claude-cli');
    expect(s.llmFallback).toBe('none');
    expect(s.claudeModel).toBe('claude-sonnet-5-5');
    expect(s.geminiModel).toBe('gemini-flash-latest');
    expect(s.azureRegion).toBe('southeastasia');
    expect(s.renderSafeMode).toBe(true);
    expect(s.renderAfterHour).toBeNull();
  });
});

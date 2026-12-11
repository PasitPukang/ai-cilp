import { describe, it, expect } from 'vitest';
import {
  BackgroundSchema,
  CharacterVoiceSchema,
  EpisodeSchema,
  SeriesSchema,
  SettingsSchema,
  makeScriptSchema,
  audioHash,
  NARRATOR_ID,
  type CharacterVoice,
  type Line,
} from '../src/index';
import fixture from './fixtures/phase1-episode.json';

const line = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  speakerId: 'c1',
  text: 'สวัสดี',
  states: [],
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
const script = (shots: unknown[]) => ({ title: 't', summary: 's', caption: 'c', hashtags: [], shots });
const ctx = { characterIds: ['c1', 'c2'], backgroundIds: ['b1'] };
const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.message);

describe('Phase 1 compatibility', () => {
  it('parses a Phase 1 episode fixture with defaults', () => {
    const ep = EpisodeSchema.parse(fixture);
    for (const s of ep.script.shots) {
      for (const l of s.lines) {
        expect(l.kind).toBe('dialogue');
        expect(l.emotion).toBe('');
      }
    }
    expect(ep.script.shots[0]!.lines[1]!.audio).toMatchObject({ provider: 'azure', fallback: false });
    const again = EpisodeSchema.parse(JSON.parse(JSON.stringify(ep)));
    expect(again).toEqual(ep);
  });

  it('old azure character voice still parses', () => {
    const v = CharacterVoiceSchema.parse({
      provider: 'azure',
      voiceName: 'th-TH-NiwatNeural',
      pitchPct: 0,
      ratePct: 0,
    });
    expect(v.provider).toBe('azure');
  });

  it("gemini voice parses with default stylePrompt ''", () => {
    const v = CharacterVoiceSchema.parse({ provider: 'gemini', voiceName: 'Kore' });
    expect(v).toEqual({ provider: 'gemini', voiceName: 'Kore', stylePrompt: '' });
  });

  it('old series and settings rows get new defaults', () => {
    const series = SeriesSchema.parse({
      id: 's',
      name: 'n',
      bible: '',
      styleGuide: '',
      characterIds: [],
      captionTemplate: '',
    });
    expect(series.narrator).toEqual({});
    expect(series.allowNewBackgrounds).toBe(false);
    expect(series.subtitleStyle.position).toBe('top');
    const settings = SettingsSchema.parse({});
    expect(settings).toMatchObject({ ttsModel: 'gemini-3.8-flash-tts', voiceFallback: 'azure', schemaVersion: 1 });
  });
});

describe('makeScriptSchema v2 rules', () => {
  const schema = makeScriptSchema(ctx);

  it('rejects narration with a character speakerId', () => {
    const r = schema.safeParse(script([shot({ lines: [line({ kind: 'narration', speakerId: 'c1' })] })]));
    expect(r.success).toBe(false);
    expect(messages(r).join('|')).toContain(NARRATOR_ID);
  });

  it('rejects dialogue speaker not in shot', () => {
    const r = schema.safeParse(script([shot({ lines: [line({ speakerId: 'c2' })] })]));
    expect(messages(r).join('|')).toContain("is not in this shot's characters");
  });

  it('rejects 0-character shot with dialogue', () => {
    const r = schema.safeParse(script([shot({ characters: [], lines: [line()] })]));
    expect(r.success).toBe(false);
    expect(messages(r).join('|')).toContain('0 characters');
  });

  it('accepts 0-character all-narration shot', () => {
    const r = schema.safeParse(
      script([shot({ characters: [], lines: [line({ kind: 'narration', speakerId: NARRATOR_ID })] })]),
    );
    expect(r.success).toBe(true);
  });

  it('rejects new:<key> background unless allowNewBackgrounds', () => {
    const s = script([shot({ backgroundId: 'new:cafe' })]);
    const r = schema.safeParse(s);
    expect(r.success).toBe(false);
    expect(messages(r).join('|')).toContain('new:cafe');
    expect(makeScriptSchema({ ...ctx, allowNewBackgrounds: true }).safeParse(s).success).toBe(true);
  });
});

describe('BackgroundSchema v2', () => {
  const base = { id: 'b', name: 'n', tags: [], kind: 'image' as const };
  it('waiting image background needs no imageFile; ready image background does', () => {
    expect(BackgroundSchema.safeParse({ ...base, status: 'waiting' }).success).toBe(true);
    const ready = BackgroundSchema.safeParse({ ...base, status: 'ready' });
    expect(ready.success).toBe(false);
    expect(BackgroundSchema.safeParse({ ...base, status: 'ready', imageFile: 'a.png' }).success).toBe(true);
    expect(BackgroundSchema.parse({ ...base, imageFile: 'a.png' }).status).toBe('ready');
  });
});

describe('audioHash v2', () => {
  const l = (over: Partial<Line> = {}) => LineParse(over);
  function LineParse(over: Partial<Line>): Line {
    return { id: 'l', speakerId: 'c1', text: 'สวัสดี', kind: 'dialogue', emotion: '', states: [], effects: [], ...over };
  }
  const azure: CharacterVoice = { provider: 'azure', voiceName: 'th-TH-NiwatNeural', pitchPct: 0, ratePct: 0 };
  const gemini: CharacterVoice = { provider: 'gemini', voiceName: 'Kore', stylePrompt: '' };

  it('differs when emotion differs', () => {
    expect(audioHash(l({ emotion: 'ดีใจ' }), gemini, 'm')).not.toBe(audioHash(l(), gemini, 'm'));
    expect(audioHash(l({ emotion: 'ดีใจ' }), azure)).not.toBe(audioHash(l(), azure));
  });
  it('differs between models for gemini voices', () => {
    expect(audioHash(l(), gemini, 'model-a')).not.toBe(audioHash(l(), gemini, 'model-b'));
  });
  it('azure ignores model', () => {
    expect(audioHash(l(), azure, 'model-a')).toBe(audioHash(l(), azure, 'model-b'));
  });
});

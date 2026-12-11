import { describe, expect, it } from 'vitest';
import { ScriptSchema, type Line, type Script } from '../src/schemas';
import { FPS } from '../src/registries';
import { LINE_GAP_MS, buildTimeline, estimateDurationMs } from '../src/timeline';

const audio = (durationMs: number) => ({ file: `a${durationMs}.wav`, durationMs, mouth: [0.1, 0.5], hash: `h${durationMs}`, provider: 'azure' as const, fallback: false });

const line = (id: string, over: Partial<Line> = {}): Line => ({
  id,
  speakerId: 'c1',
  kind: 'dialogue',
  emotion: '',
  text: 'สวัสดี',
  states: [{ characterId: 'c1', expression: 'happy', action: 'idle' }],
  effects: [],
  ...over,
});

const shot = (id: string, lines: Line[]) => ({
  id,
  backgroundId: 'b1',
  camera: 'static' as const,
  characters: [{ characterId: 'c1', slot: 'center' as const, facing: 'right' as const }],
  lines,
});

const script = (shots: ReturnType<typeof shot>[]): Script => {
  const parsed = ScriptSchema.parse({ title: 'เรื่อง', summary: 'สรุป', caption: 'แคปชัน', hashtags: [], shots });
  return parsed;
};

describe('estimateDurationMs', () => {
  it('has a 1200ms floor for short text', () => {
    expect(estimateDurationMs('ก')).toBe(1200);
  });

  it('scales by grapheme count at 90ms each beyond the floor', () => {
    expect(estimateDurationMs('ก'.repeat(30))).toBe(2700);
  });
});

describe('buildTimeline', () => {
  it('places two shots and three audio lines in absolute frames', () => {
    const s = script([
      shot('s0', [
        line('l0', { audio: audio(1000) }),
        line('l1', { audio: audio(2000) }),
      ]),
      shot('s1', [line('l2', { audio: audio(500) })]),
    ]);

    const t = buildTimeline(s);

    expect(LINE_GAP_MS).toBe(250);
    expect(t.shots[0].lines.map((l) => l.durationInFrames)).toEqual([38, 68]);
    expect(t.shots[0].lines.map((l) => l.from)).toEqual([0, 38]);
    expect(t.shots[0].durationInFrames).toBe(106);
    expect(t.shots[1].from).toBe(106);
    expect(t.shots[1].lines[0].durationInFrames).toBe(23);
    expect(t.shots[1].lines[0].from).toBe(106);
    expect(t.durationInFrames).toBe(129);
  });

  it('reports audioFrames as the audio part only, excluding the gap', () => {
    const s = script([shot('s0', [line('l0', { audio: audio(1000) })])]);
    const [l] = buildTimeline(s).shots[0].lines;
    expect(l.audioFrames).toBe(30);
    expect(l.durationInFrames).toBe(38);
  });

  it('uses estimateDurationMs(text) when a line has no audio', () => {
    const text = 'ก'.repeat(30);
    const s = script([shot('s0', [line('l0', { text })])]);
    const [l] = buildTimeline(s).shots[0].lines;
    const expectedMs = estimateDurationMs(text);
    expect(l.audioFrames).toBe(Math.ceil((expectedMs * FPS) / 1000));
    expect(l.durationInFrames).toBe(Math.ceil(((expectedMs + LINE_GAP_MS) * FPS) / 1000));
  });

  it('estimates from reading when present instead of text', () => {
    const s = script([shot('s0', [line('l0', { text: 'ก', reading: 'ก'.repeat(30) })])]);
    const [l] = buildTimeline(s).shots[0].lines;
    expect(l.audioFrames).toBe(81);
  });
});

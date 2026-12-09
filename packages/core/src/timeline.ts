import type { Script } from './schemas';
import { FPS } from './registries';
import { graphemeLength } from './subtitles';

export const LINE_GAP_MS = 250;

const MIN_LINE_MS = 1200;
const MS_PER_GRAPHEME = 90;

export function estimateDurationMs(text: string): number {
  return Math.max(MIN_LINE_MS, graphemeLength(text) * MS_PER_GRAPHEME);
}

export type TimelineLine = {
  lineIndex: number;
  from: number;
  durationInFrames: number;
  audioFrames: number;
};

export type TimelineShot = {
  shotIndex: number;
  from: number;
  durationInFrames: number;
  lines: TimelineLine[];
};

export type Timeline = {
  durationInFrames: number;
  shots: TimelineShot[];
};

export function buildTimeline(script: Script, fps = FPS): Timeline {
  const toFrames = (ms: number) => Math.ceil((ms * fps) / 1000);
  let shotFrom = 0;

  const shots = script.shots.map((shot, shotIndex) => {
    let lineFrom = shotFrom;
    const lines = shot.lines.map((line, lineIndex) => {
      const speechMs = line.audio?.durationMs ?? estimateDurationMs(line.reading ?? line.text);
      const durationInFrames = toFrames(speechMs + LINE_GAP_MS);
      const timelineLine = {
        lineIndex,
        from: lineFrom,
        durationInFrames,
        audioFrames: toFrames(speechMs),
      };
      lineFrom += durationInFrames;
      return timelineLine;
    });

    const timelineShot = {
      shotIndex,
      from: shotFrom,
      durationInFrames: lineFrom - shotFrom,
      lines,
    };
    shotFrom = lineFrom;
    return timelineShot;
  });

  return { durationInFrames: shotFrom, shots };
}

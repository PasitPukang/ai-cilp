import React from 'react';
import { Audio, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  FPS,
  SLOT_X,
  VIDEO,
  buildTimeline,
  estimateDurationMs,
  type Action,
  type Background as BackgroundData,
  type Character,
  type Expression,
  type Script,
  type Series,
} from '@clip/core';
import { actionPose } from './actions';
import { breathe, isBlinking, talkBounce } from './autoMotion';
import { Background } from './Background';
import { cameraTransform } from './camera';
import { CharacterView } from './CharacterView';
import { Effects } from './Effects';
import { combinePoses } from './pose';
import { Subtitles, useKanitFont } from './Subtitles';

export type EpisodeRenderProps = {
  script: Script;
  characters: Record<string, Character>;
  backgrounds: Record<string, BackgroundData>;
  assetBaseUrl: string;
  subtitleStyle: Series['subtitleStyle'];
};

export function calculateEpisodeMetadata(props: Pick<EpisodeRenderProps, 'script'>) {
  return {
    durationInFrames: buildTimeline(props.script, FPS).durationInFrames,
    fps: FPS,
    width: VIDEO.width,
    height: VIDEO.height,
  };
}

export type CharacterState = { expression: Expression; action: Action };

/**
 * State of a character at a line: the latest explicit state in this shot at or before the line,
 * otherwise normal/idle. (Carry-over is per shot; each shot starts fresh.)
 */
export function stateAt(script: Script, shotIndex: number, lineIndex: number, characterId: string): CharacterState {
  const lines = script.shots[shotIndex]?.lines ?? [];
  for (let i = Math.min(lineIndex, lines.length - 1); i >= 0; i--) {
    const st = lines[i].states.find((s) => s.characterId === characterId);
    if (st) return { expression: st.expression, action: st.action };
  }
  return { expression: 'normal', action: 'idle' };
}

const FOOT_Y = 1750;
const CHAR_HEIGHT = 1100;
const CHAR_WIDTH = CHAR_HEIGHT / 2;
/** Shake moves the frame by up to 8px; scale up a little so no edge shows. */
const SHAKE_OVERSCAN = 1.02;
const MOUTH_FALLBACK = [0, 2, 4, 2];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function mouthAt(line: Script['shots'][number]['lines'][number], frameInLine: number, audioFrames: number): number {
  if (frameInLine < 0 || frameInLine >= audioFrames) return 0;
  if (line.audio) return line.audio.mouth[frameInLine] ?? 0;
  return MOUTH_FALLBACK[Math.floor(frameInLine / 3) % MOUTH_FALLBACK.length];
}

/** Narration never moves a mouth; dialogue moves the speaker's. */
export function isSpeaking(line: Script['shots'][number]['lines'][number], characterId: string): boolean {
  return line.kind !== 'narration' && line.speakerId === characterId;
}

type ShotViewProps = EpisodeRenderProps & { shotIndex: number };

const ShotView: React.FC<ShotViewProps> = ({ script, characters, backgrounds, assetBaseUrl, shotIndex }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const shot = script.shots[shotIndex];
  const tShot = buildTimeline(script, fps).shots[shotIndex];
  const cam = cameraTransform(shot.camera, frame / Math.max(1, tShot.durationInFrames - 1), frame);

  // current line = last line that has started (relative to the shot)
  let lineIndex = 0;
  tShot.lines.forEach((l, i) => {
    if (frame >= l.from - tShot.from) lineIndex = i;
  });
  const tLine = tShot.lines[lineIndex];
  const line = shot.lines[lineIndex];
  const frameInLine = frame - (tLine.from - tShot.from);

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, transform: `translate(0px, ${cam.y}px) scale(${cam.scale * (shot.camera === 'shake' ? SHAKE_OVERSCAN : 1)})`, transformOrigin: '50% 50%' }}>
        <Background background={backgrounds[shot.backgroundId]} assetBaseUrl={assetBaseUrl} cameraX={cam.x} />
        <div style={{ position: 'absolute', inset: 0, transform: `translateX(${cam.x}px)` }}>
          {shot.characters.map((placed) => {
            const character = characters[placed.characterId];
            if (!character) return null;
            const slotX = SLOT_X[placed.slot];
            const explicit = line.states.some((s) => s.characterId === placed.characterId);
            const state = stateAt(script, shotIndex, lineIndex, placed.characterId);
            // A carried-over one-shot action has finished: stay off-screen after walk_out, otherwise idle.
            const action: Action = explicit || state.action === 'walk_out' ? state.action : 'idle';
            const aFrame = explicit ? frameInLine : tLine.durationInFrames;
            const speaking = isSpeaking(line, placed.characterId);
            const mouth = speaking ? mouthAt(line, frameInLine, tLine.audioFrames) : 0;
            const pose = combinePoses(
              actionPose(action, { frame: aFrame, durationInFrames: tLine.durationInFrames, fps }, slotX),
              breathe(frame),
              talkBounce(frame, mouth),
            );
            return (
              <div
                key={placed.characterId}
                style={{ position: 'absolute', left: slotX - CHAR_WIDTH / 2, top: FOOT_Y - CHAR_HEIGHT, width: CHAR_WIDTH, height: CHAR_HEIGHT }}
              >
                <CharacterView
                  rig={character.rig}
                  pose={pose}
                  expression={state.expression}
                  mouth={mouth}
                  blinking={isBlinking(frame, hashString(placed.characterId))}
                  facing={placed.facing}
                  height={CHAR_HEIGHT}
                />
              </div>
            );
          })}
          {tShot.lines.map((tl, i) => {
            const placed = shot.lines[i].kind === 'narration' ? undefined : shot.characters.find((c) => c.characterId === shot.lines[i].speakerId);
            const effects = shot.lines[i].effects;
            if (!placed || effects.length === 0) return null;
            const unit = CHAR_HEIGHT / 800;
            return (
              <Sequence key={i} from={tl.from - tShot.from} durationInFrames={tl.durationInFrames} layout="none">
                <Effects effects={effects} x={SLOT_X[placed.slot]} y={FOOT_Y - CHAR_HEIGHT + 250 * unit} radius={88 * unit} />
              </Sequence>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const Episode: React.FC<EpisodeRenderProps> = (props) => {
  useKanitFont();
  const { script, assetBaseUrl, subtitleStyle } = props;
  const timeline = buildTimeline(script, FPS);
  return (
    <div style={{ position: 'absolute', inset: 0, backgroundColor: '#000' }}>
      {timeline.shots.map((tShot) => (
        <Sequence key={tShot.shotIndex} from={tShot.from} durationInFrames={tShot.durationInFrames}>
          <ShotView {...props} shotIndex={tShot.shotIndex} />
          {tShot.lines.map((tLine) => {
            const line = script.shots[tShot.shotIndex].lines[tLine.lineIndex];
            const speechMs = line.audio?.durationMs ?? estimateDurationMs(line.reading ?? line.text);
            return (
              <Sequence key={tLine.lineIndex} from={tLine.from - tShot.from} durationInFrames={tLine.durationInFrames}>
                {line.audio ? <Audio src={`${assetBaseUrl}/files/audio/${line.audio.file}`} /> : null}
                <Subtitles text={line.text} durationMs={speechMs} fontSize={subtitleStyle.fontSize} topPx={subtitleStyle.topPx} position={subtitleStyle.position} />
              </Sequence>
            );
          })}
        </Sequence>
      ))}
    </div>
  );
};

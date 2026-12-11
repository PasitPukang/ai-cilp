import { useDeferredValue, useMemo } from 'react';
import { Player } from '@remotion/player';
import { isAudioFresh, type Background, type Character, type Script, type Series } from '@clip/core';
import { Episode, calculateEpisodeMetadata, type EpisodeRenderProps } from '@clip/video';
import { Button } from './Button';

type Props = {
  script: Script;
  characters: Record<string, Character>;
  backgrounds: Record<string, Background>;
  subtitleStyle: Series['subtitleStyle'];
  ttsModel: string;
  readOnly: boolean;
  generatingAudio: boolean;
  onGenerateAudio: () => void;
};

/** Old audio would play the old words: the preview uses only fresh audio and estimates the rest. */
function freshAudioOnly(script: Script, characters: Record<string, Character>, ttsModel: string): Script {
  return {
    ...script,
    shots: script.shots.map((shot) => ({
      ...shot,
      lines: shot.lines.map((l) => {
        const voice = characters[l.speakerId]?.voice;
        return l.audio && (!voice || !isAudioFresh(l, voice, voice.provider === 'gemini' ? ttsModel : undefined)) ? { ...l, audio: undefined } : l;
      }),
    })),
  };
}

export function EpisodePreview({ script, characters, backgrounds, subtitleStyle, ttsModel, readOnly, generatingAudio, onGenerateAudio }: Props) {
  // Typing stays snappy: the player catches up with the latest script when React has time.
  const deferred = useDeferredValue(script);
  const inputProps = useMemo<EpisodeRenderProps>(
    () => ({
      script: freshAudioOnly(deferred, characters, ttsModel),
      characters,
      backgrounds,
      subtitleStyle,
      assetBaseUrl: window.location.origin,
    }),
    [deferred, characters, backgrounds, subtitleStyle, ttsModel],
  );
  const meta = calculateEpisodeMetadata(inputProps);
  const allFresh = inputProps.script.shots.every((s) => s.lines.every((l) => l.audio));

  return (
    <section className="card preview-card" aria-label="ตัวอย่างคลิป">
      <div className="player-frame">
        <Player
          component={Episode}
          inputProps={inputProps}
          durationInFrames={Math.max(1, meta.durationInFrames)}
          fps={meta.fps}
          compositionWidth={meta.width}
          compositionHeight={meta.height}
          style={{ width: '100%', aspectRatio: '9 / 16' }}
          controls
          loop
          acknowledgeRemotionLicense
        />
      </div>
      <p className="hint">
        {allFresh
          ? `ยาว ${(meta.durationInFrames / meta.fps).toFixed(1)} วินาที`
          : `ยาวประมาณ ${(meta.durationInFrames / meta.fps).toFixed(1)} วินาที · บางบรรทัดยังไม่มีเสียงจริง ปากจะขยับแบบประมาณ`}
      </p>
      <Button loading={generatingAudio} disabled={readOnly} onClick={onGenerateAudio}>
        สร้างเสียงทั้งตอน
      </Button>
    </section>
  );
}

import { useMemo } from 'react';
import { Player } from '@remotion/player';
import type { Background, Character } from '@clip/core';
import { Episode, calculateEpisodeMetadata, type EpisodeRenderProps } from '@clip/video';
import { buildRigSampleScript } from '../rigSample';
import { MouthThumb } from './Thumbs';

type Props = { character: Character; background: Background };

const MOUTHS = [0, 1, 2, 3, 4, 5];

/** Loops the character through every expression and action, talking; below it, the six mouth shapes. */
export function RigPreview({ character, background }: Props) {
  const inputProps = useMemo<EpisodeRenderProps>(
    () => ({
      script: buildRigSampleScript(character.id, background.id),
      characters: { [character.id]: character },
      backgrounds: { [background.id]: background },
      subtitleStyle: { fontSize: 84, topPx: 260, position: 'top' },
      assetBaseUrl: window.location.origin,
    }),
    [character, background],
  );
  const meta = calculateEpisodeMetadata(inputProps);

  return (
    <div className="rig-preview">
      <div className="player-frame">
        <Player
          component={Episode}
          inputProps={inputProps}
          durationInFrames={meta.durationInFrames}
          fps={meta.fps}
          compositionWidth={meta.width}
          compositionHeight={meta.height}
          style={{ width: '100%', aspectRatio: '9 / 16' }}
          controls
          loop
          autoPlay
          acknowledgeRemotionLicense
        />
      </div>
      <div className="mouths" aria-label="รูปปาก 0–5">
        {MOUTHS.map((m) => (
          <figure key={m}>
            <MouthThumb character={character} mouth={m} size={44} />
            <figcaption>{m}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

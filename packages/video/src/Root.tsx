import React from 'react';
import { Composition } from 'remotion';
import { DEFAULT_EPISODE_PROPS } from './defaultEpisode';
import { Episode, calculateEpisodeMetadata, type EpisodeRenderProps } from './Episode';

const meta = calculateEpisodeMetadata(DEFAULT_EPISODE_PROPS);

export const Root: React.FC = () => (
  <Composition
    id="Episode"
    component={Episode}
    durationInFrames={meta.durationInFrames}
    fps={meta.fps}
    width={meta.width}
    height={meta.height}
    defaultProps={DEFAULT_EPISODE_PROPS}
    calculateMetadata={({ props }: { props: EpisodeRenderProps }) => calculateEpisodeMetadata(props)}
  />
);

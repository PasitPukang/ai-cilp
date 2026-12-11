import React from 'react';
import type { Background as BackgroundData } from '@clip/core';
import { AbsoluteFill, Img } from 'remotion';

export type BackgroundProps = {
  background: BackgroundData | undefined;
  assetBaseUrl: string;
  /** camera x in px; layers move 0.3x / 0.6x / 1x of it */
  cameraX: number;
};

const SVG_WIDTH = 1300;
const SVG_OFFSET = -110;
const PARALLAX = { far: 0.3, mid: 0.6, near: 1 } as const;

export const Background: React.FC<BackgroundProps> = ({ background, assetBaseUrl, cameraX }) => {
  if (background?.kind === 'svg' && background.layers) {
    const layers = background.layers;
    return (
      <AbsoluteFill>
        {(['far', 'mid', 'near'] as const).map((name) => (
          <svg
            key={name}
            data-layer={name}
            viewBox={`0 0 ${SVG_WIDTH} 1920`}
            width={SVG_WIDTH}
            height={1920}
            style={{ position: 'absolute', left: SVG_OFFSET, top: 0, transform: `translateX(${cameraX * PARALLAX[name]}px)` }}
            dangerouslySetInnerHTML={{ __html: layers[name] }}
          />
        ))}
      </AbsoluteFill>
    );
  }
  if (background?.kind === 'image' && background.imageFile) {
    return (
      <AbsoluteFill>
        <Img
          src={`${assetBaseUrl}/files/uploads/${background.imageFile}`}
          style={{ position: 'absolute', left: SVG_OFFSET, top: 0, width: SVG_WIDTH, height: 1920, objectFit: 'cover', transform: `translateX(${cameraX * PARALLAX.mid}px)` }}
        />
      </AbsoluteFill>
    );
  }
  return <AbsoluteFill style={{ backgroundColor: '#e5e5e5' }} />;
};

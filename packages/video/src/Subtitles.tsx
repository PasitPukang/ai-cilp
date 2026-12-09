import React, { useEffect, useState } from 'react';
import '@fontsource/kanit/800.css';
import { continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import { splitSubtitle } from '@clip/core';

export const SUBTITLE_FONT = 'Kanit';

/** Blocks rendering until Kanit 800 is loaded (no-op without a DOM). */
export function useKanitFont(): void {
  const [handle] = useState(() => (typeof document === 'undefined' ? null : delayRender('load Kanit font')));
  useEffect(() => {
    if (handle === null) return;
    const done = () => continueRender(handle);
    document.fonts.load(`800 84px ${SUBTITLE_FONT}`, 'ก').then(() => document.fonts.ready).then(done, done);
  }, [handle]);
}

export type SubtitlesProps = {
  text: string;
  /** speech duration used to time the pages */
  durationMs: number;
  fontSize: number;
  topPx: number;
};

/** Shows one page at a time; the frame is the one of the enclosing line Sequence. */
export const Subtitles: React.FC<SubtitlesProps> = ({ text, durationMs, fontSize, topPx }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pages = splitSubtitle(text, durationMs);
  const ms = (frame / fps) * 1000;
  const page = pages.find((p) => ms >= p.startMs && ms < p.endMs) ?? (ms >= durationMs ? pages[pages.length - 1] : pages[0]);
  if (!page) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: 40,
        right: 40,
        top: topPx,
        textAlign: 'center',
        fontFamily: `${SUBTITLE_FONT}, sans-serif`,
        fontWeight: 800,
        fontSize,
        lineHeight: 1.2,
        color: '#fff',
        WebkitTextStroke: '14px #000',
        paintOrder: 'stroke fill',
      }}
    >
      {page.lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import { clampSubtitleFontSize, splitSubtitle } from '@clip/core';
import { estimateLineWidth, measureLineWidth, subtitleFitScale } from './subtitleFit';

export const SUBTITLE_FONT = 'Kanit';

const fontsApi = () => (typeof document === 'undefined' || !document.fonts ? null : document.fonts);
const kanitLoaded = () => fontsApi()?.check(`800 84px ${SUBTITLE_FONT}`, 'กA0') ?? true;

/**
 * Blocks rendering until Kanit 800 is loaded (no-op without a DOM). The CSS comes from ./fonts.
 * Returns whether the font is ready; the render is released only after a commit with ready=true.
 */
export function useKanitFont(): boolean {
  const [ready, setReady] = useState(kanitLoaded);
  const [handle] = useState(() => (ready ? null : delayRender('load Kanit font')));
  useEffect(() => {
    if (ready) return;
    // Thai and Latin/digits live in separate unicode-range faces; request both before rendering.
    fontsApi()!
      .load(`800 84px ${SUBTITLE_FONT}`, 'กA0')
      .then(() => fontsApi()!.ready)
      .then(() => setReady(true), (err) => cancelRender(err));
  }, [ready]);
  useEffect(() => {
    if (ready && handle !== null) continueRender(handle);
  }, [ready, handle]);
  return ready;
}

export type SubtitlesProps = {
  text: string;
  /** speech duration used to time the pages */
  durationMs: number;
  fontSize: number;
  topPx: number;
};

/** Shows one page at a time; the frame is the one of the enclosing line Sequence. */
export const Subtitles: React.FC<SubtitlesProps> = ({ text, durationMs, fontSize: rawFontSize, topPx }) => {
  const fontReady = useKanitFont();
  const fontSize = clampSubtitleFontSize(rawFontSize);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pages = splitSubtitle(text, durationMs);
  const ms = (frame / fps) * 1000;
  const page = pages.find((p) => ms >= p.startMs && ms < p.endMs) ?? (ms >= durationMs ? pages[pages.length - 1] : pages[0]);
  if (!page) return null;
  // Each line stays on one visual line (nowrap); if the widest is wider than the box, scale the
  // block down. Measured only after the font is loaded, so frames are deterministic.
  const widths = page.lines.map((l) => (fontReady ? measureLineWidth(l, fontSize, SUBTITLE_FONT) : undefined) ?? estimateLineWidth(l, fontSize));
  const scale = subtitleFitScale(widths);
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
        whiteSpace: 'nowrap',
        transform: scale < 1 ? `scale(${scale})` : undefined,
        transformOrigin: 'top center',
      }}
    >
      {page.lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  );
};

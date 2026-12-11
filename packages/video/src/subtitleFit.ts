/** Subtitle box: 1080 frame minus 40px margins; the 14px outline sticks out of the glyph advance. */
export const SUBTITLE_BOX_WIDTH = 1000;
export const SUBTITLE_STROKE_PX = 14;
export const SUBTITLE_MAX_TEXT_WIDTH = SUBTITLE_BOX_WIDTH - SUBTITLE_STROKE_PX;

const graphemeSegmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });

/**
 * Width in px of a line when no real measurement is possible (SSR/tests, font not loaded yet).
 * Per-grapheme average tuned on typical Kanit 800 lines (~0.5-0.6em Thai, ~0.7em digits); canvas measurement is preferred.
 */
export function estimateLineWidth(line: string, fontSize: number): number {
  let em = 0;
  for (const { segment } of graphemeSegmenter.segment(line)) {
    const c = segment.codePointAt(0)!;
    if (c >= 0x0e00 && c <= 0x0e7f) em += 0.55; // Thai base glyph (marks join the cluster)
    else if (c >= 0x30 && c <= 0x39) em += 0.68;
    else if (c === 0x20) em += 0.25;
    else if (c < 0x2000) em += 0.62;
    else em += 1.1; // emoji and other wide glyphs
  }
  return em * fontSize;
}

/** Scale (<= 1) that makes the widest line fit; 1 when everything already fits. */
export function subtitleFitScale(lineWidths: number[], maxWidth: number = SUBTITLE_MAX_TEXT_WIDTH): number {
  const widest = Math.max(0, ...lineWidths);
  if (!(widest > maxWidth)) return 1;
  return maxWidth / widest;
}

let canvasCtx: CanvasRenderingContext2D | null | undefined;

/** Real width via canvas once the font is loaded (deterministic); undefined when unavailable. */
export function measureLineWidth(line: string, fontSize: number, family: string): number | undefined {
  if (typeof document === 'undefined') return undefined;
  if (canvasCtx === undefined) {
    try {
      canvasCtx = document.createElement('canvas').getContext('2d');
    } catch {
      canvasCtx = null;
    }
  }
  if (!canvasCtx) return undefined;
  canvasCtx.font = `800 ${fontSize}px ${family}`;
  const w = canvasCtx.measureText(line).width;
  return Number.isFinite(w) && w > 0 ? w : undefined;
}

export type SubtitlePage = { lines: string[]; startMs: number; endMs: number };

export type SubtitleOptions = { maxCharsPerLine?: number; maxLines?: number };

const graphemeSegmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });
const wordSegmenter = new Intl.Segmenter('th', { granularity: 'word' });

const graphemes = (s: string): string[] => Array.from(graphemeSegmenter.segment(s), (x) => x.segment);

export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of graphemeSegmenter.segment(s)) n++;
  return n;
}

// Zero-width separators carry no glyph but count as graphemes. Drop them, keeping
// ZWJ only when it joins an emoji sequence.
const INVISIBLE = /[\u200B\u200C\uFEFF]|(?<![\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}])\u200D/gu;

function packLines(text: string, max: number): string[] {
  const lines: string[] = [];
  let current = '';
  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) lines.push(trimmed);
    current = '';
  };

  for (const { segment } of wordSegmenter.segment(text)) {
    if (!segment.trim()) {
      // whitespace: kept inside a line, dropped at line edges (trimmed on flush)
      if (current) current += segment;
      continue;
    }
    if (graphemeLength(current + segment) <= max) {
      current += segment;
      continue;
    }
    flush();
    if (graphemeLength(segment) <= max) {
      current = segment;
      continue;
    }
    // single word longer than the limit: hard-split on grapheme boundaries
    const gs = graphemes(segment);
    for (let i = 0; i < gs.length; i += max) {
      const chunk = gs.slice(i, i + max).join('');
      if (i + max < gs.length) lines.push(chunk);
      else current = chunk;
    }
  }
  flush();
  return lines;
}

export function splitSubtitle(text: string, durationMs: number, opts: SubtitleOptions = {}): SubtitlePage[] {
  const max = Math.max(1, Math.floor(opts.maxCharsPerLine ?? 18));
  const maxLines = Math.max(1, Math.floor(opts.maxLines ?? 2));

  const lines = packLines(text.replace(INVISIBLE, ''), max);
  if (lines.length === 0) return [];

  const groups: string[][] = [];
  for (let i = 0; i < lines.length; i += maxLines) groups.push(lines.slice(i, i + maxLines));

  const weights = groups.map((g) => graphemeLength(g.join('')));
  const total = weights.reduce((a, b) => a + b, 0);

  let cumulative = 0;
  let startMs = 0;
  return groups.map((group, i) => {
    cumulative += weights[i];
    const endMs = i === groups.length - 1 ? durationMs : Math.round((durationMs * cumulative) / total);
    const page = { lines: group, startMs, endMs };
    startMs = endMs;
    return page;
  });
}

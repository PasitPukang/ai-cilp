import { describe, expect, it } from 'vitest';
import { SUBTITLE_FONT_SIZE, clampSubtitleFontSize, graphemeLength, splitSubtitle } from '../src/subtitles';

const seg = new Intl.Segmenter('th', { granularity: 'grapheme' });
const count = (s: string) => [...seg.segment(s)].length;

describe('splitSubtitle', () => {
  it('short line → one page, one line, 0..durationMs', () => {
    expect(splitSubtitle('สวัสดี', 1500)).toEqual([{ lines: ['สวัสดี'], startMs: 0, endMs: 1500 }]);
  });

  it('returns [] for empty or whitespace-only text', () => {
    expect(splitSubtitle('', 1000)).toEqual([]);
    expect(splitSubtitle('  \n ', 1000)).toEqual([]);
  });

  it('respects line and page limits and loses no text', () => {
    const input = 'วันนี้ฉันจะซื้อทะเลสาบทั้งทะเลสาบเลยนะรู้ไหม';
    const pages = splitSubtitle(input, 6000);
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) {
      expect(p.lines.length).toBeLessThanOrEqual(2);
      for (const l of p.lines) expect(graphemeLength(l)).toBeLessThanOrEqual(18);
    }
    expect(pages.map((p) => p.lines.join('')).join('')).toBe(input);
  });

  it('never splits a grapheme with stacked marks', () => {
    const input = 'กี๊'.repeat(30);
    const pages = splitSubtitle(input, 4000);
    const lines = pages.flatMap((p) => p.lines);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) {
      expect(graphemeLength(l)).toBe(count(l));
      expect(graphemeLength(l)).toBeLessThanOrEqual(18);
      expect(/^\p{M}/u.test(l)).toBe(false);
    }
    expect(lines.join('')).toBe(input);
  });

  it('keeps emoji intact in mixed text', () => {
    const pages = splitSubtitle('โอเค OK 555 🤣🤣', 2000);
    const lines = pages.flatMap((p) => p.lines);
    expect(lines.join(' ')).toContain('🤣🤣');
    expect(lines.join('').replace(/\s/g, '')).toBe('โอเคOK555🤣🤣');
  });

  it('trims line edges but keeps inner whitespace', () => {
    const lines = splitSubtitle('  OK 555  ', 1000).flatMap((p) => p.lines);
    expect(lines).toEqual(['OK 555']);
  });

  it('page times are contiguous and proportional', () => {
    const input = 'วันนี้ฉันจะซื้อทะเลสาบทั้งทะเลสาบเลยนะรู้ไหม';
    const pages = splitSubtitle(input, 6001, { maxLines: 1 });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0].startMs).toBe(0);
    for (let i = 1; i < pages.length; i++) expect(pages[i].startMs).toBe(pages[i - 1].endMs);
    expect(pages[pages.length - 1].endMs).toBe(6001);
    const total = pages.reduce((n, p) => n + graphemeLength(p.lines.join('')), 0);
    for (const p of pages.slice(0, -1)) {
      const expected = (6001 * graphemeLength(p.lines.join(''))) / total;
      expect(Math.abs(p.endMs - p.startMs - expected)).toBeLessThanOrEqual(1.5);
    }
  });

  it('honours custom options', () => {
    const pages = splitSubtitle('abcdefghij', 1000, { maxCharsPerLine: 4, maxLines: 1 });
    expect(pages.map((p) => p.lines)).toEqual([['abcd'], ['efgh'], ['ij']]);
  });

  it('ignores zero-width separators so they never use budget or sit at line edges', () => {
    const zw = /[\u200B\u200C\u200D\uFEFF]/;
    const input = 'วันนี้\u200Bฉันจะ\u200Bซื้อทะเลสาบ\u200Bทั้งทะเลสาบ\u200Cเลยนะ\uFEFFรู้ไหม\u200B';
    const pages = splitSubtitle(input, 6000);
    const lines = pages.flatMap((p) => p.lines);
    for (const l of lines) {
      expect(zw.test(l)).toBe(false);
      expect(graphemeLength(l)).toBeLessThanOrEqual(18);
    }
    expect(lines.join('')).toBe(input.replace(/[\u200B\u200C\uFEFF]/g, ''));
    // budget: stripped text of 31+ graphemes must fill first line to near the limit
    expect(graphemeLength(lines[0])).toBeGreaterThanOrEqual(14);
  });

  it('keeps ZWJ emoji sequences intact', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const lines = splitSubtitle(`โอเค ${family}`, 1000).flatMap((p) => p.lines);
    expect(lines.join(' ')).toContain(family);
    expect(splitSubtitle('\u200B\u200B', 1000)).toEqual([]);
  });
});

describe('subtitle font size cap', () => {
  it('caps at 90 and clamps older, larger saved sizes', () => {
    expect(SUBTITLE_FONT_SIZE.max).toBe(90);
    expect(clampSubtitleFontSize(120)).toBe(90);
    expect(clampSubtitleFontSize(84)).toBe(84);
    expect(clampSubtitleFontSize(10)).toBe(SUBTITLE_FONT_SIZE.min);
    expect(clampSubtitleFontSize(Number.NaN)).toBe(84);
  });
});

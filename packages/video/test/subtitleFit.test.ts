import { describe, expect, it } from 'vitest';
import { SUBTITLE_MAX_TEXT_WIDTH, estimateLineWidth, subtitleFitScale } from '../src/subtitleFit';

describe('subtitleFitScale', () => {
  it('is 1 when every line fits the box', () => {
    expect(subtitleFitScale([720, 910])).toBe(1);
    expect(subtitleFitScale([SUBTITLE_MAX_TEXT_WIDTH])).toBe(1);
    expect(subtitleFitScale([])).toBe(1);
  });

  it('shrinks so the widest measured line (18 x ฒ at 84px ≈ 1512px) fits', () => {
    const s = subtitleFitScale([910, 1512]);
    expect(s).toBeCloseTo(SUBTITLE_MAX_TEXT_WIDTH / 1512, 5);
    expect(1512 * s).toBeLessThanOrEqual(SUBTITLE_MAX_TEXT_WIDTH);
  });

  it('shrinks for 18 digits (≈1018px at 84px)', () => {
    const s = subtitleFitScale([1018]);
    expect(s).toBeLessThan(1);
    expect(1018 * s).toBeCloseTo(SUBTITLE_MAX_TEXT_WIDTH, 5);
  });
});

describe('estimateLineWidth', () => {
  it('grows with font size and ignores combining marks (one grapheme = one glyph)', () => {
    // 'สวัสดี' has 4 graphemes (วั and ดี are clusters); marks add no width
    expect(estimateLineWidth('สวัสดี', 84)).toBeCloseTo(estimateLineWidth('สวสด', 84), 5);
    expect(estimateLineWidth('กกกก', 90)).toBeGreaterThan(estimateLineWidth('กกกก', 60));
  });

  it('flags 18 digits as overflowing at 84px so the fallback shrinks them too', () => {
    expect(subtitleFitScale([estimateLineWidth('1'.repeat(18), 84)])).toBeLessThan(1);
  });

  it('keeps an ordinary 18-grapheme Thai line unscaled at the 90px cap', () => {
    expect(subtitleFitScale([estimateLineWidth('ก'.repeat(18), 90)])).toBe(1);
  });
});

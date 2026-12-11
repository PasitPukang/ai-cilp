// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Subtitles, type SubtitlesProps } from '../src/Subtitles';
import { mountInPlayer } from './renderHelper';

const LONG = '123456789012345678'; // one 18-digit line: ~1100px at 90px, wider than the box

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

async function mount(props: Partial<SubtitlesProps>) {
  const m = await mountInPlayer(Subtitles, { text: 'สวัสดี', durationMs: 2000, fontSize: 90, topPx: 260, ...props } as SubtitlesProps);
  unmount = m.unmount;
  return m.container;
}

describe('Subtitles', () => {
  it('scaled over-wide line is centred (inline-block in a text-align:center row, origin center top)', async () => {
    const c = await mount({ text: LONG });
    const line = c.querySelector('[data-subtitle-line]') as HTMLElement;
    expect(line).toBeTruthy();
    expect(line.style.display).toBe('inline-block');
    expect(line.style.transformOrigin).toBe('center top');
    expect(line.style.transform).toMatch(/^scale\(0\.\d+\)$/);
    const row = line.parentElement as HTMLElement;
    expect(row.style.textAlign).toBe('center');
    expect(row.style.justifyContent).toBe('center');
  });

  it('does not scale a line that fits', async () => {
    const c = await mount({ text: 'สวัสดี' });
    const line = c.querySelector('[data-subtitle-line]') as HTMLElement;
    expect(line.style.transform).toBe('');
  });

  it('top position anchors from the top by default', async () => {
    const c = await mount({});
    const box = (c.querySelector('[data-subtitle-line]') as HTMLElement).parentElement!.parentElement as HTMLElement;
    expect(box.style.top).toBe('260px');
    expect(box.style.bottom).toBe('');
  });

  it('bottom position sets bottom offset instead of top', async () => {
    const c = await mount({ position: 'bottom', topPx: 200 });
    const box = (c.querySelector('[data-subtitle-line]') as HTMLElement).parentElement!.parentElement as HTMLElement;
    expect(box.style.bottom).toBe('200px');
    expect(box.style.top).toBe('');
  });
});

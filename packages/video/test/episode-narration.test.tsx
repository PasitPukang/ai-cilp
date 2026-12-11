// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { NARRATOR_ID, type Script } from '@clip/core';
import { DEFAULT_EPISODE_PROPS, Episode, isSpeaking, type EpisodeRenderProps } from '../src';
import { mountInPlayer } from './renderHelper';

type Line = Script['shots'][number]['lines'][number];
const base = DEFAULT_EPISODE_PROPS.script.shots[0];
const dialogue = base.lines[0];

const narration: Line = { ...dialogue, id: 'n1', kind: 'narration', speakerId: NARRATOR_ID, text: 'เล่าเรื่อง' };

const withLines = (lines: Line[], characters = base.characters): EpisodeRenderProps => ({
  ...DEFAULT_EPISODE_PROPS,
  script: { ...DEFAULT_EPISODE_PROPS.script, shots: [{ ...base, characters, lines }] },
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});
async function mount(props: EpisodeRenderProps, frame = 0) {
  const m = await mountInPlayer(Episode, props, 90, frame);
  unmount = m.unmount;
  return m.container;
}

describe('isSpeaking', () => {
  it('narration gives mouth 0 to a character in the shot, even one named as speaker', () => {
    expect(isSpeaking({ ...narration, speakerId: 'ph-a' }, 'ph-a')).toBe(false);
    expect(isSpeaking(narration, 'ph-a')).toBe(false);
  });
  it('dialogue moves the speaker only', () => {
    expect(isSpeaking(dialogue, dialogue.speakerId)).toBe(true);
    expect(isSpeaking(dialogue, 'ph-b')).toBe(false);
  });
});

describe('Episode narration and empty shots', () => {
  it('narration keeps every mouth closed and still shows the subtitle', async () => {
    // Frame 4 is inside the first line; without audio the fallback mouth is open there.
    const characterMarkup = (c: HTMLElement) => Array.from(c.querySelectorAll('svg')).map((e) => e.outerHTML).join('');
    const talking = await mount(withLines([dialogue]), 4);
    const talkingMarkup = characterMarkup(talking);
    unmount?.();
    const narrated = await mount(withLines([{ ...narration, speakerId: dialogue.speakerId }]), 4);
    const narratedMarkup = characterMarkup(narrated);
    expect(narrated.textContent).toContain('เล่าเรื่อง');
    unmount?.();
    const silent = await mount(withLines([{ ...dialogue, speakerId: 'nobody' }]), 4);
    expect(talkingMarkup).not.toBe(narratedMarkup);
    expect(narratedMarkup).toBe(characterMarkup(silent));
  });

  it('zero-character shot renders without throwing and keeps the subtitles', async () => {
    const c = await mount(withLines([narration], []));
    expect(c.querySelector('[data-bone]')).toBeNull();
    expect(c.textContent).toContain('เล่าเรื่อง');
  });

  it('passes subtitle position through to the subtitles', async () => {
    const c = await mount({ ...withLines([narration], []), subtitleStyle: { fontSize: 84, topPx: 150, position: 'bottom' } });
    const line = c.querySelector('[data-subtitle-line]') as HTMLElement;
    const box = line.parentElement!.parentElement as HTMLElement;
    expect(box.style.bottom).toBe('150px');
    expect(box.style.top).toBe('');
  });
});

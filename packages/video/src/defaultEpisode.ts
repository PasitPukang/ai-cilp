import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from './placeholders';
import type { EpisodeRenderProps } from './Episode';

const [a, b] = PLACEHOLDER_CHARACTERS;

/** Two-shot placeholder episode for the studio and for smoke tests (no audio). */
export const DEFAULT_EPISODE_PROPS: EpisodeRenderProps = {
  assetBaseUrl: '',
  subtitleStyle: { fontSize: 84, topPx: 260, position: 'top' },
  characters: { [a.id]: a, [b.id]: b },
  backgrounds: { [PLACEHOLDER_BACKGROUND.id]: PLACEHOLDER_BACKGROUND },
  script: {
    title: 'ทดลองห้องแล็บ',
    summary: 'น้องเหลืองและน้องฟ้าทดลองในห้องแล็บ',
    caption: 'ตัวอย่างตอน',
    hashtags: ['#การ์ตูน'],
    shots: [
      {
        id: 's1',
        backgroundId: 'ph-bg',
        camera: 'zoom_in',
        characters: [
          { characterId: 'ph-a', slot: 'left', facing: 'right' },
          { characterId: 'ph-b', slot: 'right', facing: 'left' },
        ],
        lines: [
          {
            id: 'l1',
            speakerId: 'ph-a',
            kind: 'dialogue',
            emotion: '',
            text: 'สวัสดี วันนี้เรามาทดลองกัน',
            states: [
              { characterId: 'ph-a', expression: 'happy', action: 'walk_in' },
              { characterId: 'ph-b', expression: 'normal', action: 'idle' },
            ],
            effects: [],
          },
          {
            id: 'l2',
            speakerId: 'ph-b',
            kind: 'dialogue',
            emotion: '',
            text: 'ระวังนะ สารเคมีอันตรายมาก',
            states: [
              { characterId: 'ph-a', expression: 'normal', action: 'point' },
              { characterId: 'ph-b', expression: 'smug', action: 'idle' },
            ],
            effects: ['sweat'],
          },
        ],
      },
      {
        id: 's2',
        backgroundId: 'ph-bg',
        camera: 'shake',
        characters: [
          { characterId: 'ph-a', slot: 'center', facing: 'right' },
          { characterId: 'ph-b', slot: 'right', facing: 'left' },
        ],
        lines: [
          {
            id: 'l3',
            speakerId: 'ph-a',
            kind: 'dialogue',
            emotion: '',
            text: 'ว้าย ระเบิดแล้ว',
            states: [
              { characterId: 'ph-a', expression: 'shocked', action: 'wave' },
              { characterId: 'ph-b', expression: 'angry', action: 'idle' },
            ],
            effects: ['shock_lines'],
          },
          {
            id: 'l4',
            speakerId: 'ph-b',
            kind: 'dialogue',
            emotion: '',
            text: 'บอกแล้วไงว่าอย่าผสมสองขวดนั้น',
            states: [{ characterId: 'ph-a', expression: 'crying', action: 'idle' }],
            effects: ['anger_mark', 'tears'],
          },
        ],
      },
    ],
  },
};

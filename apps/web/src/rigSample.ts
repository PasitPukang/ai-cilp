import { ACTIONS, EXPRESSIONS, type Line, type Script } from '@clip/core';
import { ACTION_LABEL, EXPRESSION_LABEL } from './labels';

/**
 * A one-shot script for testing a character rig: the character talks through every expression
 * (normal/idle) and then every action. Each line's subtitle names what is being shown.
 * No audio, so each line lasts the minimum estimated time (~1 s) with the fallback talking mouth.
 */
export function buildRigSampleScript(characterId: string, backgroundId: string): Script {
  const line = (id: string, text: string, state: Line['states'][number]): Line => ({
    id,
    speakerId: characterId,
    kind: 'dialogue',
    emotion: '',
    text,
    states: [state],
    effects: [],
  });
  const lines: Line[] = [
    ...EXPRESSIONS.map((expression) =>
      line(`exp-${expression}`, EXPRESSION_LABEL[expression], { characterId, expression, action: 'idle' }),
    ),
    ...ACTIONS.map((action) => line(`act-${action}`, ACTION_LABEL[action], { characterId, expression: 'happy', action })),
  ];
  return {
    title: 'ทดสอบตัวละคร',
    summary: '',
    caption: '',
    hashtags: [],
    shots: [
      {
        id: 'rig-sample',
        backgroundId,
        camera: 'static',
        characters: [{ characterId, slot: 'center', facing: 'right' }],
        lines,
      },
    ],
  };
}

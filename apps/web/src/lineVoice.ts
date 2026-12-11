import { NARRATOR_ID, type Character, type CharacterVoice, type Line, type Series } from '@clip/core';

/**
 * The voice a line is spoken with: the speaker's, or for narration the series narrator
 * (a series character's voice, else the narrator's own voice). Undefined when none is set.
 */
export function voiceForLine(
  line: Pick<Line, 'kind' | 'speakerId'>,
  characters: Record<string, Character>,
  narrator: Series['narrator'] | undefined,
): CharacterVoice | undefined {
  if (line.kind === 'narration' || line.speakerId === NARRATOR_ID) {
    const fromCharacter = narrator?.characterId ? characters[narrator.characterId]?.voice : undefined;
    return fromCharacter ?? narrator?.voice;
  }
  return characters[line.speakerId]?.voice;
}

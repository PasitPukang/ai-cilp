import { NARRATOR_ID, SLOTS, type Line, type Script, type Shot } from '@clip/core';

/** Pure helpers for editing a script in the episode editor. */

type LineState = Line['states'][number];

export const newId = () => crypto.randomUUID();

export function move<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** States cover exactly the shot's characters (in shot order); the speaker is always in the shot. */
export function syncLine(line: Line, shot: Pick<Shot, 'characters'>): Line {
  const ids = shot.characters.map((c) => c.characterId);
  const states = ids.map(
    (id): LineState => line.states.find((s) => s.characterId === id) ?? { characterId: id, expression: 'normal', action: 'idle' },
  );
  // Narration keeps the reserved narrator; a dialogue speaker must be in the shot (a shot may have no one left).
  const speakerId = line.kind === 'narration' || ids.includes(line.speakerId) || ids.length === 0 ? line.speakerId : ids[0];
  return { ...line, speakerId, states };
}

export function syncShot(shot: Shot): Shot {
  return { ...shot, lines: shot.lines.map((l) => syncLine(l, shot)) };
}

export function newLine(shot: Pick<Shot, 'characters'>): Line {
  const first = shot.characters[0]?.characterId;
  const who = first ? { speakerId: first, kind: 'dialogue' as const } : { speakerId: NARRATOR_ID, kind: 'narration' as const };
  return syncLine({ id: newId(), ...who, emotion: '', text: '', states: [], effects: [] }, shot);
}

/** A new shot continues the previous one's place and cast, with one empty line. */
export function newShot(prev: Shot | undefined, fallback: { backgroundId: string; characterId: string }): Shot {
  const characters = prev
    ? prev.characters.map((c) => ({ ...c }))
    : [{ characterId: fallback.characterId, slot: 'center' as const, facing: 'right' as const }];
  const base = { id: newId(), backgroundId: prev?.backgroundId ?? fallback.backgroundId, camera: 'static' as const, characters };
  return { ...base, lines: [newLine(base)] };
}

export function freeSlot(shot: Shot): (typeof SLOTS)[number] {
  return SLOTS.find((s) => !shot.characters.some((c) => c.slot === s)) ?? 'center';
}

/** What gets saved: audio is server-owned, so it never makes the script "dirty". */
export function contentKey(idea: string, script: Script): string {
  return JSON.stringify({
    idea,
    script: { ...script, shots: script.shots.map((s) => ({ ...s, lines: s.lines.map(({ audio: _a, ...l }) => l) })) },
  });
}

/**
 * Takes audio from `source` into `local` for lines whose id, speaker, text and reading still match
 * (the user may have edited while the voice was being made).
 */
export function mergeAudio(local: Script, source: Line[]): Script {
  const byId = new Map(source.map((l) => [l.id, l]));
  let changed = false;
  const shots = local.shots.map((shot) => ({
    ...shot,
    lines: shot.lines.map((l) => {
      const s = byId.get(l.id);
      const same = s?.audio && s.speakerId === l.speakerId && s.text === l.text && s.reading === l.reading;
      if (!same || s.audio?.hash === l.audio?.hash) return l;
      changed = true;
      return { ...l, audio: s.audio };
    }),
  }));
  return changed ? { ...local, shots } : local;
}

export const allLines = (script: Script): Line[] => script.shots.flatMap((s) => s.lines);

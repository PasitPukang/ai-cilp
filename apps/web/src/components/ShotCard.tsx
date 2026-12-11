import { CAMERAS, SLOTS, type Background, type Camera, type Character, type Line, type Series, type Shot, type Slot } from '@clip/core';
import { CAMERA_LABEL, FACING_LABEL, SLOT_LABEL } from '../labels';
import { freeSlot, move, newLine, syncShot } from '../scriptOps';
import { Button } from './Button';
import { LineCard, type AudioBusy } from './LineCard';

type Placed = Shot['characters'][number];

type Props = {
  shot: Shot;
  index: number;
  count: number;
  readOnly: boolean;
  /** The series cast, in series order. */
  cast: Character[];
  characters: Record<string, Character>;
  narrator?: Series['narrator'];
  backgrounds: Background[];
  audioBusy: Record<string, AudioBusy>;
  missingAudio: Set<string>;
  ttsModel: string;
  onChange: (shot: Shot) => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
  onPlay: (line: Line) => void;
  onRegenerate: (line: Line) => void;
};

const MAX_CHARACTERS = 3;
const LAST_CHARACTER_HINT = 'ช็อตนี้มีบทพูด ต้องมีตัวละครอย่างน้อย 1 ตัว';

export function ShotCard(p: Props) {
  const { shot, readOnly, cast, characters } = p;
  const update = (patch: Partial<Shot>) => p.onChange(syncShot({ ...shot, ...patch }));
  const setPlaced = (i: number, patch: Partial<Placed>) =>
    update({ characters: shot.characters.map((c, ci) => (ci === i ? { ...c, ...patch } : c)) });
  const setLines = (lines: Line[]) => p.onChange({ ...shot, lines });

  const hasDialogue = shot.lines.some((l) => l.kind !== 'narration');
  const inShot = new Set(shot.characters.map((c) => c.characterId));
  const nextCharacter = cast.find((c) => !inShot.has(c.id));
  const addCharacter = () =>
    nextCharacter &&
    update({ characters: [...shot.characters, { characterId: nextCharacter.id, slot: freeSlot(shot), facing: 'left' }] });

  return (
    <section className="card shot-card" aria-label={`ช็อต ${p.index + 1}`}>
      <header className="shot-head">
        <h2>ช็อต {p.index + 1}</h2>
        <span className="icon-buttons">
          <button className="icon-btn" aria-label="เลื่อนช็อตขึ้น" disabled={readOnly || p.index === 0} onClick={() => p.onMove(-1)}>↑</button>
          <button className="icon-btn" aria-label="เลื่อนช็อตลง" disabled={readOnly || p.index === p.count - 1} onClick={() => p.onMove(1)}>↓</button>
          <button className="icon-btn" aria-label="ลบช็อต" disabled={readOnly || p.count === 1} onClick={p.onDelete}>🗑</button>
        </span>
      </header>

      <div className="shot-settings">
        <label className="field">
          <span className="field-label">ฉากหลัง</span>
          <select value={shot.backgroundId} disabled={readOnly} onChange={(e) => update({ backgroundId: e.target.value })}>
            {!p.backgrounds.some((b) => b.id === shot.backgroundId) && <option value={shot.backgroundId}>(ไม่พบฉาก)</option>}
            {p.backgrounds.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">กล้อง</span>
          <select value={shot.camera} disabled={readOnly} onChange={(e) => update({ camera: e.target.value as Camera })}>
            {CAMERAS.map((c) => (
              <option key={c} value={c}>{CAMERA_LABEL[c]}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="cast">
        <span className="field-label">ตัวละครในช็อต</span>
        {shot.characters.map((placed, i) => (
          <div className="cast-row" key={placed.characterId}>
            <select
              aria-label={`ตัวละครที่ ${i + 1}`}
              value={placed.characterId}
              disabled={readOnly}
              onChange={(e) => setPlaced(i, { characterId: e.target.value })}
            >
              {cast
                .filter((c) => c.id === placed.characterId || !inShot.has(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              {!characters[placed.characterId] && <option value={placed.characterId}>{placed.characterId}</option>}
            </select>
            <select aria-label={`ตำแหน่ง ${characters[placed.characterId]?.name ?? ''}`} value={placed.slot} disabled={readOnly} onChange={(e) => setPlaced(i, { slot: e.target.value as Slot })}>
              {SLOTS.map((s) => (
                <option key={s} value={s}>{SLOT_LABEL[s]}</option>
              ))}
            </select>
            <select aria-label={`ทิศที่หัน ${characters[placed.characterId]?.name ?? ''}`} value={placed.facing} disabled={readOnly} onChange={(e) => setPlaced(i, { facing: e.target.value as Placed['facing'] })}>
              <option value="left">{FACING_LABEL.left}</option>
              <option value="right">{FACING_LABEL.right}</option>
            </select>
            <button
              className="icon-btn"
              aria-label={`เอา ${characters[placed.characterId]?.name ?? ''} ออกจากช็อต`}
              disabled={readOnly || (shot.characters.length === 1 && hasDialogue)}
              title={shot.characters.length === 1 && hasDialogue ? LAST_CHARACTER_HINT : undefined}
              onClick={() => update({ characters: shot.characters.filter((_, ci) => ci !== i) })}
            >
              ✕
            </button>
          </div>
        ))}
        {!readOnly && nextCharacter && shot.characters.length < MAX_CHARACTERS && (
          <Button variant="ghost" className="btn-sm add-btn" onClick={addCharacter}>
            + เพิ่มตัวละคร
          </Button>
        )}
      </div>

      <div className="lines">
        {shot.lines.map((line, li) => (
          <LineCard
            key={line.id}
            line={line}
            shot={shot}
            characters={characters}
            narrator={p.narrator}
            index={li}
            count={shot.lines.length}
            readOnly={readOnly}
            audioBusy={p.audioBusy[line.id] ?? null}
            audioMissing={p.missingAudio.has(line.id)}
            ttsModel={p.ttsModel}
            onChange={(l) => setLines(shot.lines.map((x) => (x.id === l.id ? l : x)))}
            onMove={(d) => setLines(move(shot.lines, li, d))}
            onDelete={() => setLines(shot.lines.filter((x) => x.id !== line.id))}
            onPlay={() => p.onPlay(line)}
            onRegenerate={() => p.onRegenerate(line)}
          />
        ))}
      </div>
      {!readOnly && (
        <Button variant="ghost" className="btn-sm add-btn" onClick={() => setLines([...shot.lines, newLine(shot)])}>
          + เพิ่มบทพูด
        </Button>
      )}
    </section>
  );
}

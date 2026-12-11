import { useState } from 'react';
import { ACTIONS, EFFECTS, EXPRESSIONS, NARRATOR_ID, isAudioFresh, type Action, type Character, type Expression, type Line, type Series, type Shot } from '@clip/core';
import { voiceForLine } from '../lineVoice';
import { ACTION_LABEL, EFFECT_LABEL, EXPRESSION_LABEL } from '../labels';
import { Button } from './Button';

export type AudioBusy = 'generating' | 'playing' | null;

type Props = {
  line: Line;
  shot: Shot;
  characters: Record<string, Character>;
  narrator?: Series['narrator'];
  index: number;
  count: number;
  readOnly: boolean;
  audioBusy: AudioBusy;
  audioMissing: boolean;
  ttsModel: string;
  onChange: (line: Line) => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
  onPlay: () => void;
  onRegenerate: () => void;
};

const isNarrationLine = (l: Line) => l.kind === 'narration' || l.speakerId === NARRATOR_ID;
const nameOf = (characters: Record<string, Character>, id: string) => characters[id]?.name ?? id;

export function LineCard(p: Props) {
  const { line, shot, characters, readOnly } = p;
  const [showReading, setShowReading] = useState(Boolean(line.reading));
  const voice = voiceForLine(line, characters, p.narrator);
  const noAudio = !line.audio;
  const noNarrator = isNarrationLine(line) && !voice;
  const stale = !noAudio && !noNarrator && (p.audioMissing || !voice || !isAudioFresh(line, voice, voice.provider === 'gemini' ? p.ttsModel : undefined));
  const isNarration = line.kind === 'narration';
  const firstCharacter = shot.characters[0]?.characterId;

  const setState = (characterId: string, patch: { expression?: Expression; action?: Action }) =>
    p.onChange({ ...line, states: line.states.map((s) => (s.characterId === characterId ? { ...s, ...patch } : s)) });
  const toggleEffect = (effect: Line['effects'][number]) =>
    p.onChange({
      ...line,
      effects: line.effects.includes(effect) ? line.effects.filter((e) => e !== effect) : [...line.effects, effect],
    });

  return (
    <div className="line-card">
      <div className="line-top">
        <div className="chips" role="group" aria-label="ชนิดบท">
          <button
            className="chip"
            aria-pressed={isNarration}
            disabled={readOnly}
            onClick={() => !isNarration && p.onChange({ ...line, kind: 'narration', speakerId: NARRATOR_ID })}
          >
            ผู้บรรยาย
          </button>
          <button
            className="chip"
            aria-pressed={!isNarration}
            disabled={readOnly || (isNarration && !firstCharacter)}
            title={isNarration && !firstCharacter ? 'ช็อตนี้ยังไม่มีตัวละคร เพิ่มตัวละครก่อน' : undefined}
            onClick={() => isNarration && firstCharacter && p.onChange({ ...line, kind: 'dialogue', speakerId: firstCharacter })}
          >
            บทพูด
          </button>
        </div>
        {!isNarration && (
          <select
            className="speaker-select"
            aria-label="ผู้พูด"
            value={line.speakerId}
            disabled={readOnly}
            onChange={(e) => p.onChange({ ...line, speakerId: e.target.value })}
          >
            {shot.characters.map((c) => (
              <option key={c.characterId} value={c.characterId}>
                {nameOf(characters, c.characterId)}
              </option>
            ))}
          </select>
        )}
        {noNarrator && <span className="hint">ยังไม่ได้ตั้งผู้บรรยายในหน้า ซีรีส์</span>}
        {noAudio && <span className="badge badge-draft">ยังไม่มีเสียง</span>}
        {stale && <span className="badge badge-stale">เสียงเก่า</span>}
        {line.audio?.fallback && <span className="badge badge-stale">เสียงสำรอง</span>}
        <span className="spacer" />
        <Button variant="ghost" className="btn-sm" loading={p.audioBusy === 'generating'} disabled={!line.text.trim() || noNarrator} onClick={p.onPlay}>
          {p.audioBusy === 'playing' ? '■ หยุด' : '▶ ฟัง'}
        </Button>
        <Button variant="ghost" className="btn-sm" disabled={readOnly || !line.text.trim() || p.audioBusy === 'generating'} onClick={p.onRegenerate}>
          🔄 สร้างเสียงใหม่
        </Button>
        <span className="icon-buttons">
          <button className="icon-btn" aria-label="เลื่อนบทพูดขึ้น" disabled={readOnly || p.index === 0} onClick={() => p.onMove(-1)}>↑</button>
          <button className="icon-btn" aria-label="เลื่อนบทพูดลง" disabled={readOnly || p.index === p.count - 1} onClick={() => p.onMove(1)}>↓</button>
          <button className="icon-btn" aria-label="ลบบทพูด" disabled={readOnly || p.count === 1} onClick={p.onDelete}>✕</button>
        </span>
      </div>

      <textarea
        aria-label="บทพูด"
        rows={2}
        value={line.text}
        readOnly={readOnly}
        placeholder="พิมพ์บทพูด…"
        onChange={(e) => p.onChange({ ...line, text: e.target.value })}
      />

      <input
        aria-label="อารมณ์"
        value={line.emotion}
        maxLength={60}
        readOnly={readOnly}
        placeholder="อารมณ์ของบทนี้ เช่น โกรธจัด กระซิบ (เว้นว่างได้)"
        onChange={(e) => p.onChange({ ...line, emotion: e.target.value })}
      />

      <button className="link-btn" aria-expanded={showReading} onClick={() => setShowReading((v) => !v)}>
        {showReading ? '▾' : '▸'} คำอ่าน
      </button>
      {showReading && (
        <input
          aria-label="คำอ่าน"
          value={line.reading ?? ''}
          readOnly={readOnly}
          placeholder="สะกดตามเสียงอ่าน ถ้าเครื่องอ่านผิด (เว้นว่างได้)"
          onChange={(e) => p.onChange({ ...line, reading: e.target.value || undefined })}
        />
      )}

      <div className="states">
        {line.states.map((s) => {
          const name = nameOf(characters, s.characterId);
          return (
            <div className="state-row" key={s.characterId}>
              <span className="state-name">{name}</span>
              <select
                aria-label={`สีหน้า ${name}`}
                value={s.expression}
                disabled={readOnly}
                onChange={(e) => setState(s.characterId, { expression: e.target.value as Expression })}
              >
                {EXPRESSIONS.map((x) => (
                  <option key={x} value={x}>{EXPRESSION_LABEL[x]}</option>
                ))}
              </select>
              <select
                aria-label={`ท่าทาง ${name}`}
                value={s.action}
                disabled={readOnly}
                onChange={(e) => setState(s.characterId, { action: e.target.value as Action })}
              >
                {ACTIONS.map((x) => (
                  <option key={x} value={x}>{ACTION_LABEL[x]}</option>
                ))}
              </select>
            </div>
          );
        })}
      </div>

      <div className="chips" role="group" aria-label="เอฟเฟกต์">
        {EFFECTS.map((effect) => (
          <button
            key={effect}
            className="chip"
            aria-pressed={line.effects.includes(effect)}
            disabled={readOnly}
            onClick={() => toggleEffect(effect)}
          >
            {EFFECT_LABEL[effect]}
          </button>
        ))}
      </div>
    </div>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import { SUBTITLE_FONT_SIZE, clampSubtitleFontSize, type Character, type CharacterVoice, type Series as SeriesData } from '@clip/core';
import { api, errorMessage } from '../api';
import { Button } from '../components/Button';
import { FilePicker } from '../components/FilePicker';
import { Modal } from '../components/Modal';
import { VoiceEditor } from '../components/VoiceEditor';
import { readLastSeries, saveLastSeries } from '../lastSeries';
import { useToast } from '../toast';

type Draft = Omit<SeriesData, 'id'>;

const TOP_PX = { min: 100, max: 600 };
const PREVIEW_WIDTH = 180; // px for a 1080-wide frame
const PREVIEW_SCALE = PREVIEW_WIDTH / 1080;
const MAX_PER_SHOT = 3;
const SEPARATE = 'separate';
const DEFAULT_NARRATOR_VOICE: CharacterVoice = { provider: 'azure', voiceName: 'th-TH-PremwadeeNeural', pitchPct: 0, ratePct: 0 };

// Series saved before the cap may hold a bigger size; show (and later save) the clamped one.
const hasDanglingNarrator = (s: SeriesData) => Boolean(s.narrator?.characterId && !s.characterIds.includes(s.narrator.characterId));

const toDraft = ({ id: _id, ...rest }: SeriesData): Draft => ({
  ...rest,
  // A narrator who is no longer in the cast is dropped; the next save clears it.
  narrator: hasDanglingNarrator({ id: _id, ...rest }) ? {} : rest.narrator,
  subtitleStyle: { ...rest.subtitleStyle, fontSize: clampSubtitleFontSize(rest.subtitleStyle.fontSize) },
});

function SubtitlePreview({ fontSize, topPx }: { fontSize: number; topPx: number }) {
  return (
    <div className="subtitle-preview" style={{ width: PREVIEW_WIDTH, height: (PREVIEW_WIDTH * 16) / 9 }} aria-label="ตัวอย่างตำแหน่งซับไตเติล">
      <div
        className="subtitle-preview-text"
        style={{ top: topPx * PREVIEW_SCALE, fontSize: fontSize * PREVIEW_SCALE, WebkitTextStroke: `${14 * PREVIEW_SCALE}px #000` }}
      >
        ตัวอย่างซับไตเติล
      </div>
    </div>
  );
}

function NewSeriesForm({ onClose, onCreated }: { onClose: () => void; onCreated: (s: SeriesData) => void }) {
  const notify = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function create() {
    setBusy(true);
    try {
      const s = await api.post<SeriesData>('/api/series', { name: name.trim(), bible: '', characterIds: [] });
      notify('success', `สร้างซีรีส์ ${s.name} แล้ว`);
      onCreated(s);
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="สร้างซีรีส์ใหม่" onClose={onClose}>
      <div className="field">
        <label htmlFor={id}>ชื่อซีรีส์</label>
        <input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} />
      </div>
      <div className="row end">
        <Button variant="ghost" onClick={onClose}>
          ยกเลิก
        </Button>
        <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={create}>
          สร้าง
        </Button>
      </div>
    </Modal>
  );
}

export function Series() {
  const notify = useToast();
  const [list, setList] = useState<SeriesData[] | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [seriesId, setSeriesId] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const seriesIdRef = useRef('');
  seriesIdRef.current = seriesId;
  const ids = { narrator: useId(), position: useId(), name: useId(), bible: useId(), style: useId(), caption: useId(), size: useId(), top: useId(), ref: useId() };

  useEffect(() => {
    api
      .get<SeriesData[]>('/api/series')
      .then((l) => {
        setList(l);
        const last = readLastSeries();
        setSeriesId(l.find((s) => s.id === last)?.id ?? l[0]?.id ?? '');
      })
      .catch((e) => {
        setList([]);
        notify('error', errorMessage(e));
      });
    api
      .get<Character[]>('/api/characters')
      .then(setCharacters)
      .catch(() => setCharacters([]));
  }, [notify]);

  const current = list?.find((s) => s.id === seriesId);
  useEffect(() => {
    setDraft(current ? toDraft(current) : null);
    // Reset the form only when another series is picked, not on every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const pick = (id: string) => {
    setSeriesId(id);
    saveLastSeries(id);
  };
  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const replace = (s: SeriesData) => setList((l) => l?.map((x) => (x.id === s.id ? s : x)) ?? [s]);
  const dirty = Boolean(current && draft && (hasDanglingNarrator(current) || JSON.stringify(toDraft(current)) !== JSON.stringify(draft)));

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      replace(await api.put<SeriesData>(`/api/series/${seriesId}`, { ...draft, name: draft.name.trim() }));
      notify('success', 'บันทึกซีรีส์แล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function analyze(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    const startedFor = seriesId; // analysis can take minutes; the user may switch series meanwhile
    setAnalyzing(true);
    try {
      const { styleGuide } = await api.post<{ styleGuide: string }>(`/api/series/${startedFor}/reference`, form);
      // The server already stored it on the series it was started for; only touch the open draft if that is still open.
      if (seriesIdRef.current === startedFor) update({ styleGuide });
      setList((l) => l?.map((x) => (x.id === startedFor ? { ...x, styleGuide } : x)) ?? l);
      notify('success', 'อัปเดตแนวทางสไตล์จากคลิปอ้างอิงแล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setAnalyzing(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const narrator = draft?.narrator ?? {};
  const narratorChoice = narrator.characterId ?? (narrator.voice ? SEPARATE : '');
  const chooseNarrator = (choice: string) =>
    update({
      narrator:
        choice === '' ? {} : choice === SEPARATE ? { voice: narrator.voice ?? DEFAULT_NARRATOR_VOICE } : { characterId: choice },
    });

  const toggleCharacter = (id: string) =>
    draft!.characterIds.includes(id)
      ? update({
          characterIds: draft!.characterIds.filter((c) => c !== id),
          // The narrator must be a series character: removing it clears the narrator.
          ...(draft!.narrator?.characterId === id ? { narrator: {} } : {}),
        })
      : update({ characterIds: [...draft!.characterIds, id] });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>ซีรีส์</h1>
          <p className="muted">ตั้งแนวเรื่อง ตัวละคร และหน้าตาซับไตเติลของแต่ละซีรีส์</p>
        </div>
        <div className="row">
          {list && list.length > 0 && (
            <label className="field-inline">
              <span>ซีรีส์</span>
              <select value={seriesId} onChange={(e) => pick(e.target.value)}>
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button onClick={() => setCreating(true)}>สร้างซีรีส์ใหม่</Button>
        </div>
      </header>

      {list && list.length === 0 && <div className="card empty">ยังไม่มีซีรีส์ กด “สร้างซีรีส์ใหม่” เพื่อเริ่ม</div>}

      {draft && (
        <div className="series-form">
          <section className="card settings-card">
            <h2>เรื่องและสไตล์</h2>
            <div className="field">
              <label htmlFor={ids.name}>ชื่อซีรีส์</label>
              <input id={ids.name} value={draft.name} onChange={(e) => update({ name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={ids.bible}>ไบเบิลซีรีส์</label>
              <textarea id={ids.bible} rows={6} value={draft.bible} onChange={(e) => update({ bible: e.target.value })} />
              <p className="hint">อธิบายแนวเรื่อง นิสัยตัวละคร และสูตรมุกของซีรีส์</p>
            </div>
            <div className="field">
              <label htmlFor={ids.style}>แนวทางสไตล์</label>
              <textarea id={ids.style} rows={6} value={draft.styleGuide} onChange={(e) => update({ styleGuide: e.target.value })} />
              <p className="hint">จังหวะ ความยาวประโยค วิธีเปิด-ปิดเรื่อง (ได้จากคลิปอ้างอิงด้านล่าง หรือพิมพ์เอง)</p>
            </div>
            <div className="reference-box">
              <label htmlFor={ids.ref} className="field-label">
                วิเคราะห์คลิปอ้างอิง
              </label>
              <FilePicker id={ids.ref} inputRef={fileRef} accept="video/*" buttonText="เลือกคลิป…" disabled={analyzing} onPick={analyze} />
              {analyzing ? (
                <p className="waiting-box" role="status">
                  <span className="spinner" aria-hidden="true" /> กำลังวิเคราะห์… (อาจใช้เวลาประมาณ 1 นาที)
                </p>
              ) : (
                <p className="hint">เลือกคลิปที่ชอบ ระบบจะดึงเฉพาะสไตล์ (จังหวะ การเล่าเรื่อง) มาเพิ่มในแนวทางสไตล์ ไม่ลอกเนื้อหาหรือมุก</p>
              )}
            </div>
          </section>

          <section className="card settings-card">
            <h2>ตัวละครในซีรีส์</h2>
            <div className="chips">
              {characters.map((c) => (
                <label key={c.id} className={`chip check-chip${draft.characterIds.includes(c.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={draft.characterIds.includes(c.id)} onChange={() => toggleCharacter(c.id)} />
                  {c.name}
                </label>
              ))}
            </div>
            <p className="hint">ใส่ได้หลายตัว แต่ในแต่ละช็อตจะมีตัวละครได้ไม่เกิน {MAX_PER_SHOT} ตัว</p>
          </section>

          <section className="card settings-card">
            <h2>ผู้บรรยาย</h2>
            <div className="field">
              <label htmlFor={ids.narrator}>ผู้บรรยาย</label>
              <select id={ids.narrator} value={narratorChoice} onChange={(e) => chooseNarrator(e.target.value)}>
                <option value="">ยังไม่ตั้งผู้บรรยาย</option>
                {characters
                  .filter((c) => draft.characterIds.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                <option value={SEPARATE}>เสียงแยก</option>
              </select>
              <p className="hint">ใช้อ่านบทบรรยายที่ไม่ใช่คำพูดของตัวละคร เลือกตัวละครในซีรีส์หรือตั้งเสียงแยกก็ได้</p>
            </div>
            {narratorChoice === SEPARATE && narrator.voice && (
              <VoiceEditor voice={narrator.voice} onChange={(voice) => update({ narrator: { voice } })} />
            )}
            <label className="toggle">
              <input type="checkbox" checked={draft.allowNewBackgrounds ?? false} onChange={(e) => update({ allowNewBackgrounds: e.target.checked })} />
              <span>ให้ AI ขอฉากใหม่ได้</span>
            </label>
            <p className="hint">เปิดแล้ว AI เขียนบทอาจขอฉากที่ยังไม่มีในคลัง (ต้องมีรูปก่อนเรนเดอร์)</p>
          </section>

          <section className="card settings-card">
            <h2>แคปชันและซับไตเติล</h2>
            <div className="field">
              <label htmlFor={ids.caption}>แม่แบบแคปชัน</label>
              <textarea
                id={ids.caption}
                rows={2}
                value={draft.captionTemplate}
                onChange={(e) => update({ captionTemplate: e.target.value })}
                placeholder="เช่น ตอนใหม่มาแล้ว! กดติดตามไว้ไม่พลาดตอนต่อไป #การ์ตูนไทย"
              />
            </div>
            <div className="field">
              <label htmlFor={ids.position}>ตำแหน่งซับไตเติล</label>
              <select
                id={ids.position}
                value={draft.subtitleStyle.position ?? 'top'}
                onChange={(e) => update({ subtitleStyle: { ...draft.subtitleStyle, position: e.target.value as 'top' | 'bottom' } })}
              >
                <option value="top">ซับด้านบน</option>
                <option value="bottom">ซับด้านล่าง</option>
              </select>
            </div>
            <div className="subtitle-settings">
              <div className="subtitle-controls">
                <div className="slider-field">
                  <label htmlFor={ids.size}>ขนาดตัวอักษร</label>
                  <input
                    id={ids.size}
                    type="range"
                    min={SUBTITLE_FONT_SIZE.min}
                    max={SUBTITLE_FONT_SIZE.max}
                    value={draft.subtitleStyle.fontSize}
                    onChange={(e) => update({ subtitleStyle: { ...draft.subtitleStyle, fontSize: Number(e.target.value) } })}
                  />
                  <output htmlFor={ids.size}>{draft.subtitleStyle.fontSize}px</output>
                </div>
                <div className="slider-field">
                  <label htmlFor={ids.top}>ระยะจากขอบบน</label>
                  <input
                    id={ids.top}
                    type="range"
                    min={TOP_PX.min}
                    max={TOP_PX.max}
                    value={draft.subtitleStyle.topPx}
                    onChange={(e) => update({ subtitleStyle: { ...draft.subtitleStyle, topPx: Number(e.target.value) } })}
                  />
                  <output htmlFor={ids.top}>{draft.subtitleStyle.topPx}px</output>
                </div>
              </div>
              <SubtitlePreview fontSize={draft.subtitleStyle.fontSize} topPx={draft.subtitleStyle.topPx} />
            </div>
          </section>

          <div className="row end save-bar">
            {dirty && <span className="hint">มีการแก้ไขที่ยังไม่บันทึก</span>}
            <Button variant="primary" loading={saving} disabled={!dirty || !draft.name.trim()} onClick={save}>
              บันทึก
            </Button>
          </div>
        </div>
      )}

      {creating && (
        <NewSeriesForm
          onClose={() => setCreating(false)}
          onCreated={(s) => {
            setList((l) => [...(l ?? []), s]);
            pick(s.id);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

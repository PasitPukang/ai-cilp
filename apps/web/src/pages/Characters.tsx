import { useEffect, useId, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AZURE_THAI_VOICES, type AzureThaiVoice, type Background, type Character, type CharacterVoice } from '@clip/core';
import { PLACEHOLDER_BACKGROUND } from '@clip/video';
import { api, errorMessage, usePasteFlow } from '../api';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FilePicker } from '../components/FilePicker';
import { Modal } from '../components/Modal';
import { PastePrompt } from '../components/PastePrompt';
import { RigPreview } from '../components/RigPreview';
import { CharacterThumb } from '../components/Thumbs';
import { IMAGE_ACCEPT, checkImageFile } from '../imageFile';
import { VOICE_LABEL } from '../labels';
import { useToast } from '../toast';

const LOCK_WARNING = 'ล็อกแล้วจะแก้หน้าตาไม่ได้ (แก้เสียงได้)';
const VOICE_BOUND = 50;

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="slider-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={-VOICE_BOUND} max={VOICE_BOUND} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id}>{value > 0 ? `+${value}` : value}%</output>
    </div>
  );
}

function VoiceSection({ character, name, onSaved }: { character: Character; name: string; onSaved: (c: Character) => void }) {
  const notify = useToast();
  const [voice, setVoice] = useState<CharacterVoice>(character.voice);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const selectId = useId();

  async function test() {
    setTesting(true);
    try {
      const { file } = await api.post<{ file: string }>(`/api/characters/${character.id}/voice-test`, {
        text: `สวัสดีครับ ผมชื่อ ${name.trim() || character.name}`,
        voice,
      });
      await new Audio(`/files/audio/${file}`).play();
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      onSaved(await api.put<Character>(`/api/characters/${character.id}`, { voice }));
      notify('success', 'บันทึกเสียงแล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (voice.provider !== 'azure') {
    return (
      <section className="detail-section" aria-label="เสียงตัวละคร">
        <h3>เสียงพากย์</h3>
        <p>ยังไม่รองรับการแก้ไขเสียง Gemini ในหน้านี้</p>
      </section>
    );
  }

  return (
    <section className="detail-section" aria-label="เสียงตัวละคร">
      <h3>เสียงพากย์</h3>
      <div className="field">
        <label htmlFor={selectId}>เสียง</label>
        <select id={selectId} value={voice.voiceName} onChange={(e) => setVoice({ ...voice, voiceName: e.target.value as AzureThaiVoice })}>
          {AZURE_THAI_VOICES.map((v) => (
            <option key={v} value={v}>
              {VOICE_LABEL[v]}
            </option>
          ))}
        </select>
      </div>
      <Slider label="ระดับเสียง" value={voice.pitchPct} onChange={(pitchPct) => setVoice({ ...voice, pitchPct })} />
      <Slider label="ความเร็ว" value={voice.ratePct} onChange={(ratePct) => setVoice({ ...voice, ratePct })} />
      <div className="row">
        <Button loading={testing} onClick={test}>
          ทดสอบเสียง
        </Button>
        <Button variant="primary" loading={saving} onClick={save}>
          บันทึกเสียง
        </Button>
      </div>
    </section>
  );
}

function ReviseSection({ character, onRevised }: { character: Character; onRevised: (c: Character) => void }) {
  const notify = useToast();
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const paste = usePasteFlow<Character>();

  function done(c: Character | undefined) {
    if (!c) return;
    onRevised(c);
    setInstruction('');
    notify('success', 'แก้ตัวละครแล้ว');
  }

  async function revise() {
    setBusy(true);
    try {
      done(await paste.run(() => api.post<Character>(`/api/characters/${character.id}/revise`, { instruction: instruction.trim() })));
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitPaste(text: string) {
    try {
      done(await paste.submit(text));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }

  return (
    <section className="detail-section" aria-label="สั่งแก้หน้าตา">
      <h3>สั่งแก้หน้าตา</h3>
      <div className="idea-row">
        <input
          aria-label="คำสั่งแก้หน้าตา"
          placeholder="เช่น หูใหญ่ขึ้น"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && instruction.trim() && !busy && revise()}
        />
        <Button loading={busy} disabled={!instruction.trim()} onClick={revise}>
          สั่งแก้
        </Button>
      </div>
      {busy && <p className="hint waiting">Claude กำลังแก้ตัวละคร… (1–3 นาที)</p>}
      {paste.pending && <PastePrompt prompt={paste.pending.prompt} onSubmit={submitPaste} onCancel={paste.cancel} />}
    </section>
  );
}

function CharacterDetail({ character, background, onChange }: { character: Character; background: Background; onChange: (c: Character) => void }) {
  const notify = useToast();
  const [name, setName] = useState(character.name);
  const [personality, setPersonality] = useState(character.personality);
  const [savingProfile, setSavingProfile] = useState(false);
  const [confirmLock, setConfirmLock] = useState(false);
  const [locking, setLocking] = useState(false);
  const nameId = useId();
  const personalityId = useId();
  const profileDirty = name !== character.name || personality !== character.personality;

  async function saveProfile() {
    setSavingProfile(true);
    try {
      onChange(await api.put<Character>(`/api/characters/${character.id}`, { name: name.trim(), personality }));
      notify('success', 'บันทึกแล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setSavingProfile(false);
    }
  }

  async function lock() {
    setConfirmLock(false);
    setLocking(true);
    try {
      onChange(await api.post<Character>(`/api/characters/${character.id}/lock`));
      notify('success', 'ล็อกตัวละครแล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setLocking(false);
    }
  }

  return (
    <section className="card character-detail" aria-label={`รายละเอียด ${character.name}`}>
      <RigPreview character={character} background={background} />
      <div className="detail-body">
        <div className="detail-head">
          <h2>{character.name}</h2>
          {character.locked ? (
            <span className="badge badge-locked">🔒 ล็อกแล้ว</span>
          ) : (
            <Button loading={locking} onClick={() => setConfirmLock(true)}>
              ล็อกตัวละคร
            </Button>
          )}
        </div>
        {character.locked && <p className="hint">ตัวละครนี้ล็อกแล้ว แก้หน้าตาไม่ได้ แต่ยังเปลี่ยนชื่อ นิสัย และเสียงได้</p>}

        <section className="detail-section" aria-label="ข้อมูลตัวละคร">
          <div className="field">
            <label htmlFor={nameId}>ชื่อ</label>
            <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={personalityId}>นิสัย</label>
            <textarea id={personalityId} rows={2} value={personality} onChange={(e) => setPersonality(e.target.value)} />
          </div>
          <div className="row end">
            <Button loading={savingProfile} disabled={!profileDirty || !name.trim()} onClick={saveProfile}>
              บันทึกชื่อและนิสัย
            </Button>
          </div>
        </section>

        {!character.locked && <ReviseSection character={character} onRevised={onChange} />}
        <VoiceSection character={character} name={name} onSaved={onChange} />
      </div>

      {confirmLock && (
        <ConfirmDialog title="ล็อกตัวละคร?" message={LOCK_WARNING} confirmLabel="ล็อก" onConfirm={lock} onCancel={() => setConfirmLock(false)} />
      )}
    </section>
  );
}

function GenerateCharacterForm({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Character) => void }) {
  const notify = useToast();
  const [name, setName] = useState('');
  const [personality, setPersonality] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paste = usePasteFlow<Character>();
  const ids = { name: useId(), personality: useId(), description: useId(), image: useId() };

  function pickImage(file: File | undefined) {
    setImage(file ?? null);
    setImageError(file ? checkImageFile(file) : null);
  }

  function done(c: Character | undefined) {
    if (!c) return;
    notify('success', `สร้าง ${c.name} แล้ว`);
    onCreated(c);
  }

  async function generate() {
    const form = new FormData();
    form.set('name', name.trim());
    form.set('personality', personality.trim());
    form.set('description', description.trim());
    if (image) form.set('image', image);
    setBusy(true);
    try {
      done(await paste.run(() => api.post<Character>('/api/characters/generate', form)));
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitPaste(text: string) {
    try {
      done(await paste.submit(text));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }

  if (paste.pending) return <PastePrompt prompt={paste.pending.prompt} onSubmit={submitPaste} onCancel={paste.cancel} />;

  return (
    <Modal title="สร้างตัวละครจากคำบรรยาย" onClose={() => !busy && onClose()}>
      <div className="field">
        <label htmlFor={ids.name}>ชื่อ</label>
        <input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น น้องส้ม" />
      </div>
      <div className="field">
        <label htmlFor={ids.personality}>นิสัย</label>
        <input id={ids.personality} value={personality} onChange={(e) => setPersonality(e.target.value)} placeholder="เช่น ขี้เกียจ แต่ฉลาดแกมโกง" />
      </div>
      <div className="field">
        <label htmlFor={ids.description}>หน้าตา</label>
        <textarea
          id={ids.description}
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="เช่น แมวอ้วนสีส้ม ตากลมโต หูเล็ก ใส่ผ้าพันคอสีแดง หางยาวปลายสีขาว"
        />
      </div>
      <div className="field">
        <label htmlFor={ids.image}>รูปอ้างอิง (ไม่ใส่ก็ได้)</label>
        <FilePicker id={ids.image} accept={IMAGE_ACCEPT} buttonText="เลือกรูป…" fileName={image?.name} disabled={busy} onPick={pickImage} />
        {imageError ? <p className="error-text">{imageError}</p> : <p className="hint">PNG หรือ JPG ไม่เกิน 15MB</p>}
      </div>
      {busy && <p className="waiting-box">Claude กำลังวาดตัวละคร… (1–3 นาที)</p>}
      <div className="row end">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          ยกเลิก
        </Button>
        <Button variant="primary" loading={busy} disabled={!name.trim() || !description.trim() || Boolean(imageError)} onClick={generate}>
          สร้างตัวละคร
        </Button>
      </div>
    </Modal>
  );
}

export function Characters() {
  const { id } = useParams();
  const navigate = useNavigate();
  const notify = useToast();
  const [characters, setCharacters] = useState<Character[] | null>(null);
  const [backgrounds, setBackgrounds] = useState<Background[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api
      .get<Character[]>('/api/characters')
      .then(setCharacters)
      .catch((e) => {
        setCharacters([]);
        notify('error', errorMessage(e));
      });
    api
      .get<Background[]>('/api/backgrounds')
      .then(setBackgrounds)
      .catch(() => setBackgrounds([]));
  }, [notify]);

  const selected = characters?.find((c) => c.id === id);
  const replace = (c: Character) => setCharacters((list) => list?.map((x) => (x.id === c.id ? c : x)) ?? [c]);

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1>ตัวละคร</h1>
          <p className="muted">บรรยายตัวละครเป็นภาษาไทย แล้วให้ Claude วาดให้ ลองท่าทางและเสียงก่อนล็อก</p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)}>
          สร้างตัวละครจากคำบรรยาย
        </Button>
      </header>

      {characters && characters.length === 0 && <div className="card empty">ยังไม่มีตัวละคร กดปุ่มด้านบนเพื่อสร้างตัวแรก</div>}
      <div className="char-grid">
        {characters?.map((c) => (
          <button
            key={c.id}
            type="button"
            className="card char-card"
            aria-pressed={c.id === id}
            onClick={() => navigate(`/characters/${c.id}`)}
          >
            <span className="char-thumb">
              <CharacterThumb character={c} height={130} />
            </span>
            <span className="char-name">
              {c.locked && <span aria-label="ล็อกแล้ว">🔒 </span>}
              {c.name}
            </span>
          </button>
        ))}
      </div>

      {characters && id && !selected && <div className="card empty">ไม่พบตัวละครนี้</div>}
      {selected && (
        <CharacterDetail key={selected.id} character={selected} background={backgrounds[0] ?? PLACEHOLDER_BACKGROUND} onChange={replace} />
      )}
      {characters && !id && characters.length > 0 && <p className="hint center">เลือกตัวละครเพื่อดูท่าทาง แก้ไข และตั้งเสียง</p>}

      {creating && (
        <GenerateCharacterForm
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCharacters((list) => [...(list ?? []), c]);
            setCreating(false);
            navigate(`/characters/${c.id}`);
          }}
        />
      )}
    </div>
  );
}

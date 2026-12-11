import { useEffect, useId, useState } from 'react';
import type { Background } from '@clip/core';
import { api, errorMessage, usePasteFlow } from '../api';
import { Button } from '../components/Button';
import { FilePicker } from '../components/FilePicker';
import { Modal } from '../components/Modal';
import { PastePrompt } from '../components/PastePrompt';
import { ImagePromptCard } from '../components/ImagePromptCard';
import { BackgroundThumb } from '../components/Thumbs';
import { BACKGROUND_IMAGE_RULES, checkImageFile } from '../imageFile';
import { useToast } from '../toast';

const splitTags = (raw: string) =>
  raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

type FormProps = { onClose: () => void; onCreated: (b: Background) => void };

function NameAndTags({ name, tags, setName, setTags }: { name: string; tags: string; setName: (v: string) => void; setTags: (v: string) => void }) {
  const nameId = useId();
  const tagsId = useId();
  return (
    <>
      <div className="field">
        <label htmlFor={nameId}>ชื่อฉาก</label>
        <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น ห้องนอนตอนกลางคืน" />
      </div>
      <div className="field">
        <label htmlFor={tagsId}>แท็ก (คั่นด้วยจุลภาค)</label>
        <input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="เช่น บ้าน, กลางคืน, ในร่ม" />
      </div>
    </>
  );
}

function GenerateBackgroundForm({ onClose, onCreated }: FormProps) {
  const notify = useToast();
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const paste = usePasteFlow<Background>();
  const descriptionId = useId();

  function done(b: Background | undefined) {
    if (!b) return;
    notify('success', `สร้างฉาก ${b.name} แล้ว`);
    onCreated(b);
  }

  async function generate() {
    setBusy(true);
    try {
      done(
        await paste.run(() =>
          api.post<Background>('/api/backgrounds/generate', { name: name.trim(), description: description.trim(), tags: splitTags(tags) }),
        ),
      );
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
    <Modal title="สร้างฉากจากคำบรรยาย" onClose={() => !busy && onClose()}>
      <NameAndTags name={name} tags={tags} setName={setName} setTags={setTags} />
      <div className="field">
        <label htmlFor={descriptionId}>คำบรรยายฉาก</label>
        <textarea
          id={descriptionId}
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="เช่น ห้องนอนเด็กตอนกลางคืน มีเตียงไม้ หน้าต่างเห็นพระจันทร์ ตุ๊กตาหมีบนชั้น"
        />
      </div>
      {busy && <p className="waiting-box">Claude กำลังวาดฉาก… (1–3 นาที)</p>}
      <div className="row end">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          ยกเลิก
        </Button>
        <Button variant="primary" loading={busy} disabled={!name.trim() || !description.trim()} onClick={generate}>
          สร้างฉาก
        </Button>
      </div>
    </Modal>
  );
}

function RequestBackgroundForm({ onClose, onCreated }: FormProps) {
  const notify = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Background | null>(null);
  const nameId = useId();
  const descriptionId = useId();

  async function request() {
    setBusy(true);
    try {
      setCreated(await api.post<Background>('/api/backgrounds/request', { name: name.trim(), description: description.trim() }));
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Modal title={`ฉาก ${created.name}`} onClose={() => onCreated(created)}>
        <ImagePromptCard background={created} onUploaded={onCreated} />
        <div className="row end">
          <Button variant="ghost" onClick={() => onCreated(created)}>
            ไว้ทีหลัง
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="เพิ่มฉากใหม่" onClose={() => !busy && onClose()}>
      <div className="field">
        <label htmlFor={nameId}>ชื่อ</label>
        <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น ห้องนอนตอนกลางคืน" />
      </div>
      <div className="field">
        <label htmlFor={descriptionId}>คำบรรยายภาษาไทย</label>
        <textarea id={descriptionId} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="เช่น ห้องนอนเด็กตอนกลางคืน มีเตียงไม้ หน้าต่างเห็นพระจันทร์" />
      </div>
      <div className="row end">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          ยกเลิก
        </Button>
        <Button variant="primary" loading={busy} disabled={!name.trim() || !description.trim()} onClick={request}>
          สร้าง prompt
        </Button>
      </div>
    </Modal>
  );
}

function UploadBackgroundForm({ onClose, onCreated }: FormProps) {
  const notify = useToast();
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileId = useId();

  function pick(f: File | undefined) {
    setFile(f ?? null);
    setFileError(f ? checkImageFile(f, BACKGROUND_IMAGE_RULES) : null);
  }

  async function upload() {
    if (!file) return;
    const form = new FormData();
    form.set('name', name.trim());
    form.set('tags', tags);
    form.set('file', file);
    setBusy(true);
    try {
      const { background: b, warning } = await api.post<{ background: Background; warning?: string }>('/api/backgrounds/upload', form);
      notify('success', `เพิ่มฉาก ${b.name} แล้ว`);
      if (warning) notify('warning', warning);
      onCreated(b);
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="อัปโหลดรูปฉาก" onClose={() => !busy && onClose()}>
      <NameAndTags name={name} tags={tags} setName={setName} setTags={setTags} />
      <div className="field">
        <label htmlFor={fileId}>ไฟล์รูป (PNG/JPG/WebP)</label>
        <FilePicker id={fileId} accept={BACKGROUND_IMAGE_RULES.accept} buttonText="เลือกรูป…" fileName={file?.name} disabled={busy} onPick={pick} />
        {fileError ? <p className="error-text">{fileError}</p> : <p className="hint">แนวตั้ง 9:16 ดีที่สุด ไม่เกิน 20MB</p>}
      </div>
      <div className="row end">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          ยกเลิก
        </Button>
        <Button variant="primary" loading={busy} disabled={!name.trim() || !file || Boolean(fileError)} onClick={upload}>
          อัปโหลด
        </Button>
      </div>
    </Modal>
  );
}

export function Backgrounds() {
  const notify = useToast();
  const [backgrounds, setBackgrounds] = useState<Background[] | null>(null);
  const [form, setForm] = useState<'request' | 'generate' | 'upload' | null>(null);

  useEffect(() => {
    api
      .get<Background[]>('/api/backgrounds')
      .then(setBackgrounds)
      .catch((e) => {
        setBackgrounds([]);
        notify('error', errorMessage(e));
      });
  }, [notify]);

  const added = (b: Background) => {
    setBackgrounds((list) => {
      const l = list ?? [];
      return l.some((x) => x.id === b.id) ? l.map((x) => (x.id === b.id ? b : x)) : [...l, b];
    });
    setForm(null);
  };

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1>ฉากหลัง</h1>
          <p className="muted">ให้ Claude วาดฉากจากคำบรรยาย หรืออัปโหลดรูปของคุณเอง</p>
        </div>
        <div className="row">
          <Button onClick={() => setForm('upload')}>อัปโหลดรูปฉาก</Button>
          <Button onClick={() => setForm('generate')}>สร้างด้วย AI (SVG)</Button>
          <Button variant="primary" onClick={() => setForm('request')}>
            เพิ่มฉากใหม่
          </Button>
        </div>
      </header>

      {backgrounds && backgrounds.length === 0 && <div className="card empty">ยังไม่มีฉากหลัง</div>}
      <div className="bg-grid">
        {backgrounds?.map((b) => (
          <article key={b.id} className={`card bg-card${b.status === 'waiting' ? ' bg-card-waiting' : ''}`}>
            {b.status === 'waiting' ? <span className="badge-waiting">รอภาพ</span> : <BackgroundThumb background={b} width={160} />}
            <h3>{b.name}</h3>
            {b.status === 'waiting' && <ImagePromptCard background={b} onUploaded={added} />}
            {b.tags.length > 0 && (
              <div className="chips">
                {b.tags.map((t) => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>

      {form === 'request' && <RequestBackgroundForm onClose={() => setForm(null)} onCreated={added} />}
      {form === 'generate' && <GenerateBackgroundForm onClose={() => setForm(null)} onCreated={added} />}
      {form === 'upload' && <UploadBackgroundForm onClose={() => setForm(null)} onCreated={added} />}
    </div>
  );
}

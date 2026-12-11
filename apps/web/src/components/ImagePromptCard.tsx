import { useId, useState } from 'react';
import type { Background } from '@clip/core';
import { api, errorMessage } from '../api';
import { copyText } from '../clipboard';
import { useToast } from '../toast';
import { Button } from './Button';
import { FilePicker } from './FilePicker';

// The server validates type, size and resolution (PNG/JPG/WebP, up to 20 MB) and answers in Thai.
const ACCEPT = 'image/png,image/jpeg,image/webp';

type Props = { background: Background; onUploaded: (b: Background) => void };

/** Prompt to copy into the Gemini app, plus the place to drop the generated image back. */
export function ImagePromptCard({ background, onUploaded }: Props) {
  const notify = useToast();
  const fileId = useId();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  async function copy() {
    if (await copyText(background.prompt)) notify('success', 'คัดลอกแล้ว นำไปวางในแอป Gemini');
    else notify('error', 'คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง');
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    setBusy(true);
    try {
      const { background: b, warning } = await api.post<{ background: Background; warning?: string }>(`/api/backgrounds/${background.id}/image`, form);
      notify('success', `ใส่ภาพให้ฉาก ${b.name} แล้ว`);
      if (warning) notify('warning', warning);
      onUploaded(b);
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`prompt-card${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void upload(e.dataTransfer.files?.[0]);
      }}
    >
      <textarea readOnly rows={4} aria-label={`prompt ของ ${background.name}`} value={background.prompt} onFocus={(e) => e.currentTarget.select()} />
      <Button onClick={() => void copy()}>📋 คัดลอก prompt</Button>
      <p className="hint">สร้างภาพในแอป Gemini แล้วดาวน์โหลดมาวางที่นี่</p>
      <FilePicker id={fileId} accept={ACCEPT} buttonText="เลือกรูป…" disabled={busy} onPick={(f) => void upload(f)} />
    </div>
  );
}

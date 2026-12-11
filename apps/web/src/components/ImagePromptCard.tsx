import { useId, useState } from 'react';
import type { Background } from '@clip/core';
import { api, errorMessage } from '../api';
import { copyText } from '../clipboard';
import { useToast } from '../toast';
import { BACKGROUND_IMAGE_RULES, checkImageFile } from '../imageFile';
import { Button } from './Button';
import { FilePicker } from './FilePicker';


type Props = { background: Background; onUploaded: (b: Background) => void; disabled?: boolean };

/** Prompt to copy into the Gemini app, plus the place to drop the generated image back. */
export function ImagePromptCard({ background, onUploaded, disabled }: Props) {
  const notify = useToast();
  const fileId = useId();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  async function copy() {
    if (await copyText(background.prompt)) notify('success', 'คัดลอกแล้ว นำไปวางในแอป Gemini');
    else notify('error', 'คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง');
  }

  async function upload(file: File | undefined) {
    if (!file || disabled) return;
    const problem = checkImageFile(file, BACKGROUND_IMAGE_RULES);
    setFileError(problem);
    if (problem) return;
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
      <FilePicker id={fileId} accept={BACKGROUND_IMAGE_RULES.accept} buttonText="เลือกรูป…" disabled={busy || disabled} onPick={(f) => void upload(f)} />
      {fileError && <p className="error-text">{fileError}</p>}
    </div>
  );
}

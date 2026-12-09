import { useState } from 'react';
import { Button } from './Button';

type Props = {
  prompt: string;
  onSubmit: (pastedResponse: string) => void | Promise<unknown>;
  onCancel?: () => void;
};

export function PastePrompt({ prompt, onSubmit, onCancel }: Props) {
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      /* clipboard blocked: the textarea can still be selected by hand */
    }
  }

  async function submit() {
    setBusy(true);
    try {
      await onSubmit(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="paste-title">
        <h2 id="paste-title">คัดลอกวางเอง</h2>
        <p className="hint">วางคำถามนี้ในแอป Claude หรือ Gemini แล้วคัดลอกคำตอบ JSON กลับมา</p>
        <textarea className="mono" readOnly rows={8} value={prompt} aria-label="คำถามสำหรับ AI" />
        <div className="row">
          <Button onClick={copy}>{copied ? 'คัดลอกแล้ว ✓' : 'คัดลอก'}</Button>
        </div>
        <textarea
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="วางคำตอบ JSON ที่นี่"
          aria-label="วางคำตอบ JSON ที่นี่"
        />
        <div className="row end">
          {onCancel && <Button variant="ghost" onClick={onCancel}>ยกเลิก</Button>}
          <Button variant="primary" loading={busy} disabled={!text.trim()} onClick={submit}>
            ส่ง
          </Button>
        </div>
      </div>
    </div>
  );
}

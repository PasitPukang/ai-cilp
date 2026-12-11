import type { Ref } from 'react';

type Props = {
  id: string;
  accept: string;
  buttonText: string;
  fileName?: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onPick: (file: File | undefined) => void;
};

/** A file input shown as a Thai button plus the chosen file's name (the native one shows the browser's language). */
export function FilePicker({ id, accept, buttonText, fileName, disabled, inputRef, onPick }: Props) {
  return (
    <div className="file-picker">
      <input id={id} ref={inputRef} type="file" className="visually-hidden" accept={accept} disabled={disabled} onChange={(e) => onPick(e.target.files?.[0])} />
      <label htmlFor={id} className="btn btn-secondary" aria-disabled={disabled || undefined}>
        {buttonText}
      </label>
      <span className="hint">{fileName ?? 'ยังไม่ได้เลือกไฟล์'}</span>
    </div>
  );
}

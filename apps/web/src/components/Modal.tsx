import { useId, type ReactNode } from 'react';

type Props = { title: string; onClose: () => void; children: ReactNode };

/** A titled dialog for forms; Escape closes it. */
export function Modal({ title, onClose, children }: Props) {
  const titleId = useId();
  return (
    <div className="modal-backdrop" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

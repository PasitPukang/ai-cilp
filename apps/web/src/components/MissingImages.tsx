import type { Background } from '@clip/core';
import { ImagePromptCard } from './ImagePromptCard';

type Props = { missing: Background[]; onUploaded: (b: Background) => void; disabled?: boolean };

/** Waiting backgrounds the episode uses; rendering stays blocked until each has its image. */
export function MissingImages({ missing, onUploaded, disabled }: Props) {
  if (missing.length === 0) return null;
  return (
    <section className="card missing-bar" aria-label="ภาพที่ยังขาด">
      <h2>ภาพที่ยังขาด {missing.length} รูป</h2>
      {missing.map((b) => (
        <div key={b.id} className="missing-item">
          <strong>{b.name}</strong>
          <ImagePromptCard background={b} onUploaded={onUploaded} disabled={disabled} />
        </div>
      ))}
    </section>
  );
}

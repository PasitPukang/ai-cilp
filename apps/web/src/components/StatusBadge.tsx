import type { EpisodeStatus } from '@clip/core';

export const STATUS_LABEL: Record<EpisodeStatus, string> = {
  draft: 'ร่าง',
  edited: 'แก้แล้ว',
  rendering: 'กำลังเรนเดอร์',
  done: 'เสร็จ',
  posted: 'โพสต์แล้ว',
};

export function StatusBadge({ status }: { status: EpisodeStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      {status === 'rendering' && <span className="pulse-dot" aria-hidden="true" />}
      {STATUS_LABEL[status]}
    </span>
  );
}

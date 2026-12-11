import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import type { Repos } from './db/repos';

export const SEED_SERIES_NAME = 'ซีรีส์ทดลอง';

const SEED_BIBLE =
  'ซีรีส์ทดลองสำหรับลองใช้ระบบ น้องเหลืองกับน้องฟ้าเป็นเพื่อนซี้ที่อยู่ในห้องทดลองเล็ก ๆ ' +
  'น้องเหลืองชอบลองของใหม่จนเรื่องวุ่น ส่วนน้องฟ้าคอยแซวและช่วยแก้สถานการณ์ เรื่องสั้น อบอุ่น และตลกแบบเป็นมิตร';

/** First boot (no series yet): placeholder characters ph-a/ph-b, background ph-bg and one test series. */
export function seed(repos: Repos): void {
  if (repos.series.list().length > 0) return;
  for (const { id, createdAt: _createdAt, ...character } of PLACEHOLDER_CHARACTERS) {
    if (!repos.characters.get(id)) repos.characters.create(character, id);
  }
  const { id: bgId, ...background } = PLACEHOLDER_BACKGROUND;
  if (!repos.backgrounds.get(bgId)) repos.backgrounds.create(background, bgId);
  repos.series.create({
    name: SEED_SERIES_NAME,
    bible: SEED_BIBLE,
    styleGuide: '',
    characterIds: PLACEHOLDER_CHARACTERS.map((c) => c.id),
    captionTemplate: '',
    subtitleStyle: { fontSize: 84, topPx: 260, position: 'top' },
  });
}

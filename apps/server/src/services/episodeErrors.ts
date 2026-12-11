export const RENDERING_MESSAGE = 'กำลังเรนเดอร์ตอนนี้อยู่ รอให้เสร็จก่อนแก้บท';

/** The episode is being rendered, so its script must not change; the API maps it to 409. */
export class EpisodeRenderingError extends Error {
  constructor() {
    super(RENDERING_MESSAGE);
    this.name = 'EpisodeRenderingError';
  }
}

/** Rendering is refused while background images are still missing; the API maps it to 409. */
export class MissingBackgroundImagesError extends Error {
  constructor(count: number) {
    super(`ยังขาดภาพฉากหลัง ${count} รูป อัปโหลดให้ครบก่อนเรนเดอร์`);
    this.name = 'MissingBackgroundImagesError';
  }
}

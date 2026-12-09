/** Same rules and messages as the server's image upload check, so the user hears about it before uploading. */
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/png,image/jpeg';

const IMAGE_NAME = /\.(png|jpe?g)$/i;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

/** Thai error message, or null when the file is a PNG/JPG of at most 15 MB. */
export function checkImageFile(file: File): string | null {
  if (!IMAGE_NAME.test(file.name) || (file.type && !IMAGE_TYPES.has(file.type))) return 'รองรับเฉพาะไฟล์ PNG หรือ JPG';
  if (file.size > MAX_IMAGE_BYTES) return 'ไฟล์ใหญ่เกิน 15MB';
  return null;
}

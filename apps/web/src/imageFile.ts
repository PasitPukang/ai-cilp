/** Client-side pre-check of an image upload, using the same rules and Thai messages as the server route it feeds. */
export type ImageRules = { maxBytes: number; extensions: RegExp; types: Set<string>; accept: string; typeMessage: string; sizeMessage: string };

/** Characters route: PNG/JPG, 15 MB. */
export const CHARACTER_IMAGE_RULES: ImageRules = {
  maxBytes: 15 * 1024 * 1024,
  extensions: /\.(png|jpe?g)$/i,
  types: new Set(['image/png', 'image/jpeg']),
  accept: 'image/png,image/jpeg',
  typeMessage: 'รองรับเฉพาะไฟล์ PNG หรือ JPG',
  sizeMessage: 'ไฟล์ใหญ่เกิน 15MB',
};

/** Background routes: PNG/JPG/WebP, 20 MB. */
export const BACKGROUND_IMAGE_RULES: ImageRules = {
  maxBytes: 20 * 1024 * 1024,
  extensions: /\.(png|jpe?g|webp)$/i,
  types: new Set(['image/png', 'image/jpeg', 'image/webp']),
  accept: 'image/png,image/jpeg,image/webp,.webp',
  typeMessage: 'รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP',
  sizeMessage: 'ไฟล์ใหญ่เกิน 20MB',
};

export const MAX_IMAGE_BYTES = CHARACTER_IMAGE_RULES.maxBytes;
export const IMAGE_ACCEPT = CHARACTER_IMAGE_RULES.accept;

/** Thai error message, or null when the file passes the rules (default: the characters rules). */
export function checkImageFile(file: File, rules: ImageRules = CHARACTER_IMAGE_RULES): string | null {
  if (!rules.extensions.test(file.name) || (file.type && !rules.types.has(file.type))) return rules.typeMessage;
  if (file.size > rules.maxBytes) return rules.sizeMessage;
  return null;
}

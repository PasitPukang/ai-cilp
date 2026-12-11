const SUFFIX =
  'Flat 2D vector illustration, clean shapes, soft gradient shading, soft ambient light, gentle depth, vertical 9:16 composition, slightly wider than the frame, no people, no characters, no text, no watermark.';

/** English image-generation prompt for a library background (the user pastes it into an image tool). */
export function buildImagePrompt(description: string, styleGuide: string): string {
  const strip = (s: string) => s.trim().replace(/\.+$/, '');
  return [strip(description), strip(styleGuide)]
    .filter((p) => p.length > 0)
    .map((p) => `${p}.`)
    .concat(SUFFIX)
    .join(' ');
}

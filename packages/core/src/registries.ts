export const EXPRESSIONS = ['normal', 'happy', 'smug', 'angry', 'sad', 'shocked', 'crying'] as const;
export type Expression = (typeof EXPRESSIONS)[number];

export const ACTIONS = ['idle', 'point', 'wave', 'walk_in', 'walk_out'] as const;
export type Action = (typeof ACTIONS)[number];

export const EFFECTS = ['tears', 'sweat', 'anger_mark', 'shock_lines'] as const;
export type Effect = (typeof EFFECTS)[number];

export const CAMERAS = ['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'shake'] as const;
export type Camera = (typeof CAMERAS)[number];

export const SLOTS = ['left', 'center', 'right'] as const;
export type Slot = (typeof SLOTS)[number];
export const SLOT_X: Record<Slot, number> = { left: 270, center: 540, right: 810 };

export const AZURE_THAI_VOICES = [
  'th-TH-PremwadeeNeural',
  'th-TH-NiwatNeural',
  'th-TH-AcharaNeural',
] as const;
export type AzureThaiVoice = (typeof AZURE_THAI_VOICES)[number];

export const FPS = 30;
export const VIDEO = { width: 1080, height: 1920 } as const;

/** Reserved speaker id for narration lines; never a character, never moves a mouth. */
export const NARRATOR_ID = 'narrator';

export const LINE_KINDS = ['narration', 'dialogue'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

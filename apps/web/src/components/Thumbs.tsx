import type { Background as BackgroundData, Character } from '@clip/core';
import { RIG_CANVAS, VIDEO } from '@clip/core';
import { Background, CharacterView, NEUTRAL_POSE } from '@clip/video';

/** Full-body still of a character (normal face, neutral pose). */
export function CharacterThumb({ character, height }: { character: Character; height: number }) {
  return (
    <CharacterView rig={character.rig} pose={NEUTRAL_POSE} expression="normal" mouth={0} blinking={false} facing="right" height={height} />
  );
}

/** The character's head, cropped around the face, with a given mouth shape. */
export function MouthThumb({ character, mouth, size }: { character: Character; mouth: number; size: number }) {
  const height = size * 4;
  const unit = height / RIG_CANVAS.height;
  const [ax, ay] = character.rig.face.anchor;
  const left = size / 2 - ax * unit;
  const top = size / 2 - (ay + 20) * unit;
  return (
    <div className="mouth-thumb" style={{ width: size, height: size }}>
      <div style={{ position: 'absolute', left, top }}>
        <CharacterView rig={character.rig} pose={NEUTRAL_POSE} expression="normal" mouth={mouth} blinking={false} facing="right" height={height} />
      </div>
    </div>
  );
}

/** A background as it appears in a 9:16 frame (the middle 1080 px of the layers), scaled to `width`. */
export function BackgroundThumb({ background, width }: { background: BackgroundData; width: number }) {
  const scale = width / VIDEO.width;
  return (
    <div className="bg-thumb" style={{ width, height: (width * VIDEO.height) / VIDEO.width }}>
      <div style={{ width: VIDEO.width, height: VIDEO.height, transform: `scale(${scale})`, transformOrigin: '0 0', position: 'relative', overflow: 'hidden' }}>
        {background.kind === 'image' && background.imageFile ? (
          <img src={`/files/uploads/${background.imageFile}`} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <Background background={background} assetBaseUrl="" cameraX={0} />
        )}
      </div>
    </div>
  );
}

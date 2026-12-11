import type { Camera } from '@clip/core';

export type CameraTransform = { scale: number; x: number; y: number };

const ZOOM = 0.15;
const PAN_PX = 110;
const SHAKE_PX = 8;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Deterministic pseudo-random in [-1, 1] for an integer frame and channel. */
function jitter(frame: number, channel: number): number {
  const s = Math.sin(Math.floor(frame) * 12.9898 + channel * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** progress is 0..1 within the shot; x/y are px in video space. */
export function cameraTransform(camera: Camera, progress: number, frame: number): CameraTransform {
  const p = clamp01(progress);
  switch (camera) {
    case 'zoom_in':
      return { scale: 1 + ZOOM * p, x: 0, y: 0 };
    case 'zoom_out':
      return { scale: 1 + ZOOM * (1 - p), x: 0, y: 0 };
    case 'pan_left':
      return { scale: 1, x: -PAN_PX * p, y: 0 };
    case 'pan_right':
      return { scale: 1, x: PAN_PX * p, y: 0 };
    case 'shake':
      return { scale: 1, x: jitter(frame, 1) * SHAKE_PX, y: jitter(frame, 2) * SHAKE_PX };
    case 'static':
      return { scale: 1, x: 0, y: 0 };
  }
}

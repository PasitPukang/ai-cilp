import React from 'react';
import type { Effect } from '@clip/core';
import { interpolate, useCurrentFrame } from 'remotion';

export type EffectsProps = {
  effects: Effect[];
  /** head centre in video px */
  x: number;
  y: number;
  /** head radius in px */
  radius: number;
};

const INK = '#222';

function Tears({ r, f }: { r: number; f: number }) {
  const t = (f % 24) / 24;
  const drop = (side: number, phase: number) => {
    const p = (t + phase) % 1;
    return (
      <path
        key={side}
        transform={`translate(${side * r * 0.45} ${r * 0.1 + p * r * 0.9})`}
        opacity={interpolate(p, [0, 0.15, 0.85, 1], [0, 1, 1, 0])}
        d="M0 -16 Q-12 4 0 14 Q12 4 0 -16Z"
        fill="#6ec6ff"
        stroke={INK}
        strokeWidth={3}
      />
    );
  };
  return <g>{drop(-1, 0)}{drop(1, 0.5)}</g>;
}

function Sweat({ r, f }: { r: number; f: number }) {
  const p = (f % 36) / 36;
  return (
    <path
      transform={`translate(${r * 0.95} ${-r * 0.6 + p * r * 0.5})`}
      opacity={interpolate(p, [0, 0.2, 0.8, 1], [0, 1, 1, 0])}
      d="M0 -26 Q-18 6 0 20 Q18 6 0 -26Z"
      fill="#bfe8ff"
      stroke={INK}
      strokeWidth={4}
    />
  );
}

function AngerMark({ r, f }: { r: number; f: number }) {
  const s = 1 + 0.18 * Math.sin((f / 30) * 2 * Math.PI * 3);
  const arc = (a: string) => <path d={a} fill="none" stroke="#e5252a" strokeWidth={9} strokeLinecap="round" />;
  return (
    <g transform={`translate(${r * 0.85} ${-r * 0.95}) scale(${s})`}>
      {arc('M-22 -8 Q-8 -8 -8 -22')}
      {arc('M22 -8 Q8 -8 8 -22')}
      {arc('M-22 8 Q-8 8 -8 22')}
      {arc('M22 8 Q8 8 8 22')}
    </g>
  );
}

function ShockLines({ r, f }: { r: number; f: number }) {
  const out = 6 * Math.sin((f / 30) * 2 * Math.PI * 4);
  const rays = [-60, -35, -10, 10, 35, 60].map((deg) => {
    const a = ((deg - 90) * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const r1 = r * 1.15 + out;
    const r2 = r * 1.15 + 44 + out;
    return (
      <line key={deg} x1={c * r1} y1={s * r1} x2={c * r2} y2={s * r2} stroke={INK} strokeWidth={7} strokeLinecap="round" />
    );
  });
  return <g>{rays}</g>;
}

const DRAW: Record<Effect, React.FC<{ r: number; f: number }>> = {
  tears: Tears,
  sweat: Sweat,
  anger_mark: AngerMark,
  shock_lines: ShockLines,
};

/** Simple looping SVG overlays around a head; the frame is the one of the enclosing Sequence. */
export const Effects: React.FC<EffectsProps> = ({ effects, x, y, radius }) => {
  const f = useCurrentFrame();
  if (effects.length === 0) return null;
  return (
    <svg width={1080} height={1920} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
      <g transform={`translate(${x} ${y})`}>
        {effects.map((e) => {
          const Draw = DRAW[e];
          return <Draw key={e} r={radius} f={f} />;
        })}
      </g>
    </svg>
  );
};

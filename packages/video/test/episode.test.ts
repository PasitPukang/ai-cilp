import { describe, expect, it } from 'vitest';
import { buildTimeline, type Script } from '@clip/core';
import { DEFAULT_EPISODE_PROPS, calculateEpisodeMetadata, cameraTransform, stateAt } from '../src';

const script = DEFAULT_EPISODE_PROPS.script;

describe('cameraTransform', () => {
  it('zooms 1 -> 1.15 and back', () => {
    expect(cameraTransform('zoom_in', 0, 0).scale).toBe(1);
    expect(cameraTransform('zoom_in', 1, 0).scale).toBeCloseTo(1.15);
    expect(cameraTransform('zoom_out', 0, 0).scale).toBeCloseTo(1.15);
    expect(cameraTransform('zoom_out', 1, 0).scale).toBe(1);
  });
  it('pans +-110px', () => {
    expect(cameraTransform('pan_left', 1, 0).x).toBe(-110);
    expect(cameraTransform('pan_right', 1, 0).x).toBe(110);
    expect(cameraTransform('pan_right', 0, 0).x).toBe(0);
  });
  it('static is identity', () => {
    expect(cameraTransform('static', 0.5, 10)).toEqual({ scale: 1, x: 0, y: 0 });
  });
  it('shake is deterministic per frame, bounded, and varies between frames', () => {
    expect(cameraTransform('shake', 0.3, 7)).toEqual(cameraTransform('shake', 0.9, 7));
    const samples = Array.from({ length: 60 }, (_, f) => cameraTransform('shake', 0, f));
    expect(samples.every((s) => Math.abs(s.x) <= 8 && Math.abs(s.y) <= 8 && s.scale === 1)).toBe(true);
    expect(new Set(samples.map((s) => s.x)).size).toBeGreaterThan(10);
  });
});

describe('calculateEpisodeMetadata', () => {
  it('is 1080x1920 at 30fps with the timeline duration', () => {
    const m = calculateEpisodeMetadata({ script });
    expect(m).toEqual({ durationInFrames: buildTimeline(script, 30).durationInFrames, fps: 30, width: 1080, height: 1920 });
    expect(m.durationInFrames).toBeGreaterThan(0);
  });
});

describe('stateAt', () => {
  it('uses the explicit state of the line', () => {
    expect(stateAt(script, 0, 1, 'ph-a')).toEqual({ expression: 'normal', action: 'point' });
  });
  it('carries the previous line state forward when absent', () => {
    // shot 1 (index 1): ph-b is explicit in line 0 only
    expect(stateAt(script, 1, 1, 'ph-b')).toEqual({ expression: 'angry', action: 'idle' });
    expect(stateAt(script, 1, 1, 'ph-a')).toEqual({ expression: 'crying', action: 'idle' });
  });
  it('defaults to normal/idle and does not leak across shots', () => {
    const s: Script = structuredClone(script);
    s.shots[1].lines[0].states = [];
    expect(stateAt(s, 1, 0, 'ph-a')).toEqual({ expression: 'normal', action: 'idle' });
    expect(stateAt(script, 0, 0, 'unknown')).toEqual({ expression: 'normal', action: 'idle' });
  });
});

describe('library barrel', () => {
  it('does not reach any .css import from index.ts', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = await import('node:path');
    const src = path.resolve(__dirname, '../src');
    const seen = new Set<string>();
    const css: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:from\s+|import\s+)['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (spec.endsWith('.css')) css.push(`${path.basename(file)} -> ${spec}`);
        if (!spec.startsWith('.')) continue;
        const base = path.resolve(path.dirname(file), spec);
        const next = ['.ts', '.tsx'].map((e) => base + e).find(existsSync);
        if (next) visit(next);
      }
    };
    visit(path.join(src, 'index.ts'));
    expect(seen.size).toBeGreaterThan(5);
    expect(css).toEqual([]);
  });
});

describe('package exports', () => {
  it('exposes ./fonts pointing at an existing file', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(__dirname, '..');
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.exports['./fonts']).toBe('./src/fonts.ts');
    expect(existsSync(path.join(root, pkg.exports['./fonts']))).toBe(true);
  });
});

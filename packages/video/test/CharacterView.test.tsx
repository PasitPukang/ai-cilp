import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CharacterView, NEUTRAL_POSE, PLACEHOLDER_CHARACTERS } from '../src';

const rig = PLACEHOLDER_CHARACTERS[0].rig;
const render = (over: Partial<React.ComponentProps<typeof CharacterView>> = {}) =>
  renderToStaticMarkup(
    <CharacterView rig={rig} pose={NEUTRAL_POSE} expression="normal" mouth={0} blinking={false} facing="right" height={800} {...over} />,
  );

describe('CharacterView', () => {
  it('renders a 400x800 svg with nested bone groups and rotates by pose', () => {
    const html = render({ pose: { ...NEUTRAL_POSE, rotations: { arm_r_upper: -70 } } });
    expect(html).toContain('viewBox="0 0 400 800"');
    expect(html).toContain('data-bone="arm_r_lower"');
    expect(html).toContain('rotate(-70 250 340)');
    expect(html.indexOf('data-bone="torso"')).toBeLessThan(html.indexOf('data-bone="head"'));
  });

  it('mirrors for facing left, swaps eyes for blink lines, clamps mouth', () => {
    expect(render({ facing: 'right' })).not.toContain('scale(-1 1)');
    expect(render({ facing: 'left' })).toContain('scale(-1 1)');
    const blink = render({ blinking: true });
    expect(blink).toContain('<line x1="-56" y1="0" x2="-24" y2="0"');
    expect(blink).toContain('<line x1="24" y1="0" x2="56" y2="0"');
    expect(blink).not.toContain(rig.face.eyes.normal);
    const open = render({ blinking: false });
    expect(open).toContain(rig.face.eyes.normal);
    expect(open).not.toContain('<line x1="-56"');
    expect(render({ mouth: 99 })).toContain(rig.face.mouths[5]);
    expect(render({ mouth: -3 })).toContain(rig.face.mouths[0]);
  });
});

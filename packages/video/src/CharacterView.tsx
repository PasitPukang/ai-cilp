import React from 'react';
import {
  BONES,
  OPTIONAL_BONES,
  RIG_CANVAS,
  SKELETON_PARENT,
  type Bone,
  type CharacterRig,
  type Expression,
} from '@clip/core';
import type { Pose } from './pose';

export type CharacterViewProps = {
  rig: CharacterRig;
  pose: Pose;
  expression: Expression;
  /** mouth shape 0..5 (clamped) */
  mouth: number;
  blinking: boolean;
  facing: 'left' | 'right';
  /** rendered height in px */
  height: number;
};

type Part = { pivot: [number, number]; z: number; svg: string };

const ALL_BONES: readonly Bone[] = [...BONES, ...OPTIONAL_BONES];

const CLOSED_EYE_X = 40;

function Face({ rig, expression, mouth, blinking }: Pick<CharacterViewProps, 'rig' | 'expression' | 'mouth' | 'blinking'>) {
  const { face } = rig;
  const mouthIndex = Math.min(5, Math.max(0, Math.round(Number.isFinite(mouth) ? mouth : 0)));
  return (
    <g transform={`translate(${face.anchor[0]} ${face.anchor[1]})`}>
      <g dangerouslySetInnerHTML={{ __html: face.brows[expression] }} />
      {blinking ? (
        <g stroke="#222" strokeWidth={6} strokeLinecap="round">
          <line x1={-CLOSED_EYE_X - 16} y1={0} x2={-CLOSED_EYE_X + 16} y2={0} />
          <line x1={CLOSED_EYE_X - 16} y1={0} x2={CLOSED_EYE_X + 16} y2={0} />
        </g>
      ) : (
        <g dangerouslySetInnerHTML={{ __html: face.eyes[expression] }} />
      )}
      <g dangerouslySetInnerHTML={{ __html: face.mouths[mouthIndex] }} />
    </g>
  );
}

export const CharacterView: React.FC<CharacterViewProps> = (props) => {
  const { rig, pose, height, facing } = props;
  const parts = rig.bones as Partial<Record<Bone, Part>>;

  // Own art and child bones are interleaved by z so e.g. legs can sit behind the torso.
  const renderBone = (bone: Bone): React.ReactNode => {
    const part = parts[bone];
    if (!part) return null;
    const deg = pose.rotations[bone] ?? 0;
    const items: { z: number; node: React.ReactNode }[] = [
      { z: part.z, node: <g key={`${bone}-art`} dangerouslySetInnerHTML={{ __html: part.svg }} /> },
    ];
    for (const child of ALL_BONES) {
      const childPart = parts[child];
      if (SKELETON_PARENT[child] === bone && childPart) {
        items.push({ z: childPart.z, node: renderBone(child) });
      }
    }
    if (bone === 'head') {
      items.push({
        z: Number.POSITIVE_INFINITY,
        node: <Face key="face" rig={rig} expression={props.expression} mouth={props.mouth} blinking={props.blinking} />,
      });
    }
    items.sort((a, b) => a.z - b.z);
    return (
      <g key={bone} data-bone={bone} transform={`rotate(${deg} ${part.pivot[0]} ${part.pivot[1]})`}>
        {items.map((i) => i.node)}
      </g>
    );
  };

  const unit = RIG_CANVAS.height / height; // rig units per rendered px
  const mirrored = (facing === 'left') !== pose.flip;
  const feetY = RIG_CANVAS.height;
  const rootTransform =
    `translate(${pose.offset.x * unit} ${pose.offset.y * unit}) ` +
    `translate(0 ${feetY}) scale(1 ${pose.scaleY}) translate(0 ${-feetY})`;
  const mirrorTransform = mirrored ? `translate(${RIG_CANVAS.width} 0) scale(-1 1)` : undefined;

  return (
    <svg
      viewBox={`0 0 ${RIG_CANVAS.width} ${RIG_CANVAS.height}`}
      width={(height * RIG_CANVAS.width) / RIG_CANVAS.height}
      height={height}
      style={{ overflow: 'visible' }}
    >
      <g transform={rootTransform}>
        <g transform={mirrorTransform}>{renderBone('torso')}</g>
      </g>
    </svg>
  );
};

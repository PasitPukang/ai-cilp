// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Player } from '@remotion/player';

/** Mounts a component inside a Remotion Player (1080x1920, 30fps) in jsdom and returns the DOM. */
export async function mountInPlayer<P extends Record<string, unknown>>(
  component: React.ComponentType<P>,
  inputProps: P,
  durationInFrames = 90,
  initialFrame = 0,
): Promise<{ container: HTMLElement; unmount: () => void }> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom has no canvas; make the width measurement fall back to the estimate silently.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <Player
        component={component as never}
        inputProps={inputProps as never}
        durationInFrames={durationInFrames}
        fps={30}
        compositionWidth={1080}
        compositionHeight={1920}
        initialFrame={initialFrame}
        style={{ width: 360, height: 640 }}
      />,
    );
  });
  return { container, unmount: () => act(() => root.unmount()) };
}

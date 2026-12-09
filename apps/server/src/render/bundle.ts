import path from 'node:path';
import { createRequire } from 'node:module';
import { bundle } from '@remotion/bundler';

/** packages/video/src/entry.ts — the Remotion entry (registerRoot), next to the @clip/video barrel. */
export function videoEntryPoint(): string {
  const barrel = createRequire(import.meta.url).resolve('@clip/video');
  return path.join(path.dirname(barrel), 'entry.ts');
}

let cached: Promise<string> | null = null;

/** Webpack-bundles the Remotion project once per process; a failed bundle is retried next call. */
export function getServeUrl(): Promise<string> {
  if (!cached) {
    cached = bundle({ entryPoint: videoEntryPoint() }).catch((err: unknown) => {
      cached = null;
      throw err;
    });
  }
  return cached;
}

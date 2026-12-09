import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FPS, buildTimeline, type Background, type Character, type Script } from '@clip/core';
import type { EpisodeRenderProps } from '@clip/video';
import { NotFoundError } from '../db/repos';
import { ensureEpisodeAudio, type AudioDeps } from '../services/audioService';

export type RenderProgress = { shot: number; shots: number; progress: number };

/** The parts of @remotion/renderer's composition result we pass through untouched. */
export type SelectedComposition = Awaited<ReturnType<typeof import('@remotion/renderer').selectComposition>>;

export type SelectCompositionFn = (opts: {
  serveUrl: string;
  id: string;
  inputProps: EpisodeRenderProps;
  browserExecutable: string | null;
}) => Promise<SelectedComposition>;

export type RenderMediaFn = (opts: {
  serveUrl: string;
  composition: SelectedComposition;
  codec: 'h264';
  outputLocation: string;
  frameRange: [number, number];
  concurrency: number;
  inputProps: EpisodeRenderProps;
  browserExecutable: string | null;
  onProgress: (p: { progress: number }) => void;
}) => Promise<unknown>;

export type ConcatFn = (inputs: string[], output: string) => Promise<void>;

/** ffmpeg ran and exited non-zero: a shot file is likely corrupt (unlike EPERM/ENOENT/ENOSPC). */
export class ConcatExitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConcatExitError';
  }
}

export interface RenderDeps extends AudioDeps {
  rendersDir: string;
  /** Where the running server serves /files/... (e.g. http://localhost:5170). */
  assetBaseUrl: string;
  serveUrl?: () => Promise<string>;
  selectComposition?: SelectCompositionFn;
  renderMedia?: RenderMediaFn;
  concat?: ConcatFn;
  cpus?: number;
  /** Chrome/Chromium to drive; null lets Remotion use its own downloaded headless shell. */
  browserExecutable?: string | null;
}

/** Safe mode keeps the laptop cool: a quarter of the cores. Otherwise leave two cores free. */
export function renderConcurrency(safeMode: boolean, cpus = os.cpus().length): number {
  return safeMode ? Math.max(1, Math.floor(cpus / 4)) : Math.max(1, cpus - 2);
}

export function scriptHash(script: Script): string {
  return crypto.createHash('sha256').update(JSON.stringify(script)).digest('hex');
}

/**
 * Cache key for rendered shots: everything that changes the pixels or the sound — the script
 * (with audio hashes), the characters, the backgrounds and the subtitle style. Not assetBaseUrl.
 */
export function renderHash(props: EpisodeRenderProps): string {
  const { assetBaseUrl: _ignored, ...relevant } = props;
  return crypto.createHash('sha256').update(JSON.stringify(relevant)).digest('hex');
}

/** Flushes a file's data to disk ('r+' because Windows cannot flush a read-only handle). */
function fsyncFile(file: string): void {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function writeDurable(file: string, content: string): void {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** ffmpeg concat-demuxer list: forward-slash absolute paths in single quotes (' escaped as '\''). */
export function concatListFile(inputs: string[]): string {
  return inputs.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, `'\\''`)}'\n`).join('');
}

export function ffmpegConcat(ffmpegPath: string): ConcatFn {
  return async (inputs, output) => {
    const listPath = `${output}.list.txt`;
    const tmpPath = output.replace(/\.mp4$/i, '') + '.tmp.mp4';
    fs.writeFileSync(listPath, concatListFile(inputs));
    try {
      await new Promise<void>((resolve, reject) => {
        const args = ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', tmpPath];
        const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (d: Buffer) => {
          stderr = (stderr + d.toString()).slice(-2000);
        });
        child.on('error', (err) => reject(new Error(`เรียก ffmpeg ไม่ได้: ${err.message}`)));
        child.on('close', (code) =>
          code === 0 ? resolve() : reject(new ConcatExitError(`รวมไฟล์วิดีโอไม่สำเร็จ (ffmpeg ${code}): ${stderr.trim().split('\n').at(-1) ?? ''}`)),
        );
      });
      fs.renameSync(tmpPath, output);
    } finally {
      fs.rmSync(listPath, { force: true });
      fs.rmSync(tmpPath, { force: true });
    }
  };
}

const defaultSelectComposition: SelectCompositionFn = async (opts) => {
  const { selectComposition } = await import('@remotion/renderer');
  return selectComposition(opts);
};

const defaultRenderMedia: RenderMediaFn = async (opts) => {
  const { renderMedia } = await import('@remotion/renderer');
  return renderMedia(opts);
};

/** Absolute path of the bundled ffmpeg-static binary. */
export async function resolveFfmpegPath(): Promise<string> {
  const ffmpegPath = (await import('ffmpeg-static')).default as unknown as string | null;
  if (!ffmpegPath) throw new Error('ไม่พบ ffmpeg สำหรับรวมไฟล์วิดีโอ');
  return ffmpegPath;
}

const defaultConcat: ConcatFn = async (inputs, output) => {
  const ffmpegPath = await resolveFfmpegPath();
  return ffmpegConcat(ffmpegPath)(inputs, output);
};

const defaultServeUrl = async () => (await import('./bundle')).getServeUrl();

function loadAssets(script: Script, deps: RenderDeps) {
  const characters: Record<string, Character> = {};
  const backgrounds: Record<string, Background> = {};
  for (const shot of script.shots) {
    const ids = [...shot.characters.map((c) => c.characterId), ...shot.lines.map((l) => l.speakerId)];
    for (const id of ids) {
      if (characters[id]) continue;
      const character = deps.repos.characters.get(id);
      if (!character) throw new Error(`ไม่พบตัวละคร ${id}`);
      characters[id] = character;
    }
    if (!backgrounds[shot.backgroundId]) {
      const background = deps.repos.backgrounds.get(shot.backgroundId);
      if (!background) throw new Error(`ไม่พบฉากหลัง ${shot.backgroundId}`);
      backgrounds[shot.backgroundId] = background;
    }
  }
  return { characters, backgrounds };
}

/**
 * Renders an episode shot by shot into data/renders/<episodeId>/<renderHash>/shot-<i>.mp4.
 * A shot with a shot-<i>.done marker (and its mp4) is skipped, so a render interrupted by a
 * shutdown resumes. Each shot is rendered to shot-<i>.tmp.mp4, fsynced, renamed, and only then
 * marked done (marker fsynced too), so a power cut never leaves a marker for lost video data.
 * Progress `shot` is 1-based.
 */
export async function renderEpisode(
  episodeId: string,
  deps: RenderDeps,
  onProgress?: (p: RenderProgress) => void,
): Promise<string> {
  const stored = deps.repos.episodes.get(episodeId);
  if (!stored) throw new NotFoundError('ไม่พบตอนนี้');

  // Audio first: regenerated audio changes line timing, hence the timeline and the hash.
  const episode = await ensureEpisodeAudio(stored, deps);
  const { script } = episode;
  const series = deps.repos.series.get(episode.seriesId);
  if (!series) throw new NotFoundError('ไม่พบซีรีส์ของตอนนี้');
  const { characters, backgrounds } = loadAssets(script, deps);

  const inputProps: EpisodeRenderProps = {
    script,
    characters,
    backgrounds,
    assetBaseUrl: deps.assetBaseUrl,
    subtitleStyle: series.subtitleStyle,
  };
  const timeline = buildTimeline(script, FPS);
  const episodeDir = path.resolve(deps.rendersDir, episodeId);
  const shotDir = path.join(episodeDir, renderHash(inputProps));
  fs.mkdirSync(shotDir, { recursive: true });

  const shots = timeline.shots.length;
  const shotFile = (i: number) => path.join(shotDir, `shot-${i}.mp4`);
  const doneFile = (i: number) => path.join(shotDir, `shot-${i}.done`);
  const pending = timeline.shots.filter(
    (s) => !(fs.existsSync(doneFile(s.shotIndex)) && fs.existsSync(shotFile(s.shotIndex))),
  );

  if (pending.length > 0) {
    const browserExecutable = deps.browserExecutable ?? process.env.CLIP_BROWSER_EXECUTABLE ?? null;
    const serveUrl = await (deps.serveUrl ?? defaultServeUrl)();
    const composition = await (deps.selectComposition ?? defaultSelectComposition)({
      serveUrl,
      id: 'Episode',
      inputProps,
      browserExecutable,
    });
    const concurrency = renderConcurrency(deps.repos.settings.get().renderSafeMode, deps.cpus);
    const renderMedia = deps.renderMedia ?? defaultRenderMedia;

    for (const shot of pending) {
      const report = (progress: number) => onProgress?.({ shot: shot.shotIndex + 1, shots, progress });
      const tmpFile = path.join(shotDir, `shot-${shot.shotIndex}.tmp.mp4`);
      report(0);
      fs.rmSync(doneFile(shot.shotIndex), { force: true });
      await renderMedia({
        serveUrl,
        composition,
        codec: 'h264',
        outputLocation: tmpFile,
        frameRange: [shot.from, shot.from + shot.durationInFrames - 1],
        concurrency,
        inputProps,
        browserExecutable,
        onProgress: ({ progress }) => report(progress),
      });
      fsyncFile(tmpFile);
      fs.renameSync(tmpFile, shotFile(shot.shotIndex));
      writeDurable(doneFile(shot.shotIndex), '');
      report(1);
    }
  }

  const output = path.join(episodeDir, `EP${episode.number}.mp4`);
  try {
    await (deps.concat ?? defaultConcat)(
      timeline.shots.map((s) => shotFile(s.shotIndex)),
      output,
    );
  } catch (err) {
    // ffmpeg rejected the input: a shot file may be corrupt (e.g. lost in a power cut), so
    // re-render them all next time. Other failures (locked output, disk full) keep the shots.
    if (err instanceof ConcatExitError) {
      for (const s of timeline.shots) fs.rmSync(doneFile(s.shotIndex), { force: true });
    }
    throw err;
  }
  fs.writeFileSync(
    path.join(episodeDir, `EP${episode.number}-caption.txt`),
    `${script.caption}\n\n${script.hashtags.join(' ')}`,
  );

  deps.repos.episodes.update(episodeId, {
    status: 'done',
    renderFile: `${episodeId}/EP${episode.number}.mp4`,
  });
  return output;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FPS, audioHash, buildTimeline, type Line, type Script } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS, type EpisodeRenderProps } from '@clip/video';
import { openDb } from '../src/db/db';
import { createRepos, type Repos } from '../src/db/repos';
import {
  ConcatExitError,
  concatListFile,
  renderConcurrency,
  renderEpisode,
  renderHash,
  scriptHash,
  type RenderDeps,
  type RenderMediaFn,
} from '../src/render/renderEpisode';
import { createRenderQueue, nextNotBefore } from '../src/render/queue';
import { makeWav } from './helpers/wav';

const wavBytes = () => makeWav(Array.from({ length: 24000 }, (_, i) => Math.sin(i / 5) * 0.5), 24000); // 1000 ms

let repos: Repos;
let tmp: string;
let audioDir: string;
let rendersDir: string;
let fetchImpl: ReturnType<typeof vi.fn>;
let calls: string[];

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-render-'));
  audioDir = path.join(tmp, 'audio');
  rendersDir = path.join(tmp, 'renders');
  repos = createRepos(openDb(':memory:'));
  repos.settings.update({ azureKey: 'k' });
  calls = [];
  fetchImpl = vi.fn(async () => {
    calls.push('tts');
    return new Response(new Uint8Array(wavBytes()), { status: 200 });
  });
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const line = (id: string, speakerId: string, text: string): Line => ({ id, speakerId, kind: 'dialogue', emotion: '', text, states: [], effects: [] });

function setup(shotCount = 3) {
  const [pa, pb] = PLACEHOLDER_CHARACTERS;
  const a = repos.characters.create({ name: pa.name, personality: pa.personality, rig: pa.rig, voice: pa.voice, locked: true });
  const b = repos.characters.create({ name: pb.name, personality: pb.personality, rig: pb.rig, voice: pb.voice, locked: true });
  const bg = repos.backgrounds.create({
    name: PLACEHOLDER_BACKGROUND.name,
    tags: PLACEHOLDER_BACKGROUND.tags,
    kind: 'svg',
    layers: PLACEHOLDER_BACKGROUND.layers,
  });
  const series = repos.series.create({
    name: 'ซีรีส์', bible: '', styleGuide: '', characterIds: [a.id, b.id], captionTemplate: '',
    subtitleStyle: { fontSize: 90, topPx: 300 },
  });
  const script: Script = {
    title: 'ตอนแรก',
    summary: 'สรุป',
    caption: 'แคปชันตอนนี้',
    hashtags: ['#การ์ตูน', '#ตลก'],
    shots: Array.from({ length: shotCount }, (_, i) => ({
      id: `s${i}`,
      backgroundId: bg.id,
      camera: 'static' as const,
      characters: [
        { characterId: a.id, slot: 'left' as const, facing: 'right' as const },
        { characterId: b.id, slot: 'right' as const, facing: 'left' as const },
      ],
      lines: [line(`l${i}a`, a.id, `ประโยคที่ ${i}`), line(`l${i}b`, b.id, `ตอบ ${i}`)],
    })),
  };
  const episode = repos.episodes.create({ seriesId: series.id, idea: 'ไอเดีย', script, status: 'edited' });
  return { a, b, bg, series, episode };
}

type Rendered = { frameRange: [number, number]; outputLocation: string; concurrency: number; inputProps: EpisodeRenderProps };

function fakes(
  opts: { failOnShot?: number; failAfterWriteOnShot?: number; concatFails?: boolean; concatError?: Error } = {},
) {
  const rendered: Rendered[] = [];
  const renderMedia: RenderMediaFn = vi.fn(async (o) => {
    calls.push('render');
    const shot = rendered.length;
    rendered.push(o as unknown as Rendered);
    if (opts.failOnShot === shot) throw new Error('power loss');
    o.onProgress({ progress: 0.5 });
    fs.writeFileSync(o.outputLocation, `video ${o.frameRange.join('-')}`);
    if (opts.failAfterWriteOnShot === shot) throw new Error('power loss after write');
  });
  const selectComposition = vi.fn(async (o: { id: string; serveUrl: string }) => {
    calls.push('select');
    return { id: o.id, width: 1080, height: 1920, fps: 30, durationInFrames: 10 } as never;
  });
  const concat = vi.fn(async (inputs: string[], output: string) => {
    if (opts.concatFails) throw new ConcatExitError('รวมไฟล์วิดีโอไม่สำเร็จ (ffmpeg 1): moov atom not found');
    if (opts.concatError) throw opts.concatError;
    fs.writeFileSync(output, inputs.join('\n'));
  });
  const deps: RenderDeps = {
    repos,
    audioDir,
    rendersDir,
    assetBaseUrl: 'http://localhost:5170',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    serveUrl: async () => 'http://bundle',
    selectComposition,
    renderMedia,
    concat,
    cpus: 8,
  };
  return { deps, rendered, renderMedia, selectComposition, concat };
}

describe('renderConcurrency', () => {
  it('safe mode uses a quarter of the cores, otherwise leaves two free', () => {
    expect(renderConcurrency(true, 12)).toBe(3);
    expect(renderConcurrency(false, 12)).toBe(10);
    expect(renderConcurrency(true, 2)).toBe(1);
    expect(renderConcurrency(false, 2)).toBe(1);
  });
});

describe('scriptHash', () => {
  it('is a sha256 hex of the script and changes with any edit', () => {
    const { episode } = setup(1);
    const h = scriptHash(episode.script);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(scriptHash(structuredClone(episode.script))).toBe(h);
    expect(scriptHash({ ...episode.script, caption: 'อื่น' })).not.toBe(h);
  });
});

describe('concatListFile', () => {
  it('writes forward-slash paths quoted with single quotes, escaping quotes', () => {
    expect(concatListFile(['C:\\data\\renders\\a\\shot-0.mp4', "/tmp/it's/shot-1.mp4"])).toBe(
      "file 'C:/data/renders/a/shot-0.mp4'\nfile '/tmp/it'\\''s/shot-1.mp4'\n",
    );
  });
});

describe('renderEpisode', () => {
  it('renders each shot with the timeline frameRange and concatenates in order', async () => {
    const { episode, series } = setup(3);
    const f = fakes();
    const progress: unknown[] = [];
    const out = await renderEpisode(episode.id, f.deps, (p) => progress.push(p));

    const saved = repos.episodes.get(episode.id)!;
    const hash = renderHash(f.rendered[0].inputProps);
    const timeline = buildTimeline(saved.script, FPS);
    const shotDir = path.join(rendersDir, episode.id, hash);

    expect(f.selectComposition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'Episode', serveUrl: 'http://bundle' }),
    );
    expect(f.rendered.map((r) => r.frameRange)).toEqual(
      timeline.shots.map((s) => [s.from, s.from + s.durationInFrames - 1]),
    );
    expect(f.rendered.map((r) => r.outputLocation)).toEqual([0, 1, 2].map((i) => path.join(shotDir, `shot-${i}.tmp.mp4`)));
    for (const i of [0, 1, 2]) {
      expect(fs.readFileSync(path.join(shotDir, `shot-${i}.mp4`), 'utf8')).toBe(`video ${f.rendered[i].frameRange.join('-')}`);
      expect(fs.existsSync(path.join(shotDir, `shot-${i}.tmp.mp4`))).toBe(false);
    }
    expect(f.rendered.every((r) => r.concurrency === 2)).toBe(true);
    const props = f.rendered[0].inputProps;
    expect(props.assetBaseUrl).toBe('http://localhost:5170');
    expect(props.subtitleStyle).toEqual(series.subtitleStyle);
    expect(Object.keys(props.characters).sort()).toEqual(series.characterIds.slice().sort());
    expect(Object.keys(props.backgrounds)).toEqual([saved.script.shots[0].backgroundId]);
    expect(props.script).toEqual(saved.script);
    for (const i of [0, 1, 2]) expect(fs.existsSync(path.join(shotDir, `shot-${i}.done`))).toBe(true);

    const final = path.join(rendersDir, episode.id, `EP${episode.number}.mp4`);
    expect(out).toBe(final);
    expect(f.concat).toHaveBeenCalledWith([0, 1, 2].map((i) => path.join(shotDir, `shot-${i}.mp4`)), final);
    expect(fs.readFileSync(path.join(rendersDir, episode.id, `EP${episode.number}-caption.txt`), 'utf8')).toBe(
      'แคปชันตอนนี้\n\n#การ์ตูน #ตลก',
    );
    expect(saved.status).toBe('done');
    expect(saved.renderFile).toBe(`${episode.id}/EP${episode.number}.mp4`);
    expect(progress).toContainEqual({ shot: 1, shots: 3, progress: 0.5 });
    expect(progress).toContainEqual({ shot: 3, shots: 3, progress: 1 });
  });

  it('resume: with shot-0.done present only shots 1.. are rendered', async () => {
    const { episode } = setup(3);
    const crashed = fakes({ failOnShot: 1 });
    await expect(renderEpisode(episode.id, crashed.deps)).rejects.toThrow('power loss');
    const shotDir = path.join(rendersDir, episode.id, renderHash(crashed.rendered[0].inputProps));
    expect(fs.existsSync(path.join(shotDir, 'shot-0.done'))).toBe(true);
    expect(fs.existsSync(path.join(shotDir, 'shot-1.done'))).toBe(false);

    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    expect(f.rendered.map((r) => r.outputLocation)).toEqual([1, 2].map((i) => path.join(shotDir, `shot-${i}.tmp.mp4`)));
    expect(f.concat.mock.calls[0][0]).toEqual([0, 1, 2].map((i) => path.join(shotDir, `shot-${i}.mp4`)));
  });

  it('skips bundling and composition selection when every shot is already done', async () => {
    const { episode } = setup(2);
    await renderEpisode(episode.id, fakes().deps);
    const f = fakes();
    const serveUrl = vi.fn(async () => 'http://bundle');
    await renderEpisode(episode.id, { ...f.deps, serveUrl });
    expect(serveUrl).not.toHaveBeenCalled();
    expect(f.selectComposition).not.toHaveBeenCalled();
    expect(f.renderMedia).not.toHaveBeenCalled();
    expect(f.concat).toHaveBeenCalledTimes(1);
  });

  it('editing the script changes scriptHash so old shot files are not reused', async () => {
    const { episode } = setup(2);
    const first = fakes();
    await renderEpisode(episode.id, first.deps);
    const before = repos.episodes.get(episode.id)!;
    const oldHash = renderHash(first.rendered[0].inputProps);

    const script = structuredClone(before.script);
    script.shots[1].lines[0].text = 'แก้บทแล้ว';
    repos.episodes.update(episode.id, { script, status: 'edited' });

    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    const newHash = renderHash(f.rendered[0].inputProps);
    expect(newHash).not.toBe(oldHash);
    expect(f.rendered.map((r) => r.outputLocation)).toEqual(
      [0, 1].map((i) => path.join(rendersDir, episode.id, newHash, `shot-${i}.tmp.mp4`)),
    );
  });

  it('changing the series subtitle style re-renders every shot into a new folder', async () => {
    const { episode, series } = setup(2);
    const first = fakes();
    await renderEpisode(episode.id, first.deps);
    const oldHash = renderHash(first.rendered[0].inputProps);

    repos.series.update(series.id, { subtitleStyle: { fontSize: 120, topPx: 200, position: 'top' } });
    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    const newHash = renderHash(f.rendered[0].inputProps);
    expect(newHash).not.toBe(oldHash);
    expect(f.rendered).toHaveLength(2);
    expect(f.rendered[0].inputProps.subtitleStyle).toEqual({ fontSize: 120, topPx: 200, position: 'top' });
    expect(f.concat.mock.calls[0][0]).toEqual([0, 1].map((i) => path.join(rendersDir, episode.id, newHash, `shot-${i}.mp4`)));
  });

  it('renderHash covers characters, backgrounds and subtitle style but not assetBaseUrl', async () => {
    const { episode } = setup(1);
    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    const props = f.rendered[0].inputProps;
    const h = renderHash(props);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(renderHash({ ...props, assetBaseUrl: 'http://elsewhere:1' })).toBe(h);
    expect(renderHash({ ...props, subtitleStyle: { fontSize: 1, topPx: 1, position: 'top' } })).not.toBe(h);
    expect(renderHash({ ...props, subtitleStyle: { ...props.subtitleStyle, position: 'bottom' } })).not.toBe(h);
    const [cid, ch] = Object.entries(props.characters)[0];
    expect(renderHash({ ...props, characters: { ...props.characters, [cid]: { ...ch, voice: { provider: 'azure' as const, voiceName: 'th-TH-NiwatNeural' as const, pitchPct: 5, ratePct: 0 } } } })).not.toBe(h);
    const [bid, bg] = Object.entries(props.backgrounds)[0];
    expect(renderHash({ ...props, backgrounds: { [bid]: { ...bg, layers: { far: '', mid: '', near: '' } } } })).not.toBe(h);
  });

  it('a shot interrupted after writing its file gets no marker and no final mp4, and is re-rendered', async () => {
    const { episode } = setup(2);
    const crashed = fakes({ failAfterWriteOnShot: 1 });
    await expect(renderEpisode(episode.id, crashed.deps)).rejects.toThrow('power loss after write');
    const shotDir = path.join(rendersDir, episode.id, renderHash(crashed.rendered[0].inputProps));
    expect(fs.existsSync(path.join(shotDir, 'shot-0.done'))).toBe(true);
    expect(fs.existsSync(path.join(shotDir, 'shot-1.done'))).toBe(false);
    expect(fs.existsSync(path.join(shotDir, 'shot-1.mp4'))).toBe(false);

    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    expect(f.rendered.map((r) => r.outputLocation)).toEqual([path.join(shotDir, 'shot-1.tmp.mp4')]);
  });

  it('a marker whose mp4 is missing does not count as done', async () => {
    const { episode } = setup(2);
    const first = fakes();
    await renderEpisode(episode.id, first.deps);
    const shotDir = path.join(rendersDir, episode.id, renderHash(first.rendered[0].inputProps));
    fs.rmSync(path.join(shotDir, 'shot-0.mp4'));
    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    expect(f.rendered.map((r) => r.outputLocation)).toEqual([path.join(shotDir, 'shot-0.tmp.mp4')]);
  });

  it('a failed concat clears the done markers so the next attempt re-renders every shot', async () => {
    const { episode } = setup(2);
    const broken = fakes({ concatFails: true });
    await expect(renderEpisode(episode.id, broken.deps)).rejects.toThrow('รวมไฟล์วิดีโอไม่สำเร็จ');
    const shotDir = path.join(rendersDir, episode.id, renderHash(broken.rendered[0].inputProps));
    expect(fs.readdirSync(shotDir).filter((n) => n.endsWith('.done'))).toEqual([]);
    expect(repos.episodes.get(episode.id)?.status).toBe('edited');

    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    expect(f.rendered).toHaveLength(2);
  });

  it('a concat failure that is not an ffmpeg exit (EPERM, ENOENT, ENOSPC) keeps the done markers', async () => {
    const { episode } = setup(2);
    const eperm = Object.assign(new Error("EPERM: operation not permitted, rename 'EP1.tmp.mp4'"), { code: 'EPERM' });
    const broken = fakes({ concatError: eperm });
    await expect(renderEpisode(episode.id, broken.deps)).rejects.toThrow('EPERM');
    const shotDir = path.join(rendersDir, episode.id, renderHash(broken.rendered[0].inputProps));
    expect(fs.readdirSync(shotDir).filter((n) => n.endsWith('.done')).sort()).toEqual(['shot-0.done', 'shot-1.done']);

    const f = fakes();
    await renderEpisode(episode.id, f.deps);
    expect(f.rendered).toHaveLength(0);
    expect(f.concat).toHaveBeenCalledTimes(1);
  });

  it('passes absolute shot paths to concat even when rendersDir is relative', async () => {
    const { episode } = setup(1);
    const f = fakes();
    await renderEpisode(episode.id, { ...f.deps, rendersDir: path.relative(process.cwd(), rendersDir) });
    const inputs = f.concat.mock.calls[0][0] as string[];
    expect(inputs.every((p) => path.isAbsolute(p))).toBe(true);
    expect(fs.existsSync(inputs[0])).toBe(true);
  });

  it('stale audio is regenerated before rendering', async () => {
    const { episode, a } = setup(1);
    const script = structuredClone(episode.script);
    script.shots[0].lines[0].audio = { file: 'old.wav', durationMs: 5000, mouth: [], hash: 'stale', provider: 'azure', fallback: false };
    repos.episodes.update(episode.id, { script });

    const f = fakes();
    await renderEpisode(episode.id, f.deps);

    expect(calls.indexOf('tts')).toBeGreaterThanOrEqual(0);
    expect(calls.lastIndexOf('tts')).toBeLessThan(calls.indexOf('select'));
    const rendered = f.rendered[0].inputProps.script.shots[0].lines[0];
    expect(rendered.audio?.hash).toBe(audioHash(rendered, a.voice));
    expect(rendered.audio?.durationMs).toBe(1000);
    expect(fs.existsSync(path.join(audioDir, rendered.audio!.file))).toBe(true);
  });

  it('throws Thai errors for a missing character or background', async () => {
    const { episode } = setup(1);
    const script = structuredClone(episode.script);
    script.shots[0].characters.push({ characterId: 'ghost', slot: 'center', facing: 'left' });
    repos.episodes.update(episode.id, { script });
    await expect(renderEpisode(episode.id, fakes().deps)).rejects.toThrow('ไม่พบตัวละคร ghost');

    script.shots[0].characters.pop();
    script.shots[0].backgroundId = 'nowhere';
    repos.episodes.update(episode.id, { script });
    await expect(renderEpisode(episode.id, fakes().deps)).rejects.toThrow('ไม่พบฉากหลัง nowhere');
  });
});

describe('nextNotBefore', () => {
  it('returns the next local occurrence of the hour, or now during that hour, or null when unset', () => {
    const at = new Date(2026, 11, 9, 14, 0);
    expect(nextNotBefore(null, at)).toBeNull();
    expect(nextNotBefore(1, at)).toEqual(new Date(2026, 11, 10, 1, 0));
    expect(nextNotBefore(23, at)).toEqual(new Date(2026, 11, 9, 23, 0));
    expect(nextNotBefore(14, new Date(2026, 11, 9, 14, 40))).toEqual(new Date(2026, 11, 9, 14, 40));
  });
});

describe('render queue', () => {
  function queueHarness(render: (...args: never[]) => Promise<string>) {
    let now = new Date(2026, 11, 9, 14, 0);
    const timers: { fn: () => void; ms: number }[] = [];
    const setTimeoutImpl = ((fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout;
    const queue = createRenderQueue({
      ...fakes().deps,
      now: () => now,
      setTimeoutImpl,
      clearTimeoutImpl: () => {},
      render: render as never,
    });
    return {
      queue,
      timers,
      setNow: (d: Date) => (now = d),
      fire: () => timers.splice(0).forEach((t) => t.fn()),
    };
  }

  it('queue: requeueStale at start; job with renderAfterHour 1 at 14:00 waits until 01:00 next day', async () => {
    const { episode, series } = setup(1);
    const crashed = repos.episodes.create({ seriesId: series.id, idea: 'ค้าง', script: episode.script, status: 'rendering' });
    repos.settings.update({ renderAfterHour: 1 });
    const stale = repos.renderJobs.enqueue(crashed.id, null);
    repos.renderJobs.setStatus(stale.id, 'running'); // left 'running' by a shutdown mid-render
    const staleSpy = vi.spyOn(repos.renderJobs, 'requeueStale');

    const render = vi.fn(async (_episodeId: string) => 'out.mp4');
    const h = queueHarness(render);
    h.queue.enqueue(episode.id);
    const job = h.queue.status().find((j) => j.id !== stale.id)!;
    expect(job.notBefore).toBe(new Date(2026, 11, 10, 1, 0).toISOString());
    expect(job.episodeNumber).toBe(episode.number);
    expect(job.status).toBe('queued');

    // finish the requeued stale job first so only the night job is left
    h.queue.start();
    expect(staleSpy).toHaveBeenCalledTimes(1);
    h.fire();
    await vi.waitFor(() => expect(repos.renderJobs.get(stale.id)?.status).toBe('done'));
    expect(render.mock.calls[0][0]).toBe(crashed.id);
    h.fire(); // 14:00: the night job is not runnable yet

    h.setNow(new Date(2026, 11, 10, 0, 59));
    h.fire();
    await new Promise((r) => setTimeout(r, 10));
    expect(render).toHaveBeenCalledTimes(1);
    expect(h.timers.at(-1)?.ms).toBe(5000);

    h.setNow(new Date(2026, 11, 10, 1, 0));
    h.fire();
    await vi.waitFor(() => expect(repos.renderJobs.get(job.id)?.status).toBe('done'));
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls[1][0]).toBe(episode.id);
    h.queue.stop();
  });

  it('sets the episode to rendering, exposes progress, and restores status with a Thai error on failure', async () => {
    const { episode } = setup(1);
    let release!: () => void;
    let fail!: (e: Error) => void;
    const render = vi.fn(
      (_id: string, _deps: unknown, onProgress?: (p: { shot: number; shots: number; progress: number }) => void) =>
        new Promise<string>((resolve, reject) => {
          onProgress?.({ shot: 1, shots: 1, progress: 0.4 });
          release = () => resolve('x');
          fail = reject;
        }),
    );
    repos.episodes.update(episode.id, { status: 'done' });
    const h = queueHarness(render as never);
    h.queue.start();
    h.queue.enqueue(episode.id);
    h.queue.enqueue(episode.id); // duplicate while queued is ignored
    h.fire();
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));

    const running = h.queue.status();
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({ status: 'running', episodeId: episode.id, progress: { shot: 1, shots: 1, progress: 0.4 } });
    expect(repos.episodes.get(episode.id)?.status).toBe('rendering');

    fail(new Error('Chrome crashed'));
    await vi.waitFor(() => expect(h.queue.status()[0].status).toBe('failed'));
    const failed = h.queue.status()[0];
    expect(failed.error).toBe('เรนเดอร์ไม่สำเร็จ: Chrome crashed');
    expect(failed.progress).toBeUndefined();
    expect(repos.episodes.get(episode.id)?.status).toBe('done');
    void release;
    h.queue.stop();
  });

  it('survives a repo error inside the polling tick and keeps polling', async () => {
    const { episode } = setup(1);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const original = repos.renderJobs.nextRunnable;
    const spy = vi.spyOn(repos.renderJobs, 'nextRunnable').mockImplementation(() => {
      throw new Error('database is locked');
    });
    const render = vi.fn(async (_episodeId: string) => 'out.mp4');
    const h = queueHarness(render);
    h.queue.start();
    h.queue.enqueue(episode.id);
    h.fire();
    await vi.waitFor(() => expect(errors).toHaveBeenCalled());
    await vi.waitFor(() => expect(h.timers.at(-1)?.ms).toBe(5000));
    expect(render).not.toHaveBeenCalled();

    spy.mockImplementation(original);
    h.fire();
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    h.queue.stop();
    errors.mockRestore();
  });

  it('keeps Thai error messages as they are', async () => {
    const { episode } = setup(1);
    const render = vi.fn(async () => {
      throw new Error('ไม่พบฉากหลัง x');
    });
    const h = queueHarness(render);
    h.queue.start();
    h.queue.enqueue(episode.id);
    h.fire();
    await vi.waitFor(() => expect(h.queue.status()[0].status).toBe('failed'));
    expect(h.queue.status()[0].error).toBe('ไม่พบฉากหลัง x');
    h.queue.stop();
  });
});

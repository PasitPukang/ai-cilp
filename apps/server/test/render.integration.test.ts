import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audioHash, type Line, type Script } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import { getVideoMetadata } from '@remotion/renderer';
import { openDb } from '../src/db/db';
import { createRepos } from '../src/db/repos';
import { renderEpisode } from '../src/render/renderEpisode';
import { makeWav } from './helpers/wav';

// Needs a real Chrome: set CLIP_BROWSER_EXECUTABLE (e.g. /usr/bin/google-chrome) where Remotion cannot download one.
describe.skipIf(process.env.RUN_RENDER_TESTS !== '1')('renderEpisode (real Remotion + ffmpeg)', () => {
  let tmp: string;
  let server: http.Server;
  let assetBaseUrl: string;

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-render-it-'));
    const audioDir = path.join(tmp, 'audio');
    fs.mkdirSync(audioDir);
    server = http.createServer((req, res) => {
      const name = path.basename(decodeURIComponent((req.url ?? '').split('?')[0]));
      const file = path.join(audioDir, name);
      if (!req.url?.startsWith('/files/audio/') || !fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*' });
      res.end(fs.readFileSync(file));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    assetBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('renders a 1-shot placeholder episode to a 1080x1920 30fps mp4', async () => {
    const audioDir = path.join(tmp, 'audio');
    const rendersDir = path.join(tmp, 'renders');
    const repos = createRepos(openDb(':memory:'));
    const [ph] = PLACEHOLDER_CHARACTERS;
    const ch = repos.characters.create({ name: ph.name, personality: ph.personality, rig: ph.rig, voice: ph.voice, locked: true });
    const bg = repos.backgrounds.create({ name: PLACEHOLDER_BACKGROUND.name, tags: [], kind: 'svg', layers: PLACEHOLDER_BACKGROUND.layers });
    const series = repos.series.create({
      name: 'ทดสอบ', bible: '', styleGuide: '', characterIds: [ch.id], captionTemplate: '',
      subtitleStyle: { fontSize: 84, topPx: 260, position: 'top' },
    });
    const line: Line = { id: 'l1', speakerId: ch.id, kind: 'dialogue', emotion: '', text: 'สวัสดีครับ', states: [], effects: [] };
    // Pre-place the wav under its audio hash so no Azure call is needed (~0.75 s of tone).
    const rate = 24000;
    const samples = Array.from({ length: rate * 0.75 }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / rate) * 0.4);
    fs.writeFileSync(path.join(audioDir, `${audioHash(line, ch.voice)}.wav`), makeWav(samples, rate));
    const script: Script = {
      title: 'ทดสอบ', summary: '', caption: 'แคปชัน', hashtags: ['#ทดสอบ'],
      shots: [{
        id: 's1', backgroundId: bg.id, camera: 'static',
        characters: [{ characterId: ch.id, slot: 'center', facing: 'right' }],
        lines: [line],
      }],
    };
    const episode = repos.episodes.create({ seriesId: series.id, idea: 'ทดสอบ', script, status: 'edited' });

    const started = Date.now();
    const out = await renderEpisode(episode.id, { repos, audioDir, rendersDir, assetBaseUrl });
    console.log(`render.integration: rendered in ${((Date.now() - started) / 1000).toFixed(1)} s`);

    expect(out).toBe(path.join(rendersDir, episode.id, 'EP1.mp4'));
    expect(fs.statSync(out).size).toBeGreaterThan(0);
    const meta = await getVideoMetadata(out);
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1920);
    expect(meta.fps).toBe(30);
    expect(meta.audioCodec).not.toBeNull();
    expect(repos.episodes.get(episode.id)).toMatchObject({ status: 'done', renderFile: `${episode.id}/EP1.mp4` });
  }, 600_000);
});

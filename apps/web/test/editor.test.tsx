import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioHash, type Episode, type Line, type Script } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import { ToastProvider } from '../src/toast';
import { EpisodeEditor } from '../src/pages/EpisodeEditor';

// The real player needs a browser layout engine; the editor only hands it props.
vi.mock('@remotion/player', () => ({
  Player: (p: { durationInFrames: number }) => <div data-testid="player" data-frames={p.durationInFrames} />,
}));

const [a, b] = PLACEHOLDER_CHARACTERS;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeScript(): Script {
  const line: Line = {
    id: 'l1',
    speakerId: 'ph-a',
    kind: 'dialogue',
    emotion: '',
    text: 'สวัสดีจ้า',
    states: [
      { characterId: 'ph-a', expression: 'normal', action: 'idle' },
      { characterId: 'ph-b', expression: 'normal', action: 'idle' },
    ],
    effects: [],
  };
  line.audio = { file: 'x.wav', durationMs: 900, mouth: [0, 1], hash: audioHash(line, a.voice), provider: 'azure', fallback: false };
  return {
    title: 'ตอนทดสอบ',
    summary: '',
    caption: '',
    hashtags: [],
    shots: [
      {
        id: 's1',
        backgroundId: 'ph-bg',
        camera: 'static',
        characters: [
          { characterId: 'ph-a', slot: 'left', facing: 'right' },
          { characterId: 'ph-b', slot: 'right', facing: 'left' },
        ],
        lines: [line],
      },
    ],
  };
}

function makeEpisode(over: Partial<Episode> = {}): Episode {
  return {
    id: 'e1', seriesId: 's1', number: 3, idea: 'ไอเดียเดิม', status: 'draft', script: makeScript(),
    createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', ...over,
  };
}

type Call = { url: string; method: string; body?: any };

function mockApi(episode: Episode, seriesCharacterIds = ['ph-a', 'ph-b']) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method, body });
    if (url === '/api/episodes/e1' && method === 'GET') return json(episode);
    if (url === '/api/episodes/e1' && method === 'PUT') return json({ ...episode, status: 'edited', script: body.script });
    if (url === '/api/episodes/e1/rewrite') return json({ ...episode, idea: body.idea, script: { ...makeScript(), title: 'บทใหม่' } });
    if (url === '/api/series') {
      return json([{ id: 's1', name: 'ซีรีส์ทดสอบ', characterIds: seriesCharacterIds, subtitleStyle: { fontSize: 84, topPx: 260 } }]);
    }
    if (url === '/api/characters') return json(PLACEHOLDER_CHARACTERS);
    if (url === '/api/backgrounds') return json([PLACEHOLDER_BACKGROUND]);
    if (url === '/api/settings') return json({ ttsModel: 'tts-custom-model' });
    if (url === '/api/render-queue') return json([]);
    if (url === '/api/episodes/e1/missing-images') return json([]);
    return json({ message: 'ไม่พบ' }, 404);
  }));
  return calls;
}

const renderEditor = () =>
  render(
    <MemoryRouter initialEntries={['/episodes/e1']}>
      <ToastProvider>
        <Routes>
          <Route path="/episodes/:id" element={<EpisodeEditor />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );

const puts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT');

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('EpisodeEditor gemini freshness', () => {
  it('a Gemini line hashed with the settings model is fresh (not เสียงเก่า, preview keeps audio)', async () => {
    const gv = { provider: 'gemini' as const, voiceName: 'Kore', stylePrompt: '' };
    const episode = makeEpisode();
    const line = episode.script.shots[0].lines[0];
    line.audio = { file: 'g.wav', durationMs: 900, mouth: [0, 1], hash: audioHash(line, gv, 'tts-custom-model'), provider: 'gemini', fallback: false };
    mockApi(episode);
    const base = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) =>
      u === '/api/characters' ? json(PLACEHOLDER_CHARACTERS.map((c) => (c.id === 'ph-a' ? { ...c, voice: gv } : c))) : base(u, i)));
    renderEditor();
    await screen.findByLabelText('บทพูด');
    expect(screen.queryByText('เสียงเก่า')).not.toBeInTheDocument();
    // the preview kept the audio: it does not fall back to estimated mouth movement
    await screen.findByTestId('player');
    expect(screen.queryByText(/ยังไม่มีเสียงจริง/)).not.toBeInTheDocument();
  });
});

describe('EpisodeEditor', () => {
  it('editing text marks the line เสียงเก่า', async () => {
    mockApi(makeEpisode());
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderEditor();

    const text = await screen.findByLabelText('บทพูด');
    expect(screen.getByText('ซีรีส์ทดสอบ')).toBeInTheDocument();
    expect(screen.getByText('EP.3')).toBeInTheDocument();
    expect(screen.queryByText('เสียงเก่า')).not.toBeInTheDocument();

    await user.type(text, '!');
    expect(screen.getByText('เสียงเก่า')).toBeInTheDocument();
    expect(screen.queryByText('ยังไม่มีเสียง')).not.toBeInTheDocument();
  });

  it('a line without audio shows ยังไม่มีเสียง, not เสียงเก่า', async () => {
    const episode = makeEpisode();
    delete episode.script.shots[0].lines[0].audio;
    mockApi(episode);
    renderEditor();

    expect(await screen.findByText('ยังไม่มีเสียง')).toBeInTheDocument();
    expect(screen.queryByText('เสียงเก่า')).not.toBeInTheDocument();
  });

  it('changing expression autosaves the script once after 800 ms', async () => {
    const calls = mockApi(makeEpisode());
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderEditor();

    const select = await screen.findByLabelText(`สีหน้า ${a.name}`);
    expect(within(select).getByRole('option', { name: 'ตกใจ' })).toBeInTheDocument();
    await user.selectOptions(select, 'shocked');

    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(puts(calls)).toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(200));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    const sent = puts(calls)[0].body.script as Script;
    expect(sent.shots[0].lines[0].states[0]).toEqual({ characterId: 'ph-a', expression: 'shocked', action: 'idle' });
    expect(await screen.findByText('บันทึกแล้ว')).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(puts(calls)).toHaveLength(1);
  });

  it('rewrite asks for confirmation', async () => {
    const calls = mockApi(makeEpisode());
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderEditor();

    const idea = await screen.findByLabelText('ไอเดีย');
    await user.clear(idea);
    await user.type(idea, 'แมวหาย');
    await user.click(screen.getByRole('button', { name: '✨ เขียนบทใหม่' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('บทเดิมจะถูกแทนที่')).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/rewrite'))).toBe(false);

    await user.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/rewrite'))).toBe(false);

    await user.click(screen.getByRole('button', { name: '✨ เขียนบทใหม่' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'เขียนใหม่' }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/episodes/e1/rewrite')?.body).toEqual({ idea: 'แมวหาย' }));
    expect(await screen.findByDisplayValue('บทใหม่')).toBeInTheDocument();
  });

  it('while a rewrite is in flight the render button and inputs are locked', async () => {
    mockApi(makeEpisode());
    const inner = globalThis.fetch;
    let finish!: (r: Response) => void;
    const pending = new Promise<Response>((res) => (finish = res));
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (url === '/api/episodes/e1/rewrite' ? pending : inner(url, init))));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderEditor();

    const render = await screen.findByRole('button', { name: 'เรนเดอร์คลิป →' });
    expect(render).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '✨ เขียนบทใหม่' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'เขียนใหม่' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'เรนเดอร์คลิป →' })).toBeDisabled());
    expect(screen.getByLabelText('ไอเดีย')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('ชื่อตอน')).toHaveAttribute('readonly');

    finish(json({ ...makeEpisode(), script: { ...makeScript(), title: 'บทใหม่' } }));
    expect(await screen.findByDisplayValue('บทใหม่')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'เรนเดอร์คลิป →' })).toBeEnabled());
  });

  it('adding a character to a shot gives every line a normal/idle state for it', async () => {
    const episode = makeEpisode();
    // Start with a one-character shot, then add ph-b.
    episode.script.shots[0].characters = [{ characterId: 'ph-a', slot: 'left', facing: 'right' }];
    episode.script.shots[0].lines[0].states = [{ characterId: 'ph-a', expression: 'happy', action: 'wave' }];
    const calls = mockApi(episode);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderEditor();

    await user.click(await screen.findByRole('button', { name: '+ เพิ่มตัวละคร' }));
    expect(screen.getByLabelText(`สีหน้า ${b.name}`)).toHaveValue('normal');

    await act(() => vi.advanceTimersByTimeAsync(900));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    const shot = (puts(calls)[0].body.script as Script).shots[0];
    expect(shot.characters.map((c) => c.characterId)).toEqual(['ph-a', 'ph-b']);
    expect(shot.lines[0].states).toEqual([
      { characterId: 'ph-a', expression: 'happy', action: 'wave' },
      { characterId: 'ph-b', expression: 'normal', action: 'idle' },
    ]);
  });
});

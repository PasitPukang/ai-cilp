import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Background, Episode } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import { ToastProvider } from '../src/toast';
import { EpisodeEditor } from '../src/pages/EpisodeEditor';

const playerProps: { current?: { backgrounds: Record<string, Background> } } = {};
vi.mock('@remotion/player', () => ({
  Player: (p: { inputProps: { backgrounds: Record<string, Background> } }) => {
    playerProps.current = p.inputProps;
    return <div data-testid="player" />;
  },
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const waiting: Background = { id: 'bg-w', name: 'ห้องนอน', tags: [], kind: 'image', status: 'waiting', description: 'd', prompt: 'WAIT PROMPT' };
const readyNow: Background = { ...waiting, status: 'ready', imageFile: 'bg-w.png' };

const episode: Episode = {
  id: 'e1', seriesId: 's1', number: 3, idea: '', status: 'draft',
  script: {
    title: 'ตอนทดสอบ', summary: '', caption: '', hashtags: [],
    shots: [{ id: 's1', backgroundId: 'bg-w', camera: 'static', characters: [{ characterId: 'ph-a', slot: 'left', facing: 'right' }], lines: [] }],
  },
  createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z',
};

function mockApi(opts: { waitingBg?: Background; uploadFails?: boolean } = {}) {
  const wbg = opts.waitingBg ?? waiting;
  let uploaded = false;
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    if (url === '/api/episodes/e1' && method === 'GET') return json(episode);
    if (url === '/api/series') return json([{ id: 's1', name: 'ซีรีส์', characterIds: ['ph-a'], subtitleStyle: { fontSize: 84, topPx: 260 } }]);
    if (url === '/api/characters') return json(PLACEHOLDER_CHARACTERS);
    if (url === '/api/backgrounds') return json([PLACEHOLDER_BACKGROUND, uploaded ? readyNow : wbg]);
    if (url === '/api/settings') return json({});
    if (url === '/api/render-queue') return json([]);
    if (url === '/api/episodes/e1/missing-images') return json(uploaded ? [] : [wbg]);
    if (url === '/api/backgrounds/bg-w/image') {
      if (opts.uploadFails) return json({ message: 'ไฟล์ภาพเล็กเกินไป ด้านสั้นต้องไม่ต่ำกว่า 1080 พิกเซล' }, 400);
      uploaded = true;
      return json({ background: readyNow });
    }
    return json({ message: 'ไม่พบ' }, 404);
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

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

describe('EpisodeEditor missing images', () => {
  it('placeholder escapes a hostile name and truncates a long one', async () => {
    mockApi({ waitingBg: { ...waiting, name: `<script>&"'` + 'ก'.repeat(40) } });
    renderEditor();
    await screen.findByTestId('player');
    await waitFor(() => expect(playerProps.current?.backgrounds['bg-w']?.layers?.far).toContain('<text'));
    const far = playerProps.current!.backgrounds['bg-w'].layers!.far;
    expect(far).not.toContain('<script>');
    expect(far).toContain('&#60;script&#62;&#38;&#34;&#39;');
    expect(far).toContain('ก'.repeat(24 - 12) + '…');
    expect(far).not.toContain('ก'.repeat(24));
  });

  it('a failed upload shows the Thai server error and keeps the bar', async () => {
    mockApi({ uploadFails: true });
    const user = userEvent.setup();
    renderEditor();
    const bar = await screen.findByRole('region', { name: 'ภาพที่ยังขาด' });
    await user.upload(within(bar).getByLabelText('เลือกรูป…', { selector: 'input' }) as HTMLInputElement, new File([new Uint8Array([1])], 'x.png', { type: 'image/png' }));
    expect(await screen.findByText('ไฟล์ภาพเล็กเกินไป ด้านสั้นต้องไม่ต่ำกว่า 1080 พิกเซล')).toBeInTheDocument();
    expect(screen.getByText('ภาพที่ยังขาด 1 รูป')).toBeInTheDocument();
  });

  it('editor shows missing bar and disables render', async () => {
    const calls = mockApi();
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/episodes/e1']}>
        <ToastProvider>
          <Routes>
            <Route path="/episodes/:id" element={<EpisodeEditor />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('ภาพที่ยังขาด 1 รูป')).toBeInTheDocument();
    const bar = screen.getByRole('region', { name: 'ภาพที่ยังขาด' });
    expect(within(bar).getByText('ห้องนอน')).toBeInTheDocument();
    expect(within(bar).getByDisplayValue('WAIT PROMPT')).toBeInTheDocument();
    const renderBtn = screen.getByRole('button', { name: 'ยังขาดภาพ 1 รูป' });
    expect(renderBtn).toBeDisabled();
    expect(screen.queryByRole('button', { name: /เรนเดอร์คลิป/ })).not.toBeInTheDocument();

    // uploading re-fetches backgrounds and clears the bar
    const backgroundFetches = () => calls.filter((c) => c === 'GET /api/backgrounds').length;
    const before = backgroundFetches();
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    await user.upload(within(bar).getByLabelText('เลือกรูป…', { selector: 'input' }) as HTMLInputElement, file);
    await waitFor(() => expect(screen.queryByText(/ภาพที่ยังขาด/)).not.toBeInTheDocument());
    expect(backgroundFetches()).toBe(before + 1);
    expect(screen.getByRole('button', { name: /เรนเดอร์คลิป/ })).toBeEnabled();
  });
});

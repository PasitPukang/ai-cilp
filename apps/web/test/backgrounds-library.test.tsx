import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Background } from '@clip/core';
import { ToastProvider } from '../src/toast';
import { Backgrounds } from '../src/pages/Backgrounds';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const waiting: Background = {
  id: 'bg-new', name: 'ห้องนอน', tags: [], kind: 'image', status: 'waiting', description: 'ห้องนอนกลางคืน', prompt: 'PROMPT TEXT FOR GEMINI',
};
const ready: Background = { ...waiting, id: 'bg-new', status: 'ready', imageFile: 'bg-new.png', key: 'k' };

type Call = { url: string; method: string; body?: BodyInit | null };

function mockApi(opts: { existing?: Background[]; warning?: string } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body });
    if (url === '/api/backgrounds' && method === 'GET') return json(opts.existing ?? []);
    if (url === '/api/backgrounds/request') return json(waiting);
    if (url === '/api/backgrounds/bg-new/image') return json({ background: ready, warning: opts.warning });
    return json({ message: 'ไม่พบ' }, 404);
  }));
  return calls;
}

const renderPage = () =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <Backgrounds />
      </ToastProvider>
    </MemoryRouter>,
  );

afterEach(() => vi.unstubAllGlobals());

async function requestScene(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'เพิ่มฉากใหม่' }));
  await user.type(screen.getByLabelText('ชื่อ'), 'ห้องนอน');
  await user.type(screen.getByLabelText('คำบรรยายภาษาไทย'), 'ห้องนอนกลางคืน');
  await user.click(screen.getByRole('button', { name: 'สร้าง prompt' }));
}

describe('Backgrounds library prompt flow', () => {
  it('เพิ่มฉากใหม่ posts request and shows prompt with copy button', async () => {
    const calls = mockApi();
    const user = userEvent.setup();
    renderPage();
    await requestScene(user);

    expect(await screen.findByDisplayValue('PROMPT TEXT FOR GEMINI')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '📋 คัดลอก prompt' })).toBeInTheDocument();
    expect(screen.getByText('สร้างภาพในแอป Gemini แล้วดาวน์โหลดมาวางที่นี่')).toBeInTheDocument();
    const post = calls.find((c) => c.url === '/api/backgrounds/request')!;
    expect(JSON.parse(post.body as string)).toEqual({ name: 'ห้องนอน', description: 'ห้องนอนกลางคืน' });
    expect(screen.getByRole('button', { name: 'สร้างด้วย AI (SVG)' })).toBeInTheDocument();
  });

  it('copy writes prompt to clipboard', async () => {
    mockApi();
    const user = userEvent.setup();
    renderPage();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await requestScene(user);
    await user.click(await screen.findByRole('button', { name: '📋 คัดลอก prompt' }));
    expect(writeText).toHaveBeenCalledWith('PROMPT TEXT FOR GEMINI');
    expect(await screen.findByText('คัดลอกแล้ว นำไปวางในแอป Gemini')).toBeInTheDocument();
  });

  it('copy falls back to execCommand when the clipboard API fails', async () => {
    mockApi({ existing: [waiting] });
    const user = userEvent.setup();
    renderPage();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true });
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await user.click(await screen.findByRole('button', { name: '📋 คัดลอก prompt' }));
    expect(exec).toHaveBeenCalledWith('copy');
    expect(await screen.findByText('คัดลอกแล้ว นำไปวางในแอป Gemini')).toBeInTheDocument();
  });

  it('upload fills waiting background', async () => {
    const calls = mockApi({ existing: [waiting], warning: 'ภาพไม่ใช่แนวตั้ง ระบบตัดให้พอดี' });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('รอภาพ')).toBeInTheDocument();
    // waiting backgrounds have no image to request
    expect(document.querySelector('img')).toBeNull();

    const file = new File([new Uint8Array([1, 2, 3])], 'scene.png', { type: 'image/png' });
    await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, file);

    await waitFor(() => expect(screen.queryByText('รอภาพ')).not.toBeInTheDocument());
    const up = calls.find((c) => c.url === '/api/backgrounds/bg-new/image')!;
    expect(up.method).toBe('POST');
    expect((up.body as FormData).get('file')).toBe(file);
    // the warning is shown as a warning, not an error
    const warn = await screen.findByText('ภาพไม่ใช่แนวตั้ง ระบบตัดให้พอดี');
    expect(warn.closest('.toast')).toHaveClass('toast-warning');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/toast';
import { Today } from '../src/pages/Today';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const script = { title: 'หมาแมวตกเหว', summary: '', caption: 'ขำๆ', hashtags: ['#การ์ตูน'], shots: [] };
const episode = (over: object) => ({
  id: 'e1', seriesId: 's1', number: 1, idea: 'ไอเดียทดสอบ', status: 'done', script,
  renderFile: 'e1.mp4', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
});

function mockApi(episodes: unknown[]) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : undefined });
    if (url.startsWith('/api/series')) return json([{ id: 's1', name: 'ซีรีส์ทดสอบ' }]);
    if (url.startsWith('/api/episodes?')) return json(episodes);
    if (url.startsWith('/api/render-queue')) return json([]);
    if (url.endsWith('/posted')) return json({});
    return json({ message: 'ไม่พบ' }, 404);
  }));
  return calls;
}

const renderToday = () =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <Today />
      </ToastProvider>
    </MemoryRouter>,
  );

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('Today', () => {
  it('disables โพสต์แล้ว until the AI checklist is ticked', async () => {
    const calls = mockApi([episode({})]);
    const user = userEvent.setup();
    renderToday();

    const post = await screen.findByRole('button', { name: 'ทำเครื่องหมายว่าโพสต์แล้ว' });
    expect(post).toBeDisabled();
    expect(screen.getByRole('link', { name: 'ดาวน์โหลดคลิป' })).toHaveAttribute('href', '/files/renders/e1.mp4');

    await user.click(screen.getByLabelText('ติดป้าย AI-generated แล้วหรือยัง'));
    expect(post).toBeEnabled();

    await user.click(post);
    await waitFor(() =>
      expect(calls.find((c) => c.url === '/api/episodes/e1/posted')?.body).toEqual({ aiLabelConfirmed: true }),
    );
  });

  it('shows the episode card with number, title, status and a link to the editor', async () => {
    mockApi([episode({ status: 'draft', renderFile: undefined })]);
    renderToday();
    expect(await screen.findByText('หมาแมวตกเหว')).toBeInTheDocument();
    expect(screen.getByText('EP 1')).toBeInTheDocument();
    expect(screen.getByText('ร่าง')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /หมาแมวตกเหว/ })).toHaveAttribute('href', '/episodes/e1');
    expect(screen.queryByText('ติดป้าย AI-generated แล้วหรือยัง')).not.toBeInTheDocument();
  });

  it('lists earlier unposted episodes under ตอนที่ยังค้างอยู่ and hides posted ones', async () => {
    const yesterday = new Date(Date.now() - 36 * 3600 * 1000).toISOString();
    const calls = mockApi([
      episode({ id: 'old1', number: 1, status: 'edited', renderFile: undefined, createdAt: yesterday,
        script: { ...script, title: 'ตอนเก่าค้าง' } }),
      episode({ id: 'old2', number: 2, status: 'posted', createdAt: yesterday,
        script: { ...script, title: 'ตอนเก่าโพสต์แล้ว' } }),
      episode({ id: 'new3', number: 3, status: 'draft', renderFile: undefined,
        script: { ...script, title: 'ตอนวันนี้' } }),
    ]);
    renderToday();

    const section = await screen.findByRole('region', { name: 'ตอนที่ยังค้างอยู่' });
    expect(section).toHaveTextContent('ตอนเก่าค้าง');
    expect(section).not.toHaveTextContent('ตอนวันนี้');
    expect(screen.queryByText('ตอนเก่าโพสต์แล้ว')).toBeNull();
    expect(screen.getByText('ตอนวันนี้')).toBeInTheDocument();
    expect(calls.some((c) => c.url.startsWith('/api/episodes?') && c.url.includes('createdOn'))).toBe(false);
  });
});

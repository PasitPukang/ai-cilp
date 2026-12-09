import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/toast';
import { Settings } from '../src/pages/Settings';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('Settings', () => {
  it('sends only changed fields and never the masked key', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        puts.push(JSON.parse(init.body as string));
        return json({});
      }
      return json({
        episodesPerDay: 2, llmProvider: 'claude-cli', llmFallback: 'none', claudeApiKey: '••••abcd',
        claudeModel: 'm', geminiApiKey: null, geminiModel: 'g', azureKey: null, azureRegion: 'southeastasia',
        renderSafeMode: true, renderAfterHour: null,
      });
    }));
    const user = userEvent.setup();
    render(<ToastProvider><Settings /></ToastProvider>);

    const perDay = await screen.findByLabelText('จำนวนตอนต่อวัน');
    await user.clear(perDay);
    await user.type(perDay, '3');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => expect(puts).toEqual([{ episodesPerDay: 3 }]));
    expect(await screen.findByText('บันทึกแล้ว')).toBeInTheDocument();
  });
});

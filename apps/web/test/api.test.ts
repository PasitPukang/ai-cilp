/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, PasteNeeded, request } from '../src/api';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('api request', () => {
  it('converts 409 paste into PasteNeeded and retry posts pastedResponse', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(409, { kind: 'paste', prompt: 'PROMPT TEXT', message: 'x' }))
      .mockResolvedValueOnce(json(200, [{ id: 'e1' }]));
    vi.stubGlobal('fetch', fetchMock);

    const err: any = await request('POST', '/api/episodes/draft-today', { seriesId: 's1' }).catch((e: any) => e);
    expect(err).toBeInstanceOf(PasteNeeded);
    expect(err.prompt).toBe('PROMPT TEXT');

    const result = await err.retry('{"title":"x"}');
    expect(result).toEqual([{ id: 'e1' }]);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/episodes/draft-today');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ seriesId: 's1', pastedResponse: '{"title":"x"}' });
  });

  it('adds pastedResponse as a form field for FormData requests', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(409, { kind: 'paste', prompt: 'P' }))
      .mockResolvedValueOnce(json(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.set('file', new Blob(['a']), 'a.txt');

    const err: any = await request('POST', '/api/series/s1/reference', form).catch((e: any) => e);
    await err.retry('answer');
    const sent = fetchMock.mock.calls[1][1].body as FormData;
    expect(sent.get('pastedResponse')).toBe('answer');
    expect(sent.get('file')).toBeInstanceOf(Blob);
  });

  it('throws ApiError with the server message for other failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(404, { message: 'ไม่พบตอนนี้' })));
    const err: any = await request('GET', '/api/episodes/x').catch((e: any) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(404);
    expect(err.message).toBe('ไม่พบตอนนี้');
  });
});

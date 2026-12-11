import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NARRATOR_ID, type Character, type Line, type Series as SeriesData, type Shot } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import { ToastProvider } from '../src/toast';
import { Characters } from '../src/pages/Characters';
import { Series } from '../src/pages/Series';
import { Settings } from '../src/pages/Settings';
import { LineCard } from '../src/components/LineCard';
import { ShotCard } from '../src/components/ShotCard';
import { newLine, syncLine } from '../src/scriptOps';
import { voiceForLine } from '../src/lineVoice';

vi.mock('@remotion/player', () => ({ Player: () => <div /> }));

const azureChar: Character = { ...PLACEHOLDER_CHARACTERS[1], id: 'c-new', name: 'น้องใหม่', locked: false };
const geminiVoice = { provider: 'gemini', voiceName: 'Puck', stylePrompt: 'ร่าเริง' } as const;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Call = { url: string; method: string; body?: BodyInit | null };
function mockApi(handlers: Record<string, (call: Call) => Response> = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { url, method: init?.method ?? 'GET', body: init?.body };
      calls.push(call);
      const custom = handlers[`${call.method} ${url}`];
      if (custom) return custom(call);
      if (url === '/api/characters') return json([azureChar]);
      if (url === '/api/backgrounds') return json([PLACEHOLDER_BACKGROUND]);
      if (url === '/api/voices/gemini') return json({ voices: ['Kore', 'Puck'] });
      return json({ message: 'ไม่พบ' }, 404);
    }),
  );
  return calls;
}
const body = (c: Call | undefined) => JSON.parse(c!.body as string);
const wrap = (path: string, ui: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>{ui}</ToastProvider>
    </MemoryRouter>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('gemini voice editor', () => {
  const renderChars = () =>
    wrap('/characters/c-new', (
      <Routes>
        <Route path="/characters/:id" element={<Characters />} />
      </Routes>
    ));

  it('gemini voice editor loads voice list and saves provider gemini', async () => {
    const calls = mockApi({ 'PUT /api/characters/c-new': () => json({ ...azureChar, voice: geminiVoice }) });
    const user = userEvent.setup();
    renderChars();

    await user.click(await screen.findByRole('radio', { name: 'Gemini (มีอารมณ์)' }));
    const select = await screen.findByLabelText('เสียง');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Puck' })).toBeInTheDocument());
    await user.selectOptions(select, 'Puck');
    await user.type(screen.getByLabelText('สไตล์เสียงพื้นฐาน'), 'ร่าเริง');
    await user.click(screen.getByRole('button', { name: 'บันทึกเสียง' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(body(calls.find((c) => c.method === 'PUT'))).toEqual({ voice: geminiVoice });
  });

  it('voice test sends the emotion and warns when the fallback voice was used', async () => {
    const calls = mockApi({
      'PUT /api/characters/c-new': () => json(azureChar),
      'POST /api/characters/c-new/voice-test': () => json({ file: 'v.wav', fallback: true }),
    });
    vi.stubGlobal('Audio', vi.fn(function () { return { play: vi.fn().mockResolvedValue(undefined) }; }));
    const user = userEvent.setup();
    renderChars();

    await user.click(await screen.findByRole('radio', { name: 'Gemini (มีอารมณ์)' }));
    await user.type(screen.getByLabelText('ลองอารมณ์'), 'โกรธจัด');
    await user.click(screen.getByRole('button', { name: 'ทดสอบเสียง' }));

    expect(await screen.findByText('Gemini ใช้ไม่ได้ตอนนี้ เสียงที่ได้ยินเป็นเสียงสำรอง Azure')).toBeInTheDocument();
    expect(body(calls.find((c) => c.url.endsWith('/voice-test'))).emotion).toBe('โกรธจัด');
  });
});

describe('series', () => {
  const series: SeriesData = {
    id: 's1', name: 'ซีรีส์', bible: '', styleGuide: '', characterIds: ['c-new'], captionTemplate: '',
    subtitleStyle: { fontSize: 84, topPx: 260, position: 'bottom' }, narrator: {}, allowNewBackgrounds: false,
  };

  it('series narrator and allowNewBackgrounds save', async () => {
    const calls = mockApi({
      'GET /api/series': () => json([series]),
      'PUT /api/series/s1': () => json(series),
    });
    const user = userEvent.setup();
    wrap('/series', <Series />);

    await user.selectOptions(await screen.findByLabelText('ผู้บรรยาย'), 'c-new');
    await user.click(screen.getByLabelText('ให้ AI ขอฉากใหม่ได้'));
    expect(screen.getByLabelText('ตำแหน่งซับไตเติล')).toHaveValue('bottom');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const sent = body(calls.find((c) => c.method === 'PUT'));
    expect(sent.narrator).toEqual({ characterId: 'c-new' });
    expect(sent.allowNewBackgrounds).toBe(true);
    expect(sent.subtitleStyle.position).toBe('bottom');
  });

  it('a separate narrator voice has its own editor', async () => {
    const calls = mockApi({ 'GET /api/series': () => json([series]), 'PUT /api/series/s1': () => json(series) });
    const user = userEvent.setup();
    wrap('/series', <Series />);

    await user.selectOptions(await screen.findByLabelText('ผู้บรรยาย'), 'เสียงแยก');
    await user.click(await screen.findByRole('radio', { name: 'Gemini (มีอารมณ์)' }));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Kore' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(body(calls.find((c) => c.method === 'PUT')).narrator).toEqual({
      voice: { provider: 'gemini', voiceName: 'Kore', stylePrompt: '' },
    });
  });
});

describe('fix round 1', () => {
  const series: SeriesData = {
    id: 's1', name: 'ซีรีส์', bible: '', styleGuide: '', characterIds: ['c-new'], captionTemplate: '',
    subtitleStyle: { fontSize: 84, topPx: 260, position: 'top' }, narrator: { characterId: 'c-new' }, allowNewBackgrounds: false,
  };

  it('unticking the narrator character clears the narrator', async () => {
    const calls = mockApi({ 'GET /api/series': () => json([series]), 'PUT /api/series/s1': () => json(series) });
    const user = userEvent.setup();
    wrap('/series', <Series />);
    expect(await screen.findByLabelText('ผู้บรรยาย')).toHaveValue('c-new');
    await user.click(screen.getByRole('checkbox', { name: 'น้องใหม่' }));
    expect(screen.getByLabelText('ผู้บรรยาย')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const sent = body(calls.find((c) => c.method === 'PUT'));
    expect(sent.narrator).toEqual({});
    expect(sent.characterIds).toEqual([]);
  });

  it('a dangling narrator loads as unset and saving sends narrator {}', async () => {
    const calls = mockApi({
      'GET /api/series': () => json([{ ...series, narrator: { characterId: 'gone' } }]),
      'PUT /api/series/s1': () => json(series),
    });
    const user = userEvent.setup();
    wrap('/series', <Series />);
    const select = await screen.findByLabelText('ผู้บรรยาย');
    expect(select).toHaveValue('');
    expect(screen.getByRole('option', { name: 'ยังไม่ตั้งผู้บรรยาย' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(body(calls.find((c) => c.method === 'PUT')).narrator).toEqual({});
  });

  it('a gemini voice not in the loaded list snaps to the first listed voice', async () => {
    mockApi({ 'GET /api/series': () => json([{ ...series, narrator: { voice: { provider: 'gemini', voiceName: 'Ghost', stylePrompt: '' } } }]) });
    wrap('/series', <Series />);
    await waitFor(() => expect(screen.getByLabelText('เสียง')).toHaveValue('Kore'));
    expect(screen.queryByRole('option', { name: 'Ghost' })).not.toBeInTheDocument();
  });

  it('narration without a narrator shows a hint and disables listen; บทพูด explains why it is disabled', () => {
    renderLine(narration, { shot: shot([], [narration]) });
    expect(screen.getByText('ยังไม่ได้ตั้งผู้บรรยายในหน้า ซีรีส์')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '▶ ฟัง' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'บทพูด' })).toHaveAttribute('title', 'ช็อตนี้ยังไม่มีตัวละคร เพิ่มตัวละครก่อน');
  });

  it('stale badge is not shown for narration lacking a narrator', () => {
    renderLine({ ...narration, audio: { file: 'a.wav', durationMs: 1, mouth: [], hash: 'x', provider: 'azure', fallback: false } });
    expect(screen.queryByText('เสียงเก่า')).not.toBeInTheDocument();
  });
});

describe('settings', () => {
  it('settings saves ttsModel and voiceFallback', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        puts.push(JSON.parse(init.body as string));
        return json({});
      }
      return json({
        episodesPerDay: 2, llmProvider: 'claude-cli', llmFallback: 'none', claudeApiKey: null, claudeModel: 'm',
        geminiApiKey: null, geminiModel: 'g', azureKey: null, azureRegion: 'r', renderSafeMode: true, renderAfterHour: null,
        ttsModel: 'gemini-3.8-flash-tts', voiceFallback: 'azure',
      });
    }));
    const user = userEvent.setup();
    wrap('/settings', <Settings />);

    const model = await screen.findByLabelText('รุ่นเสียง Gemini');
    expect(model).toHaveValue('gemini-3.8-flash-tts');
    await user.clear(model);
    await user.type(model, 'gemini-x-tts');
    await user.click(screen.getByLabelText('ใช้ Azure สำรองเมื่อ Gemini ใช้ไม่ได้'));
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => expect(puts).toEqual([{ ttsModel: 'gemini-x-tts', voiceFallback: 'none' }]));
  });
});

const shot = (characterIds: string[], lines: Line[] = []): Shot => ({
  id: 'sh', backgroundId: 'bg', camera: 'static',
  characters: characterIds.map((characterId) => ({ characterId, slot: 'center' as const, facing: 'right' as const })),
  lines,
});
const dialogue: Line = { id: 'l1', speakerId: 'c-new', kind: 'dialogue', emotion: '', text: 'สวัสดี', states: [{ characterId: 'c-new', expression: 'normal', action: 'idle' }], effects: [] };
const narration: Line = { ...dialogue, id: 'l2', speakerId: NARRATOR_ID, kind: 'narration', text: 'เล่าเรื่อง', states: [] };

function renderLine(line: Line, extra: Partial<React.ComponentProps<typeof LineCard>> = {}) {
  const onChange = vi.fn();
  render(
    <LineCard
      line={line}
      shot={shot(['c-new'], [line])}
      characters={{ 'c-new': azureChar }}
      narrator={{}}
      index={0}
      count={1}
      readOnly={false}
      audioBusy={null}
      audioMissing={false}
      ttsModel="m"
      onChange={onChange}
      onMove={vi.fn()}
      onDelete={vi.fn()}
      onPlay={vi.fn()}
      onRegenerate={vi.fn()}
      {...extra}
    />,
  );
  return onChange;
}

describe('line card', () => {
  it('line kind toggle sets narrator speaker', async () => {
    const user = userEvent.setup();
    const onChange = renderLine(dialogue);
    await user.click(screen.getByRole('button', { name: 'ผู้บรรยาย' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'narration', speakerId: NARRATOR_ID }));
  });

  it('switching back to บทพูด picks the first character in the shot', async () => {
    const user = userEvent.setup();
    const onChange = renderLine(narration);
    await user.click(screen.getByRole('button', { name: 'บทพูด' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'dialogue', speakerId: 'c-new' }));
  });

  it('emotion edit is saved', async () => {
    const user = userEvent.setup();
    const onChange = renderLine(dialogue);
    await user.type(screen.getByLabelText('อารมณ์'), 'ก');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ emotion: 'ก' }));
  });

  it('fallback badge shows', () => {
    renderLine({ ...dialogue, audio: { file: 'a.wav', durationMs: 1000, mouth: [], hash: 'x', provider: 'azure', fallback: true } });
    expect(screen.getByText('เสียงสำรอง')).toBeInTheDocument();
  });

  it('removing the last character is blocked while the shot has dialogue, allowed with only narration', () => {
    const props = {
      index: 0, count: 1, readOnly: false, cast: [azureChar], characters: { 'c-new': azureChar }, backgrounds: [PLACEHOLDER_BACKGROUND],
      narrator: {}, audioBusy: {}, missingAudio: new Set<string>(), ttsModel: 'm',
      onChange: vi.fn(), onMove: vi.fn(), onDelete: vi.fn(), onPlay: vi.fn(), onRegenerate: vi.fn(),
    };
    const { unmount } = render(<ShotCard {...props} shot={shot(['c-new'], [dialogue])} />);
    const blocked = screen.getByRole('button', { name: 'เอา น้องใหม่ ออกจากช็อต' });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAttribute('title', 'ช็อตนี้มีบทพูด ต้องมีตัวละครอย่างน้อย 1 ตัว');
    unmount();
    render(<ShotCard {...props} shot={shot(['c-new'], [narration])} />);
    expect(screen.getByRole('button', { name: 'เอา น้องใหม่ ออกจากช็อต' })).toBeEnabled();
  });
});

describe('scriptOps with narration', () => {
  it('syncLine keeps the narrator speaker and still fixes a dialogue speaker', () => {
    expect(syncLine(narration, shot(['c-new'])).speakerId).toBe(NARRATOR_ID);
    expect(syncLine({ ...dialogue, speakerId: 'gone' }, shot(['c-new'])).speakerId).toBe('c-new');
  });

  it('newLine on a shot with no characters makes a narration line', () => {
    const l = newLine(shot([]));
    expect(l).toMatchObject({ kind: 'narration', speakerId: NARRATOR_ID, states: [] });
  });
});

describe('voiceForLine', () => {
  const other = { ...azureChar, id: 'c2', voice: geminiVoice } as Character;
  const chars = { 'c-new': azureChar, c2: other };
  it('uses the speaker for dialogue', () => {
    expect(voiceForLine(dialogue, chars, {})).toBe(azureChar.voice);
  });
  it('narration uses the narrator character, else the separate voice, else undefined', () => {
    expect(voiceForLine(narration, chars, { characterId: 'c2' })).toBe(geminiVoice);
    expect(voiceForLine(narration, chars, { voice: azureChar.voice })).toBe(azureChar.voice);
    expect(voiceForLine(narration, chars, {})).toBeUndefined();
    expect(voiceForLine(narration, chars, undefined)).toBeUndefined();
  });
});

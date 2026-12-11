import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS, EXPRESSIONS, makeScriptSchema, type Character } from '@clip/core';
import { PLACEHOLDER_BACKGROUND, PLACEHOLDER_CHARACTERS } from '@clip/video';
import { ToastProvider } from '../src/toast';
import { Characters } from '../src/pages/Characters';
import { Backgrounds } from '../src/pages/Backgrounds';
import { Series } from '../src/pages/Series';
import { buildRigSampleScript } from '../src/rigSample';
import { BACKGROUND_IMAGE_RULES, checkImageFile } from '../src/imageFile';

// The real player needs a browser layout engine; the pages only hand it props.
vi.mock('@remotion/player', () => ({
  Player: (p: { durationInFrames: number }) => <div data-testid="player" data-frames={p.durationInFrames} />,
}));

const [lockedA] = PLACEHOLDER_CHARACTERS;
const unlocked: Character = { ...PLACEHOLDER_CHARACTERS[1], id: 'c-new', name: 'น้องใหม่', locked: false };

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
      if (url === '/api/characters') return json([lockedA, unlocked]);
      if (url === '/api/backgrounds') return json([PLACEHOLDER_BACKGROUND]);
      return json({ message: 'ไม่พบ' }, 404);
    }),
  );
  return calls;
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Routes>
          <Route path="/characters" element={<Characters />} />
          <Route path="/characters/:id" element={<Characters />} />
          <Route path="/backgrounds" element={<Backgrounds />} />
          <Route path="/series" element={<Series />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('buildRigSampleScript', () => {
  it('is one valid shot that shows every expression, then every action, with the character talking', () => {
    const script = buildRigSampleScript('c1', 'bg1');
    expect(makeScriptSchema({ characterIds: ['c1'], backgroundIds: ['bg1'] }).safeParse(script).success).toBe(true);
    expect(script.shots).toHaveLength(1);
    const [shot] = script.shots;
    expect(shot.backgroundId).toBe('bg1');
    expect(shot.characters).toEqual([{ characterId: 'c1', slot: 'center', facing: 'right' }]);
    expect(shot.lines.every((l) => l.speakerId === 'c1' && !l.audio)).toBe(true);
    const states = shot.lines.map((l) => l.states[0]);
    expect(states.slice(0, EXPRESSIONS.length).map((s) => [s.expression, s.action])).toEqual(
      EXPRESSIONS.map((e) => [e, 'idle']),
    );
    expect(states.slice(EXPRESSIONS.length).map((s) => s.action)).toEqual([...ACTIONS]);
    expect(shot.lines[0].text).toBe('ปกติ');
  });
});

describe('checkImageFile for backgrounds', () => {
  it('accepts WebP and files up to 20 MB, with Thai messages', () => {
    const r = BACKGROUND_IMAGE_RULES;
    expect(checkImageFile(new File(['x'], 'a.webp', { type: 'image/webp' }), r)).toBeNull();
    const mid = new File(['x'], 'a.png', { type: 'image/png' });
    Object.defineProperty(mid, 'size', { value: 18 * 1024 * 1024 });
    expect(checkImageFile(mid, r)).toBeNull();
    const big = new File(['x'], 'a.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    expect(checkImageFile(big, r)).toBe('ไฟล์ใหญ่เกิน 20MB');
    expect(checkImageFile(new File(['x'], 'a.gif', { type: 'image/gif' }), r)).toBe('รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP');
    // characters keep their own rules
    expect(checkImageFile(new File(['x'], 'a.webp', { type: 'image/webp' }))).toBe('รองรับเฉพาะไฟล์ PNG หรือ JPG');
  });
});

describe('checkImageFile', () => {
  it('accepts png/jpg up to 15 MB and explains anything else in Thai', () => {
    expect(checkImageFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
    expect(checkImageFile(new File(['x'], 'a.JPG', { type: 'image/jpeg' }))).toBeNull();
    expect(checkImageFile(new File(['x'], 'a.gif', { type: 'image/gif' }))).toBe('รองรับเฉพาะไฟล์ PNG หรือ JPG');
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 15 * 1024 * 1024 + 1 });
    expect(checkImageFile(big)).toBe('ไฟล์ใหญ่เกิน 15MB');
  });
});

describe('Characters', () => {
  it('locked character hides สั่งแก้ but keeps voice controls', async () => {
    mockApi();
    const user = userEvent.setup();
    renderAt('/characters/ph-a');

    const panel = await screen.findByRole('region', { name: `รายละเอียด ${lockedA.name}` });
    expect(within(panel).getByTestId('player')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'สั่งแก้' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'ล็อกตัวละคร' })).not.toBeInTheDocument();
    expect(within(panel).getByLabelText('เสียง')).toBeEnabled();
    expect(within(panel).getByRole('slider', { name: 'ระดับเสียง' })).toBeEnabled();
    expect(within(panel).getByRole('slider', { name: 'ความเร็ว' })).toBeEnabled();
    expect(within(panel).getByRole('button', { name: 'ทดสอบเสียง' })).toBeEnabled();
    expect(within(panel).getByRole('button', { name: 'บันทึกเสียง' })).toBeEnabled();

    // The unlocked one can still be revised and locked.
    await user.click(screen.getByRole('button', { name: /น้องใหม่/ }));
    const other = await screen.findByRole('region', { name: 'รายละเอียด น้องใหม่' });
    expect(within(other).getByRole('button', { name: 'สั่งแก้' })).toBeInTheDocument();
    expect(within(other).getByRole('button', { name: 'ล็อกตัวละคร' })).toBeInTheDocument();
  });

  it('lock asks for confirmation with the exact warning, then posts lock', async () => {
    const calls = mockApi({ 'POST /api/characters/c-new/lock': () => json({ ...unlocked, locked: true }) });
    const user = userEvent.setup();
    renderAt('/characters/c-new');

    await user.click(await screen.findByRole('button', { name: 'ล็อกตัวละคร' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('ล็อกแล้วจะแก้หน้าตาไม่ได้ (แก้เสียงได้)')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'ล็อก' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/characters/c-new/lock' && c.method === 'POST')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'สั่งแก้' })).not.toBeInTheDocument());
  });

  it('voice test sends the unsaved voice and the sample sentence', async () => {
    const calls = mockApi({ 'POST /api/characters/ph-a/voice-test': () => json({ file: 'v.mp3' }) });
    const play = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('Audio', vi.fn(function () {
      return { play };
    }));
    const user = userEvent.setup();
    renderAt('/characters/ph-a');

    await user.selectOptions(await screen.findByLabelText('เสียง'), 'th-TH-AcharaNeural');
    await user.click(screen.getByRole('button', { name: 'ทดสอบเสียง' }));
    await waitFor(() => expect(play).toHaveBeenCalled());
    const call = calls.find((c) => c.url === '/api/characters/ph-a/voice-test')!;
    expect(JSON.parse(call.body as string)).toEqual({
      text: `สวัสดีครับ ผมชื่อ ${lockedA.name}`,
      voice: { ...lockedA.voice, voiceName: 'th-TH-AcharaNeural' },
    });
    expect(Audio).toHaveBeenCalledWith('/files/audio/v.mp3');
  });

  it('generate form posts multipart with image', async () => {
    const created: Character = { ...unlocked, id: 'c-gen', name: 'แมวส้ม' };
    const calls = mockApi({ 'POST /api/characters/generate': () => json(created) });
    const user = userEvent.setup();
    renderAt('/characters');

    await user.click(await screen.findByRole('button', { name: 'สร้างตัวละครจากคำบรรยาย' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('ชื่อ'), 'แมวส้ม');
    await user.type(within(dialog).getByLabelText('นิสัย'), 'ขี้เกียจ');
    await user.type(within(dialog).getByLabelText('หน้าตา'), 'แมวอ้วนสีส้ม');
    const image = new File(['png-bytes'], 'ref.png', { type: 'image/png' });
    await user.upload(within(dialog).getByLabelText('รูปอ้างอิง (ไม่ใส่ก็ได้)'), image);
    await user.click(within(dialog).getByRole('button', { name: 'สร้างตัวละคร' }));

    await screen.findByRole('region', { name: 'รายละเอียด แมวส้ม' });
    const call = calls.find((c) => c.url === '/api/characters/generate')!;
    expect(call.method).toBe('POST');
    const form = call.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('name')).toBe('แมวส้ม');
    expect(form.get('personality')).toBe('ขี้เกียจ');
    expect(form.get('description')).toBe('แมวอ้วนสีส้ม');
    expect((form.get('image') as File).name).toBe('ref.png');
  });

  it('generate falls back to paste mode and the retry keeps the image', async () => {
    let n = 0;
    const calls = mockApi({
      'POST /api/characters/generate': () =>
        ++n === 1 ? json({ kind: 'paste', prompt: 'วาดตัวละคร' }, 409) : json({ ...unlocked, id: 'c-p', name: 'แมว' }),
    });
    const user = userEvent.setup();
    renderAt('/characters');

    await user.click(await screen.findByRole('button', { name: 'สร้างตัวละครจากคำบรรยาย' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('ชื่อ'), 'แมว');
    await user.type(within(dialog).getByLabelText('หน้าตา'), 'แมวขาว');
    await user.upload(within(dialog).getByLabelText('รูปอ้างอิง (ไม่ใส่ก็ได้)'), new File(['x'], 'r.jpg', { type: 'image/jpeg' }));
    await user.click(within(dialog).getByRole('button', { name: 'สร้างตัวละคร' }));

    await user.type(await screen.findByLabelText('วางคำตอบ JSON ที่นี่'), '{{}');
    await user.click(screen.getByRole('button', { name: 'ส่ง' }));
    await screen.findByRole('region', { name: 'รายละเอียด แมว' });
    const retry = calls.filter((c) => c.url === '/api/characters/generate')[1].body as FormData;
    expect(retry.get('pastedResponse')).toBe('{}');
    expect((retry.get('image') as File).name).toBe('r.jpg');
  });
});

describe('Backgrounds', () => {
  it('rejects a non-image upload on the client with a Thai message', async () => {
    const calls = mockApi();
    const user = userEvent.setup({ applyAccept: false });
    renderAt('/backgrounds');

    await user.click(await screen.findByRole('button', { name: 'อัปโหลดรูปฉาก' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('ชื่อฉาก'), 'ห้องนอน');
    await user.upload(within(dialog).getByLabelText('ไฟล์รูป (PNG/JPG/WebP)'), new File(['x'], 'a.gif', { type: 'image/gif' }));
    expect(within(dialog).getByText('รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'อัปโหลด' })).toBeDisabled();
    expect(calls.some((c) => c.url === '/api/backgrounds/upload')).toBe(false);
  });

  it('uploads name, tags and file as multipart', async () => {
    const calls = mockApi({
      'POST /api/backgrounds/upload': () => json({ background: { id: 'b2', name: 'ห้องนอน', tags: ['บ้าน'], kind: 'image', imageFile: 'b2.png' } }),
    });
    const user = userEvent.setup();
    renderAt('/backgrounds');

    await user.click(await screen.findByRole('button', { name: 'อัปโหลดรูปฉาก' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('ชื่อฉาก'), 'ห้องนอน');
    await user.type(within(dialog).getByLabelText('แท็ก (คั่นด้วยจุลภาค)'), 'บ้าน, กลางคืน');
    await user.upload(within(dialog).getByLabelText('ไฟล์รูป (PNG/JPG/WebP)'), new File(['x'], 'room.png', { type: 'image/png' }));
    await user.click(within(dialog).getByRole('button', { name: 'อัปโหลด' }));

    await screen.findByText('ห้องนอน');
    const form = calls.find((c) => c.url === '/api/backgrounds/upload')!.body as FormData;
    expect(form.get('name')).toBe('ห้องนอน');
    expect(form.get('tags')).toBe('บ้าน, กลางคืน');
    expect((form.get('file') as File).name).toBe('room.png');
  });
});

describe('Series', () => {
  const series = {
    id: 's1', name: 'ซีรีส์ทดลอง', bible: 'เดิม', styleGuide: 'สไตล์เดิม', characterIds: ['ph-a'],
    captionTemplate: '', subtitleStyle: { fontSize: 84, topPx: 260 },
  };

  it('analyses a reference clip, shows progress, then shows the new style guide', async () => {
    let finish!: (r: Response) => void;
    const calls = mockApi({
      'GET /api/series': () => json([series]),
      'POST /api/series/s1/reference': () => new Promise<Response>((r) => (finish = r)) as unknown as Response,
    });
    const user = userEvent.setup();
    renderAt('/series');

    await user.upload(await screen.findByLabelText('วิเคราะห์คลิปอ้างอิง'), new File(['v'], 'clip.mp4', { type: 'video/mp4' }));
    expect(await screen.findByText(/กำลังวิเคราะห์…/)).toBeInTheDocument();
    finish(json({ styleGuide: 'สไตล์เดิม\n\n## จากคลิปอ้างอิง\nจังหวะเร็ว' }));
    await waitFor(() => expect(screen.getByLabelText('แนวทางสไตล์')).toHaveValue('สไตล์เดิม\n\n## จากคลิปอ้างอิง\nจังหวะเร็ว'));
    expect(screen.queryByText(/กำลังวิเคราะห์…/)).not.toBeInTheDocument();
    const form = calls.find((c) => c.url === '/api/series/s1/reference')!.body as FormData;
    expect((form.get('file') as File).name).toBe('clip.mp4');
  });

  it('ignores a finished analysis when another series was selected meanwhile', async () => {
    const other = { ...series, id: 's2', name: 'ซีรีส์อื่น', styleGuide: 'สไตล์ของอีกเรื่อง' };
    let finish!: (r: Response) => void;
    mockApi({
      'GET /api/series': () => json([series, other]),
      'POST /api/series/s1/reference': () => new Promise<Response>((r) => (finish = r)) as unknown as Response,
    });
    const user = userEvent.setup();
    renderAt('/series');

    await user.upload(await screen.findByLabelText('วิเคราะห์คลิปอ้างอิง'), new File(['v'], 'clip.mp4', { type: 'video/mp4' }));
    await user.selectOptions(screen.getByLabelText('ซีรีส์'), 's2');
    expect(screen.getByLabelText('แนวทางสไตล์')).toHaveValue('สไตล์ของอีกเรื่อง');
    finish(json({ styleGuide: 'ผลวิเคราะห์ของ s1' }));
    await waitFor(() => expect(screen.queryByText(/กำลังวิเคราะห์…/)).not.toBeInTheDocument());
    expect(screen.getByLabelText('แนวทางสไตล์')).toHaveValue('สไตล์ของอีกเรื่อง');
    // the result still belongs to s1: switching back shows it
    await user.selectOptions(screen.getByLabelText('ซีรีส์'), 's1');
    expect(screen.getByLabelText('แนวทางสไตล์')).toHaveValue('ผลวิเคราะห์ของ s1');
  });

  it('shows a saved font size above the cap clamped to 90, with the slider max at 90', async () => {
    mockApi({ 'GET /api/series': () => json([{ ...series, subtitleStyle: { fontSize: 120, topPx: 260 } }]) });
    renderAt('/series');
    const slider = await screen.findByLabelText('ขนาดตัวอักษร');
    expect(slider).toHaveAttribute('max', '90');
    expect(slider).toHaveValue('90');
  });

  it('saves membership and subtitle style with PUT', async () => {
    const calls = mockApi({
      'GET /api/series': () => json([series]),
      'PUT /api/series/s1': (c) => json({ ...series, ...JSON.parse(c.body as string) }),
    });
    const user = userEvent.setup();
    renderAt('/series');

    await user.click(await screen.findByLabelText('น้องใหม่'));
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const body = JSON.parse(calls.find((c) => c.method === 'PUT')!.body as string);
    expect(body.characterIds).toEqual(['ph-a', 'c-new']);
    expect(body.subtitleStyle).toEqual({ fontSize: 84, topPx: 260 });
  });
});

import { describe, expect, it } from 'vitest';
import { BONES, EXPRESSIONS, type Character } from '@clip/core';
import { PLACEHOLDER_CHARACTERS } from '@clip/video';
import { openDb } from '../src/db/db';
import { createRepos, LockedError, NotFoundError } from '../src/db/repos';
import { GenerationError } from '../src/llm/generateValidated';
import type { LlmClient, LlmRequest } from '../src/llm/types';
import { SvgRejectedError, sanitizeRig, sanitizeSvgFragment } from '../src/svg/sanitize';
import {
  buildCharacterPrompt,
  generateCharacter,
  lockCharacter,
  reviseCharacter,
} from '../src/services/characterService';

const part = (svg = '<circle cx="1" cy="1" r="2" fill="#000"/>') => ({ pivot: [0, 0] as [number, number], z: 0, svg });
const rig = (over: { headSvg?: string; angryEyes?: string } = {}): Character['rig'] => ({
  canvas: { width: 400, height: 800 },
  bones: {
    ...Object.fromEntries(BONES.map((b) => [b, part()])),
    ...(over.headSvg ? { head: part(over.headSvg) } : {}),
  } as Character['rig']['bones'],
  face: {
    anchor: [0, 0],
    eyes: { ...Object.fromEntries(EXPRESSIONS.map((e) => [e, '<circle r="3"/>'])), ...(over.angryEyes ? { angry: over.angryEyes } : {}) } as never,
    brows: Object.fromEntries(EXPRESSIONS.map((e) => [e, '<path d="M0 0 L5 5" stroke="#222"/>'])) as never,
    mouths: ['<line x1="0" y1="0" x2="5" y2="0"/>', '', '', '', '', ''],
  },
});

function fakeLlm(responses: string[]) {
  const calls: LlmRequest[] = [];
  const llm: LlmClient = {
    name: 'fake',
    async complete(req) {
      calls.push(req);
      const next = responses.shift();
      if (next === undefined) throw new Error('no more responses');
      return next;
    },
  };
  return { llm, calls };
}
const setup = (responses: string[] = []) => {
  const repos = createRepos(openDb(':memory:'));
  return { repos, ...fakeLlm(responses) };
};
const input = { name: 'หมูเด้ง', personality: 'ขี้เล่น', description: 'หมูน้อยใส่แว่น' };

describe('sanitizeSvgFragment', () => {
  it('passes clean fragments unchanged', () => {
    const f = '<circle cx="1" cy="1" r="2" fill="#000"/>';
    expect(sanitizeSvgFragment(f)).toBe(f);
    expect(sanitizeSvgFragment('')).toBe('');
    const ok = '<path fill="rgb(1,2,3)" style="fill:url(#a);stroke:#222;stroke-width:6;stop-color:hsla(0,0%,0%,.5);opacity:.5;"/><g><title>&amp;&#x41;&#66;</title></g>';
    expect(sanitizeSvgFragment(ok)).toBe(ok);
    const ok2 = '<g transform="translate(1,2) rotate(3) scale(2) matrix(1 0 0 1 0 0) skewX(1) skewY(2)" clip-path="url(#c)" mask="none"><title>&#x41;&#x42;</title></g><path d="M0 0 L5 5" points="1,2 3,4" fill="none"/>';
    expect(sanitizeSvgFragment(ok2)).toBe(ok2);
    const g = '<defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="1" height="1" fill="url(#a)" style="stroke:#222"/>';
    expect(sanitizeSvgFragment(g)).toBe(g);
  });

  it.each([
    ['script', '<script>alert(1)</script>'],
    ['onclick', '<rect onclick="x"/>'],
    ['element <a>', '<a href="https://x"></a>'],
    ['foreignObject', '<foreignObject/>'],
    ['image', '<image href="http://x/a.png"/>'],
    ['use', '<use href="http://x#a"/>'],
    ['iframe', '<iframe/>'],
    ['style', '<style>@import url(x)</style>'],
    ['href', '<path href="#a" d="M0 0"/>'],
    ['SCRIPT', '<SCRIPT>1</SCRIPT>'],
    ['xlink:href', '<path xlink:href="#a" d="M0 0"/>'],
  ])('rejects %s with detail naming it', (name, frag) => {
    const err = (() => {
      try {
        sanitizeSvgFragment(frag);
      } catch (e) {
        return e as SvgRejectedError;
      }
    })();
    expect(err).toBeInstanceOf(SvgRejectedError);
    expect(err!.message).toBe('SVG ที่ได้ไม่ปลอดภัยหรือไม่สมบูรณ์');
    expect(err!.detail).toContain(name);
  });

  it.each([
    ['malformed xml', '<path d="M0 0"'],
    ['unclosed element', '<g><path d="M0 0"/>'],
    ['javascript: in fill', '<path fill="java&#x73;cript:alert(1)"/>'],
    ['javascript: spaced', '<path fill=" JaVa\tScRiPt:alert(1)"/>'],
    ['external url()', '<path fill="url(http://evil/x.svg#a)"/>'],
    ['external url() in style', '<path style="fill:url( \'http://evil\' )"/>'],
    ['@import in style attr', '<path style="@import \'x\'"/>'],
    ['expression() in style', '<path style="width:expression(alert(1))"/>'],
    ['css escape in style', '<path style="fill:\\75rl(http://x)"/>'],
    ['doctype/entity', '<!DOCTYPE x [<!ENTITY a "b">]><g/>'],
    ['stray text', '<g>hello</g>'],
    ['unknown attribute', '<g data-x="1"/>'],
    ['svg inside', '<svg><g/></svg>'],
    ['html-comment bypass 1', '<!--><img src=x onerror=alert(1)>-->'],
    ['html-comment bypass 2', '<g/><!-- --!><image href="x" onerror="alert(1)"/> --><g/>'],
    ['html-comment bypass 3', '<!--><a href="javascript:alert(1)">x</a>-->'],
    ['plain comment', '<g/><!-- hi --><g/>'],
    ['CDATA', '<g><![CDATA[x]]></g>'],
    ['named ref lpar in style', '<path style="cursor:url&lpar;http://169.254.169.254/x.png&rpar;,auto"/>'],
    ['named ref lpar in fill', '<path fill="url&lpar;http://evil.example/x.svg#a)"/>'],
    ['named ref bsol in style', '<path style="fill:&bsol;75rl(http://evil.example/x)"/>'],
    ['named ref colon', '<path fill="javascript&colon;alert(1)"/>'],
    ['bare ampersand', '<path fill="a&b"/>'],
    ['image-set in style', "<path style=\"cursor:image-set('http://evil.example/x.png' 1x),auto\"/>"],
    ['style property not allowlisted', '<path style="cursor:pointer"/>'],
    ['style quoted value', '<path style="fill:\'red\'"/>'],
    ['style unknown function', '<path style="fill:var(--x)"/>'],
    ['mask image-set', `<rect mask="image-set('http://evil/x.png' 1x)"/>`],
    ['mask gradient', '<rect mask="linear-gradient(red,blue)"/>'],
    ['mask url+extra', '<rect mask="url(#a) url(#b)"/>'],
    ['fill image-set', `<rect fill="image-set('http://evil/x.png' 1x)"/>`],
    ['fill unquoted image-set', '<rect fill="image-set(x 1x)"/>'],
    ['clip-path path()', `<rect clip-path="path('M0 0')"/>`],
    ['clip-path inset', '<rect clip-path="inset(0)"/>'],
    ['transform unknown fn', '<g transform="translate(1) foo(2)"/>'],
    ['uppercase AMP', '<g><title>&AMP;</title></g>'],
    ['uppercase LT', '<g><title>&LT;</title></g>'],
    ['style bare token', '<path style="fill"/>'],
  ])('rejects %s', (_n, frag) => {
    expect(() => sanitizeSvgFragment(frag)).toThrow(SvgRejectedError);
  });

  it('allows title/desc text', () => {
    const f = '<g><title>ตัว</title><desc>x</desc></g>';
    expect(sanitizeSvgFragment(f)).toBe(f);
  });
});

describe('sanitizeRig', () => {
  it('passes every placeholder character rig unchanged', () => {
    for (const c of PLACEHOLDER_CHARACTERS) expect(sanitizeRig(c.rig)).toEqual(c.rig);
  });

  it('reports the path of the offending part', () => {
    const bad = rig({ headSvg: '<script/>' });
    try {
      sanitizeRig(bad);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SvgRejectedError);
      expect((e as SvgRejectedError).path).toEqual(['bones', 'head', 'svg']);
    }
    try {
      sanitizeRig(rig({ angryEyes: '<rect onload="x"/>' }));
      expect.unreachable();
    } catch (e) {
      expect((e as SvgRejectedError).path).toEqual(['face', 'eyes', 'angry']);
    }
  });
});

describe('buildCharacterPrompt', () => {
  it('contains the rig contract', () => {
    const p = buildCharacterPrompt({ description: 'หมูน้อยใส่แว่น' });
    for (const s of ['400', '800', 'arm_l_upper', 'หมูน้อยใส่แว่น', 'crying', 'stroke-width', '#222']) expect(p).toContain(s);
    expect(p).toContain('[200,420]');
    for (const s of ['stroke-dasharray', 'stop-opacity', 'rgba', 'คอมเมนต์', 'image-set']) expect(p).toContain(s);
  });
  it('includes previous rig and instruction for revisions', () => {
    const p = buildCharacterPrompt({ description: 'x', previous: rig(), instruction: 'ทำหูให้ใหญ่ขึ้น' });
    expect(p).toContain('ทำหูให้ใหญ่ขึ้น');
    expect(p).toContain('"canvas"');
  });
});

describe('generateCharacter', () => {
  it('saves a valid rig unlocked with the default voice, passing imagePaths through', async () => {
    const { repos, llm, calls } = setup([JSON.stringify(rig())]);
    const c = await generateCharacter({ ...input, imagePaths: ['/tmp/a.png'] }, { repos, llm });
    expect(c.locked).toBe(false);
    expect(c.voice).toEqual({ provider: 'azure', voiceName: 'th-TH-PremwadeeNeural', pitchPct: 0, ratePct: 0 });
    expect(c.name).toBe('หมูเด้ง');
    expect(repos.characters.get(c.id)).toEqual(c);
    expect(calls[0].imagePaths).toEqual(['/tmp/a.png']);
  });

  it('retries with the exact rejection reason, then succeeds', async () => {
    const { repos, llm, calls } = setup([JSON.stringify(rig({ headSvg: '<script>1</script>' })), JSON.stringify(rig())]);
    await generateCharacter(input, { repos, llm });
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt).toContain('bones.head.svg');
    expect(calls[1].prompt).toContain('script');
  });

  it('rejects a comment-parser-differential payload in a bone svg and saves nothing', async () => {
    const bad = JSON.stringify(rig({ headSvg: '<!--><img src=x onerror=alert(1)>-->' }));
    const { repos, llm } = setup([bad, bad, bad]);
    await expect(generateCharacter(input, { repos, llm })).rejects.toBeInstanceOf(GenerationError);
    expect(repos.characters.list()).toHaveLength(0);
  });

  it('rejects after retries when the rig keeps a script tag, saving nothing', async () => {
    const bad = JSON.stringify(rig({ headSvg: '<script>alert(1)</script>' }));
    const { repos, llm } = setup([bad, bad, bad]);
    await expect(generateCharacter(input, { repos, llm })).rejects.toBeInstanceOf(GenerationError);
    expect(repos.characters.list()).toHaveLength(0);
  });
});

describe('reviseCharacter / lockCharacter', () => {
  it('revises an unlocked character using previous rig and instruction', async () => {
    const next = rig({ headSvg: '<circle r="99"/>' });
    const { repos, llm, calls } = setup([JSON.stringify(rig()), JSON.stringify(next)]);
    const c = await generateCharacter(input, { repos, llm });
    const r = await reviseCharacter(c.id, 'หัวโตขึ้น', { repos, llm });
    expect(r.rig.bones.head.svg).toBe('<circle r="99"/>');
    expect(repos.characters.get(c.id)!.rig).toEqual(next);
    expect(calls[1].prompt).toContain('หัวโตขึ้น');
    expect(calls[1].prompt).toContain('"canvas"');
  });

  it('locked character → LockedError without calling the LLM', async () => {
    const { repos, llm, calls } = setup([JSON.stringify(rig())]);
    const c = await generateCharacter(input, { repos, llm });
    const locked = lockCharacter(c.id, { repos, llm });
    expect(locked.locked).toBe(true);
    await expect(reviseCharacter(c.id, 'x', { repos, llm })).rejects.toBeInstanceOf(LockedError);
    expect(calls).toHaveLength(1);
  });

  it('unknown id → NotFoundError', async () => {
    const { repos, llm } = setup();
    await expect(reviseCharacter('nope', 'x', { repos, llm })).rejects.toBeInstanceOf(NotFoundError);
  });
});

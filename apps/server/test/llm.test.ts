import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsSchema } from '@clip/core';
import { extractJson } from '../src/llm/json';
import { buildClaudeCommand, createClaudeCli } from '../src/llm/claudeCli';
import { createGemini } from '../src/llm/gemini';
import { createClaudeApi } from '../src/llm/claudeApi';
import { createPaste } from '../src/llm/paste';
import { createLlm } from '../src/llm/factory';
import {
  LlmQuotaError,
  LlmUnavailableError,
  LlmUnsupportedError,
  PasteRequiredError,
} from '../src/llm/types';

type Call = { cmd: string; args: string[]; opts: any; stdin: string };

function fakeSpawn(
  behavior: { stdout?: string; stderr?: string; code?: number; enoent?: boolean; hang?: boolean },
  calls: Call[] = [],
) {
  const impl = ((cmd: string, args: string[], opts: any) => {
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      return true;
    };
    const call: Call = { cmd, args, opts, stdin: '' };
    calls.push(call);
    child.stdin.on('data', (d: Buffer) => (call.stdin += d.toString()));
    if (behavior.enoent) {
      setImmediate(() => child.emit('error', Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })));
    } else if (!behavior.hang) {
      child.stdin.on('end', () =>
        setImmediate(() => {
          if (behavior.stdout) child.stdout.write(behavior.stdout);
          if (behavior.stderr) child.stderr.write(behavior.stderr);
          child.stdout.end();
          child.stderr.end();
          setImmediate(() => child.emit('close', behavior.code ?? 0));
        }),
      );
    }
    return child;
  }) as any;
  return { impl, calls };
}

const ok = (result: string) => JSON.stringify({ is_error: false, result });

describe('extractJson', () => {
  it('handles fenced and prose-wrapped JSON', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('นี่คือผลลัพธ์ {"a":{"b":"x}y \\" z"},"c":[1]} จบ {"d":2}')).toEqual({
      a: { b: 'x}y " z' },
      c: [1],
    });
  });
  it('throws SyntaxError when no JSON', () => {
    expect(() => extractJson('ไม่มี json')).toThrow(SyntaxError);
    expect(() => extractJson('ไม่มี json')).toThrow('ไม่พบ JSON ในคำตอบ');
  });
});

describe('buildClaudeCommand', () => {
  it('passes args through on linux without shell', () => {
    expect(buildClaudeCommand(['-p', '--tools', ''], 'linux')).toEqual({
      command: 'claude',
      args: ['-p', '--tools', ''],
      shell: false,
    });
  });
  it('doubles trailing backslashes before the closing quote on win32', () => {
    expect(buildClaudeCommand(['C:\\dir\\'], 'win32').args).toEqual(['"C:\\dir\\\\"']);
  });
  it('quotes every arg on win32 and uses a shell', () => {
    const r = buildClaudeCommand(['-p', '--tools', '', 'C:\\My Dir\\a"b'], 'win32');
    expect(r.shell).toBe(true);
    expect(r.args).toEqual(['"-p"', '"--tools"', '""', '"C:\\My Dir\\a\\"b"']);
  });
});

describe('claudeCli', () => {
  it('sends the prompt on stdin, never passes --bare, returns result', async () => {
    const { impl, calls } = fakeSpawn({ stdout: ok('สวัสดี') });
    const out = await createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'เขียนบท' });
    expect(out).toBe('สวัสดี');
    expect(calls[0].stdin).toBe('เขียนบท');
    expect(calls[0].args).not.toContain('--bare');
    expect(calls[0].args).toEqual(
      process.platform === 'win32'
        ? ['"-p"', '"--output-format"', '"json"', '"--permission-mode"', '"dontAsk"', '"--tools"', '""']
        : ['-p', '--output-format', 'json', '--permission-mode', 'dontAsk', '--tools', ''],
    );
    expect(calls[0].opts.shell).toBe(process.platform === 'win32');
  });

  it('ENOENT → LlmUnavailableError with Thai message', async () => {
    const { impl } = fakeSpawn({ enoent: true });
    const p = createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' });
    await expect(p).rejects.toBeInstanceOf(LlmUnavailableError);
    await expect(p).rejects.toThrow('ไม่พบคำสั่ง claude กรุณาติดตั้ง Claude Code และล็อกอินก่อน');
  });

  it("'usage limit reached' → LlmQuotaError", async () => {
    const { impl } = fakeSpawn({
      stdout: JSON.stringify({ is_error: true, result: 'Claude AI usage limit reached' }),
      code: 1,
    });
    const p = createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' });
    await expect(p).rejects.toBeInstanceOf(LlmQuotaError);
    await expect(p).rejects.toThrow('โควตา Claude ของแพ็กเกจเต็มชั่วคราว');
  });

  it('auth error text → LlmUnavailableError', async () => {
    const { impl } = fakeSpawn({ stdout: JSON.stringify({ is_error: true, result: 'Please login first' }), code: 1 });
    await expect(createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
  });

  it('real unsigned-CLI output → LlmUnavailableError with Thai sign-in message', async () => {
    const captured = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result:
        "Authentication error · Claude Code isn't signed in inside this container, so a retry won't help · Do the work with your own tools or subagents instead",
      terminal_reason: 'api_error',
    });
    const { impl } = fakeSpawn({ stdout: captured, code: 1 });
    const p = createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' });
    await expect(p).rejects.toBeInstanceOf(LlmUnavailableError);
    await expect(p).rejects.toThrow('Claude Code ยังไม่ได้ล็อกอิน กรุณาเปิดเทอร์มินัลแล้วพิมพ์ claude เพื่อล็อกอินก่อน');
  });

  it('non-zero exit without JSON → LlmUnavailableError carrying stderr', async () => {
    const { impl } = fakeSpawn({ stderr: 'boom happened', code: 2 });
    const p = createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' });
    await expect(p).rejects.toBeInstanceOf(LlmUnavailableError);
    await expect(p).rejects.toThrow('boom happened');
  });

  it('with imagePaths passes --allowedTools Read and unique --add-dir, and lists paths in prompt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-'));
    const a = path.join(dir, 'a.png');
    const b = path.join(dir, 'b.png');
    const { impl, calls } = fakeSpawn({ stdout: ok('{}') });
    await createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'ดูรูป', imagePaths: [a, b] });
    const strip = (s: string) => s.replace(/^"|"$/g, '');
    const args = calls[0].args.map(strip);
    expect(args).toContain('--allowedTools');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Read');
    expect(args[args.indexOf('--tools') + 1]).toBe('Read');
    const i = args.indexOf('--add-dir');
    expect(args.slice(i + 1)).toEqual([dir]);
    expect(calls[0].stdin).toContain(a);
    expect(calls[0].stdin).toContain(b);
    expect(args).not.toContain('--bare');
  });

  it('times out after 300 s: kills child and throws Thai error', async () => {
    const { vi } = await import('vitest');
    vi.useFakeTimers();
    try {
      const { impl, calls } = fakeSpawn({ hang: true });
      const p = createClaudeCli({ spawnImpl: impl }).complete({ prompt: 'x' });
      const assertion = expect(p).rejects.toThrow('Claude ใช้เวลานานเกินไป');
      await vi.advanceTimersByTimeAsync(300_000);
      await assertion;
      expect(calls.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('gemini', () => {
  it('sends responseMimeType application/json and x-goog-api-key, with inline images', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-'));
    const img = path.join(dir, 'p.jpg');
    fs.writeFileSync(img, Buffer.from([1, 2, 3]));
    let seen: { url: string; init: any } | undefined;
    const fetchImpl = (async (url: string, init: any) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a"' }, { text: ':1}' }] } }] }),
        { status: 200 },
      );
    }) as any;
    const out = await createGemini({ apiKey: 'K', model: 'm1', fetchImpl }).complete({
      prompt: 'hi',
      imagePaths: [img],
    });
    expect(out).toBe('{"a":1}');
    expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/m1:generateContent');
    expect(seen!.init.headers['x-goog-api-key']).toBe('K');
    const body = JSON.parse(seen!.init.body);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.contents[0].role).toBe('user');
    expect(body.contents[0].parts[0]).toEqual({ text: 'hi' });
    expect(body.contents[0].parts[1]).toEqual({
      inline_data: { mime_type: 'image/jpeg', data: Buffer.from([1, 2, 3]).toString('base64') },
    });
  });

  it('maps 429 → quota and 401/403 → invalid key', async () => {
    const mk = (status: number) =>
      createGemini({ apiKey: 'K', model: 'm', fetchImpl: (async () => new Response('{}', { status })) as any });
    await expect(mk(429).complete({ prompt: 'x' })).rejects.toBeInstanceOf(LlmQuotaError);
    await expect(mk(429).complete({ prompt: 'x' })).rejects.toThrow('โควตา Gemini เต็ม ลองใหม่ภายหลัง');
    await expect(mk(403).complete({ prompt: 'x' })).rejects.toThrow('คีย์ Gemini ไม่ถูกต้อง');
    await expect(mk(401).complete({ prompt: 'x' })).rejects.toBeInstanceOf(LlmUnavailableError);
  });
});

describe('claudeApi', () => {
  it('builds base64 image blocks, joins text blocks, maps errors', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-'));
    const img = path.join(dir, 'p.webp');
    fs.writeFileSync(img, Buffer.from([9]));
    let params: any;
    const client = {
      messages: {
        create: async (p: any) => {
          params = p;
          return { content: [{ type: 'text', text: 'a' }, { type: 'tool_use' }, { type: 'text', text: 'b' }] };
        },
      },
    };
    const out = await createClaudeApi({ apiKey: 'k', model: 'mm', client }).complete({ prompt: 'q', imagePaths: [img] });
    expect(out).toBe('ab');
    expect(params.model).toBe('mm');
    expect(params.max_tokens).toBe(16000);
    expect(params.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: Buffer.from([9]).toString('base64') } },
      { type: 'text', text: 'q' },
    ]);
    const failing = (status: number) => ({
      messages: { create: async () => Promise.reject(Object.assign(new Error('e'), { status })) },
    });
    await expect(
      createClaudeApi({ apiKey: 'k', model: 'm', client: failing(401) }).complete({ prompt: 'x' }),
    ).rejects.toThrow('คีย์ Claude API ไม่ถูกต้อง');
    await expect(
      createClaudeApi({ apiKey: 'k', model: 'm', client: failing(429) }).complete({ prompt: 'x' }),
    ).rejects.toBeInstanceOf(LlmQuotaError);
  });
});

describe('paste', () => {
  it('throws PasteRequiredError carrying the prompt, returns pastedResponse when given', async () => {
    const c = createPaste();
    const err = await c.complete({ prompt: 'พรอมต์' }).catch((e) => e);
    expect(err).toBeInstanceOf(PasteRequiredError);
    expect(err.prompt).toBe('พรอมต์');
    expect(await c.complete({ prompt: 'x', pastedResponse: '{"a":1}' })).toBe('{"a":1}');
    await expect(c.complete({ prompt: 'x', imagePaths: ['/a.png'] })).rejects.toBeInstanceOf(LlmUnsupportedError);
  });
});

describe('createLlm', () => {
  const geminiOk = (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"g":1}' }] } }] }), {
      status: 200,
    })) as any;

  it("falls back to gemini on LlmQuotaError and sets lastUsed 'gemini'", async () => {
    const { impl } = fakeSpawn({ stdout: JSON.stringify({ is_error: true, result: 'usage limit reached' }), code: 1 });
    const llm = createLlm(
      SettingsSchema.parse({ llmFallback: 'gemini', geminiApiKey: 'G' }),
      { spawnImpl: impl, fetchImpl: geminiOk },
    );
    expect(llm.lastUsed).toBe('claude-cli');
    expect(await llm.complete({ prompt: 'x' })).toBe('{"g":1}');
    expect(llm.lastUsed).toBe('gemini');
  });

  it('keeps lastUsed as primary when primary succeeds', async () => {
    const { impl } = fakeSpawn({ stdout: ok('{"p":1}') });
    const llm = createLlm(SettingsSchema.parse({ llmFallback: 'gemini', geminiApiKey: 'G' }), {
      spawnImpl: impl,
      fetchImpl: geminiOk,
    });
    expect(await llm.complete({ prompt: 'x' })).toBe('{"p":1}');
    expect(llm.lastUsed).toBe('claude-cli');
  });

  it('does not fall back without a gemini key or when fallback is none', async () => {
    const quota = () =>
      fakeSpawn({ stdout: JSON.stringify({ is_error: true, result: 'rate limit' }), code: 1 }).impl;
    await expect(
      createLlm(SettingsSchema.parse({ llmFallback: 'gemini' }), { spawnImpl: quota() }).complete({ prompt: 'x' }),
    ).rejects.toBeInstanceOf(LlmQuotaError);
    await expect(
      createLlm(SettingsSchema.parse({ geminiApiKey: 'G' }), { spawnImpl: quota(), fetchImpl: geminiOk }).complete({
        prompt: 'x',
      }),
    ).rejects.toBeInstanceOf(LlmQuotaError);
  });

  it('does not fall back on PasteRequiredError', async () => {
    const llm = createLlm(
      SettingsSchema.parse({ llmProvider: 'paste', llmFallback: 'gemini', geminiApiKey: 'G' }),
      { fetchImpl: geminiOk },
    );
    await expect(llm.complete({ prompt: 'x' })).rejects.toBeInstanceOf(PasteRequiredError);
  });

  it('names clients and reports missing keys in Thai', () => {
    expect(createLlm(SettingsSchema.parse({ llmProvider: 'paste' })).name).toBe('paste');
    expect(createLlm(SettingsSchema.parse({ llmProvider: 'gemini', geminiApiKey: 'G' })).name).toBe('gemini');
    expect(
      createLlm(SettingsSchema.parse({ llmProvider: 'claude-api', claudeApiKey: 'C' }), {
        anthropicClient: { messages: { create: async () => ({ content: [] }) } },
      }).name,
    ).toBe('claude-api');
    expect(() => createLlm(SettingsSchema.parse({ llmProvider: 'claude-api' }))).toThrow(
      'ยังไม่ได้ใส่คีย์ Claude API ในหน้าตั้งค่า',
    );
    expect(() => createLlm(SettingsSchema.parse({ llmProvider: 'gemini' }))).toThrow(
      'ยังไม่ได้ใส่คีย์ Gemini ในหน้าตั้งค่า',
    );
  });
});

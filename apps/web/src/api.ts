import { useCallback, useState } from 'react';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The server wants the user to run the prompt in an LLM app and paste the answer back. */
export class PasteNeeded<T = unknown> extends Error {
  constructor(
    public prompt: string,
    public retry: (pastedResponse: string) => Promise<T>,
  ) {
    super('ต้องคัดลอกคำถามไปวางในแอป AI แล้วนำคำตอบมาวางกลับ');
    this.name = 'PasteNeeded';
  }
}

export type RequestBody = unknown | FormData;

async function send(method: string, path: string, body: RequestBody | undefined, extra?: Record<string, string>) {
  const init: RequestInit = { method };
  if (body instanceof FormData) {
    if (extra) for (const [k, v] of Object.entries(extra)) body.set(k, v);
    init.body = body;
  } else if (body !== undefined || extra) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify({ ...((body as object | undefined) ?? {}), ...extra });
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบว่าเปิดโปรแกรมอยู่');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  return { res, data };
}

/** JSON by default; FormData is passed through. 409 {kind:'paste'} -> PasteNeeded; other errors -> ApiError. */
export async function request<T>(method: string, path: string, body?: RequestBody, extra?: Record<string, string>): Promise<T> {
  const { res, data } = await send(method, path, body, extra);
  if (res.ok) return data as T;
  const d = (data ?? {}) as { kind?: string; prompt?: string; message?: string };
  if (res.status === 409 && d.kind === 'paste' && typeof d.prompt === 'string') {
    throw new PasteNeeded<T>(d.prompt, (pastedResponse) => request<T>(method, path, body, { ...extra, pastedResponse }));
  }
  throw new ApiError(res.status, d.message ?? `เกิดข้อผิดพลาด (${res.status})`);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: RequestBody) => request<T>('POST', path, body),
  put: <T>(path: string, body?: RequestBody) => request<T>('PUT', path, body),
};

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'เกิดข้อผิดพลาด');

/**
 * Wraps an LLM call: when the server asks for a paste, `pending` holds the prompt for <PastePrompt>;
 * `submit` retries with the pasted answer, `cancel` closes it.
 */
export function usePasteFlow<T>() {
  const [pending, setPending] = useState<PasteNeeded<T> | null>(null);

  const run = useCallback(async (call: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await call();
    } catch (e) {
      if (e instanceof PasteNeeded) {
        setPending(e as PasteNeeded<T>);
        return undefined;
      }
      throw e;
    }
  }, []);

  const submit = useCallback(
    async (text: string): Promise<T | undefined> => {
      if (!pending) return undefined;
      try {
        const result = await pending.retry(text);
        setPending(null);
        return result;
      } catch (e) {
        if (e instanceof PasteNeeded) {
          setPending(e as PasteNeeded<T>);
          return undefined;
        }
        throw e;
      }
    },
    [pending],
  );

  return { pending, run, submit, cancel: () => setPending(null) };
}

import type { ZodType } from 'zod';
import { extractJson } from './json';
import type { LlmClient, LlmRequest } from './types';

export class GenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GenerationError';
  }
}

const RETRY_HEADER = '\n\nข้อผิดพลาดจากรอบก่อน:\n';

/**
 * Calls the LLM, parses JSON and validates it with `schema`. On failure re-asks with the
 * original prompt plus the last attempt's issues. A pasted response is only used for the
 * first attempt and is never retried (a human cannot be re-asked automatically).
 */
export async function generateValidated<T>(
  llm: LlmClient,
  req: LlmRequest,
  schema: ZodType<T, any, any>,
  maxRetries = 2,
): Promise<T> {
  let issues: string[] = [];
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const first = attempt === 0;
    const { pastedResponse, ...rest } = req;
    const attemptReq: LlmRequest = {
      ...rest,
      prompt: first ? req.prompt : req.prompt + RETRY_HEADER + issues.join('\n'),
      ...(first && pastedResponse !== undefined ? { pastedResponse } : {}),
    };
    const text = await llm.complete(attemptReq);
    let json: unknown;
    try {
      json = extractJson(text);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      issues = [e.message];
      if (first && pastedResponse !== undefined) throw pastedError(issues);
      continue;
    }
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;
    issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    if (first && pastedResponse !== undefined) throw pastedError(issues);
  }
  throw new GenerationError('AI ตอบกลับไม่ตรงรูปแบบ ลองกดเขียนใหม่อีกครั้ง');
}

function pastedError(issues: string[]): GenerationError {
  return new GenerationError('คำตอบที่วางมาไม่ตรงรูปแบบ: ' + issues.slice(0, 3).join('; '));
}

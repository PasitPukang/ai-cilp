export type LlmRequest = { prompt: string; imagePaths?: string[]; pastedResponse?: string };

export interface LlmClient {
  name: string;
  complete(req: LlmRequest): Promise<string>;
}

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}

export class LlmQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmQuotaError';
  }
}

export class LlmUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnsupportedError';
  }
}

export class PasteRequiredError extends Error {
  constructor(public readonly prompt: string) {
    super('กรุณาคัดลอกพรอมต์ไปวางในแชต แล้ววางคำตอบ JSON กลับมา');
    this.name = 'PasteRequiredError';
  }
}

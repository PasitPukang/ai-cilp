import { LlmUnsupportedError, PasteRequiredError, type LlmClient } from './types';

export function createPaste(): LlmClient {
  return {
    name: 'paste',
    async complete(req) {
      if (req.imagePaths?.length) {
        throw new LlmUnsupportedError('โหมดคัดลอกวางยังใช้กับรูปภาพไม่ได้');
      }
      if (req.pastedResponse) return req.pastedResponse;
      throw new PasteRequiredError(req.prompt);
    },
  };
}

/** Upload validation failure; message is Thai and safe to show. The API layer maps it to 400. */
export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

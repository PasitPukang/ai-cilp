import type { FastifyRequest } from 'fastify';

export type UploadedFile = { filename: string; data: Buffer };

/** Reads every part of a multipart request: text fields as strings, files into memory. */
export async function readMultipart(
  req: FastifyRequest,
): Promise<{ fields: Record<string, string>; files: Record<string, UploadedFile> }> {
  if (!req.isMultipart()) throw new Error('ต้องส่งข้อมูลแบบ multipart/form-data');
  const fields: Record<string, string> = {};
  const files: Record<string, UploadedFile> = {};
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      files[part.fieldname] = { filename: part.filename, data: await part.toBuffer() };
    } else {
      fields[part.fieldname] = String(part.value);
    }
  }
  return { fields, files };
}

/** Absolute path of the bundled ffmpeg-static binary. */
export async function resolveFfmpegPath(): Promise<string> {
  const ffmpegPath = (await import('ffmpeg-static')).default as unknown as string | null;
  if (!ffmpegPath) throw new Error('ไม่พบ ffmpeg สำหรับรวมไฟล์วิดีโอ');
  return ffmpegPath;
}

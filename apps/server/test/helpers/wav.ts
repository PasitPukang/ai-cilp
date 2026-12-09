/** Build a 16-bit PCM mono WAV with an extra LIST chunk between `fmt ` and `data`. */
export function makeWav(samples: number[], sampleRate: number): Buffer {
  // 17-byte payload (odd) plus a pad byte, as the RIFF spec requires
  const listPayload = Buffer.from('INFOISFT\x05\x00\x00\x00test\x00', 'latin1');
  const listPad = Buffer.alloc(listPayload.length % 2);
  const dataSize = samples.length * 2;
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'latin1');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(1, 10); // mono
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * 2, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);
  const listHeader = Buffer.alloc(8);
  listHeader.write('LIST', 0, 'latin1');
  listHeader.writeUInt32LE(listPayload.length, 4);
  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'latin1');
  dataHeader.writeUInt32LE(dataSize, 4);
  const data = Buffer.alloc(dataSize);
  samples.forEach((s, i) => {
    const v = Math.max(-1, Math.min(1, s));
    data.writeInt16LE(Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), i * 2);
  });
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), fmt, listHeader, listPayload, listPad, dataHeader, data]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

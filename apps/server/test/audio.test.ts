import { describe, expect, it } from 'vitest';
import { parseWav } from '../src/audio/wav';
import { mouthEnvelope } from '../src/audio/mouth';
import { makeWav } from './helpers/wav';

function chunk(id: string, payload: Buffer): Buffer {
  const h = Buffer.alloc(8);
  h.write(id, 0, 'latin1');
  h.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([h, payload, pad]);
}

function fmtChunk(format: number, channels: number, rate: number, bits: number): Buffer {
  const p = Buffer.alloc(16);
  p.writeUInt16LE(format, 0);
  p.writeUInt16LE(channels, 2);
  p.writeUInt32LE(rate, 4);
  p.writeUInt32LE((rate * channels * bits) / 8, 8);
  p.writeUInt16LE((channels * bits) / 8, 12);
  p.writeUInt16LE(bits, 14);
  return chunk('fmt ', p);
}

function riff(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), ...chunks]);
  const h = Buffer.alloc(8);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body]);
}

describe('parseWav', () => {
  it('reads sampleRate 24000, 1 channel, duration 500ms (with LIST chunk)', () => {
    const wav = parseWav(makeWav(new Array(12000).fill(0.25), 24000));
    expect(wav.sampleRate).toBe(24000);
    expect(wav.channels).toBe(1);
    expect(wav.samples.length).toBe(12000);
    expect(wav.durationMs).toBe(500);
    expect(wav.samples[0]).toBeCloseTo(0.25, 3);
  });

  it('downmixes stereo to mono by averaging', () => {
    const d = Buffer.alloc(8);
    d.writeInt16LE(16384, 0); // L
    d.writeInt16LE(-16384, 2); // R
    d.writeInt16LE(16384, 4);
    d.writeInt16LE(16384, 6);
    const wav = parseWav(riff(fmtChunk(1, 2, 8000, 16), chunk('data', d)));
    expect(wav.channels).toBe(2);
    expect(wav.samples.length).toBe(2);
    expect(wav.samples[0]).toBeCloseTo(0, 5);
    expect(wav.samples[1]).toBeCloseTo(0.5, 3);
  });

  it('skips odd-sized chunks using pad byte', () => {
    const d = Buffer.alloc(4);
    d.writeInt16LE(8192, 0);
    d.writeInt16LE(8192, 2);
    const wav = parseWav(riff(chunk('odd ', Buffer.from([1, 2, 3])), fmtChunk(1, 1, 8000, 16), chunk('data', d)));
    expect(wav.samples.length).toBe(2);
    expect(wav.samples[0]).toBeCloseTo(0.25, 3);
  });

  it('rejects non-RIFF input', () => {
    expect(() => parseWav(Buffer.from('not a wav file at all, definitely'))).toThrow(/RIFF\/WAVE/);
  });

  it('rejects non-PCM input', () => {
    const wav = riff(fmtChunk(3, 1, 8000, 16), chunk('data', Buffer.alloc(4)));
    expect(() => parseWav(wav)).toThrow(/PCM/);
  });

  it('rejects non-16-bit input', () => {
    const wav = riff(fmtChunk(1, 1, 8000, 8), chunk('data', Buffer.alloc(4)));
    expect(() => parseWav(wav)).toThrow(/16-bit/);
  });
});

describe('mouthEnvelope', () => {
  it('of silence is all 0 with ceil(durationMs*30/1000) frames', () => {
    const wav = parseWav(makeWav(new Array(24000).fill(0), 24000));
    const env = mouthEnvelope(wav.samples, wav.sampleRate);
    expect(env.length).toBe(Math.ceil((wav.durationMs * 30) / 1000));
    expect(env.every((v) => v === 0)).toBe(true);
  });

  it('of 0.5s silence + 0.5s full sine: first 15 frames 0, last frames >= 4', () => {
    const rate = 24000;
    const s = new Array(rate).fill(0);
    for (let i = rate / 2; i < rate; i++) s[i] = Math.sin((2 * Math.PI * 220 * i) / rate);
    const wav = parseWav(makeWav(s, rate));
    const env = mouthEnvelope(wav.samples, wav.sampleRate);
    expect(env.length).toBe(30);
    expect(env.slice(0, 15)).toEqual(new Array(15).fill(0));
    expect(env.slice(15).every((v) => v >= 4)).toBe(true);
  });
});

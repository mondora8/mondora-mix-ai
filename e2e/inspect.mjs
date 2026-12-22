// Numeric checks on a rendered WAV: header, peak, clicks and silent gaps.
import { readFileSync } from 'node:fs';

export function readWav(path) {
  const b = readFileSync(path);
  const info = {
    riff: b.toString('ascii', 0, 4),
    wave: b.toString('ascii', 8, 12),
    riffSize: b.readUInt32LE(4),
    format: b.readUInt16LE(20),
    channels: b.readUInt16LE(22),
    sampleRate: b.readUInt32LE(24),
    bits: b.readUInt16LE(34),
    dataSize: b.readUInt32LE(40),
    fileSize: b.length,
  };
  const frames = info.dataSize / 4;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = b.readInt16LE(44 + i * 4) / 32768;
    right[i] = b.readInt16LE(46 + i * 4) / 32768;
  }
  return { info, left, right, duration: frames / info.sampleRate };
}

export const db = (v) => 20 * Math.log10(v + 1e-12);

export function stats(x, from, to) {
  let peak = 0;
  let sum = 0;
  let jump = 0;
  for (let i = Math.max(1, from); i < Math.min(x.length, to); i++) {
    peak = Math.max(peak, Math.abs(x[i]));
    sum += x[i] * x[i];
    // Second difference: a click is a discontinuity, which smooth audio lacks.
    jump = Math.max(jump, Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]) || 0);
  }
  return { peak, rms: Math.sqrt(sum / (to - from)), jump };
}

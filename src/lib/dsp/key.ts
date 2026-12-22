import type { KeyMode, MusicalKey } from '../types';
import { stft } from './fft';

const KEY_FRAME = 8192;
const KEY_HOP = 4096;
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export function camelotCode(tonic: number, mode: KeyMode): string {
  const major = mode === 'major' ? tonic : (tonic + 3) % 12;
  return `${((major * 7 + 7) % 12) + 1}${mode === 'major' ? 'B' : 'A'}`;
}

/**
 * One chroma vector per STFT frame. Only spectral peaks between 55 Hz and 2 kHz
 * are counted (weighted by magnitude squared). The window is longer than the
 * onset STFT's because semitones need ~3 Hz resolution in the bass.
 */
export function chromaFrames(signal: Float32Array, sampleRate: number): Float64Array[] {
  const frames: Float64Array[] = [];
  const binHz = sampleRate / KEY_FRAME;
  const lo = Math.ceil(55 / binHz);
  const hi = Math.floor(2000 / binHz);
  stft(signal, KEY_FRAME, KEY_HOP, (mags) => {
    const chroma = new Float64Array(12);
    for (let k = lo; k <= hi; k++) {
      const m = mags[k];
      if (m <= mags[k - 1] || m < mags[k + 1]) continue;
      const denom = mags[k - 1] - 2 * m + mags[k + 1];
      const shift = denom < 0 ? (0.5 * (mags[k - 1] - mags[k + 1])) / denom : 0;
      const midi = 69 + 12 * Math.log2(((k + shift) * binHz) / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += m * m;
    }
    frames.push(chroma);
  });
  return frames;
}

export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function detectKey(frames: Float64Array[]): MusicalKey {
  const total = new Array<number>(12).fill(0);
  for (const f of frames) for (let i = 0; i < 12; i++) total[i] += f[i];

  let best = { score: -2, tonic: 0, mode: 'major' as KeyMode };
  let second = -2;
  for (const [mode, profile] of [['major', MAJOR], ['minor', MINOR]] as const) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = profile.map((_, pc) => profile[(pc - tonic + 12) % 12]);
      const score = pearson(total, rotated);
      if (score > best.score) {
        second = best.score;
        best = { score, tonic, mode };
      } else if (score > second) second = score;
    }
  }
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const confidence = 0.7 * clamp((best.score - 0.4) / 0.5) + 0.3 * clamp((best.score - second) * 5);
  return {
    tonic: best.tonic,
    mode: best.mode,
    name: `${NAMES[best.tonic]} ${best.mode}`,
    camelot: camelotCode(best.tonic, best.mode),
    confidence,
  };
}

/** 64 time segments of L2-normalised chroma. */
export function fingerprint(frames: Float64Array[], segments = 64): number[] {
  const out = new Array<number>(segments * 12).fill(0);
  if (!frames.length) return out;
  for (let s = 0; s < segments; s++) {
    const a = Math.floor((s * frames.length) / segments);
    const b = Math.max(a + 1, Math.floor(((s + 1) * frames.length) / segments));
    const acc = new Array<number>(12).fill(0);
    for (let f = a; f < b && f < frames.length; f++) for (let i = 0; i < 12; i++) acc[i] += frames[f][i];
    const norm = Math.hypot(...acc) || 1;
    for (let i = 0; i < 12; i++) out[s * 12 + i] = acc[i] / norm;
  }
  return out;
}

export function areNearDuplicates(
  a: { durationSec: number; fingerprint: number[] },
  b: { durationSec: number; fingerprint: number[] },
): boolean {
  return Math.abs(a.durationSec - b.durationSec) <= 1 && pearson(a.fingerprint, b.fingerprint) > 0.95;
}

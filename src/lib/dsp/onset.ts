import { stft } from './fft';

export const FRAME_SIZE = 1024;
export const HOP = 512;
/**
 * Offset between an STFT frame's start and the moment a transient makes the
 * flux of that frame peak, in samples (calibrated with click trains).
 */
export const ONSET_LATENCY = 440;

export interface OnsetData {
  /** Detrended, half-wave rectified spectral flux. */
  envelope: Float32Array;
  /** Same, restricted to bins below ~150 Hz (kick/bass), used to find the downbeat. */
  lowEnvelope: Float32Array;
  framesPerSecond: number;
}

function detrend(flux: Float32Array, window: number): Float32Array {
  const n = flux.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + flux[i];
  const out = new Float32Array(n);
  const half = Math.floor(window / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    out[i] = Math.max(0, flux[i] - (prefix[b] - prefix[a]) / (b - a));
  }
  return out;
}

export function onsetEnvelope(signal: Float32Array, sampleRate: number): OnsetData {
  const fps = sampleRate / HOP;
  const frames = signal.length < FRAME_SIZE ? 0 : 1 + Math.floor((signal.length - FRAME_SIZE) / HOP);
  const flux = new Float32Array(frames);
  const low = new Float32Array(frames);
  const lowBins = Math.ceil((150 * FRAME_SIZE) / sampleRate);
  const prev = new Float64Array(FRAME_SIZE / 2 + 1);
  stft(signal, FRAME_SIZE, HOP, (mags, f) => {
    let all = 0;
    let bass = 0;
    for (let k = 0; k < mags.length; k++) {
      const d = mags[k] - prev[k];
      if (d > 0) {
        all += d;
        if (k <= lowBins) bass += d;
      }
      prev[k] = mags[k];
    }
    // The first frame has no predecessor.
    flux[f] = f === 0 ? 0 : all;
    low[f] = f === 0 ? 0 : bass;
  });
  const window = Math.round(fps);
  return { envelope: detrend(flux, window), lowEnvelope: detrend(low, window), framesPerSecond: fps };
}

/** Adaptive-threshold peak picking: local maxima above local mean + delta. */
export function pickPeaks(envelope: Float32Array, framesPerSecond: number): number[] {
  const half = Math.round(framesPerSecond / 2);
  let mean = 0;
  for (const v of envelope) mean += v;
  mean /= envelope.length || 1;
  const delta = mean * 0.8;
  const peaks: number[] = [];
  for (let i = 1; i < envelope.length - 1; i++) {
    const v = envelope[i];
    if (v <= envelope[i - 1] || v < envelope[i + 1]) continue;
    const a = Math.max(0, i - half);
    const b = Math.min(envelope.length, i + half);
    let local = 0;
    for (let j = a; j < b; j++) local += envelope[j];
    if (v > local / (b - a) + delta) peaks.push(i);
  }
  return peaks;
}

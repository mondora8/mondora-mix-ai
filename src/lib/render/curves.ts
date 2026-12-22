/** Equal-power fade curves: in = sin(t·π/2), out = cos(t·π/2) for t in 0..1. */
export function equalPowerCurve(direction: 'in' | 'out', points = 512): Float32Array {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    curve[i] = direction === 'in' ? Math.sin((t * Math.PI) / 2) : Math.cos((t * Math.PI) / 2);
  }
  // cos(π/2) is 6e-17 in floating point; make the silent end exact.
  curve[direction === 'in' ? 0 : points - 1] = 0;
  return curve;
}

export const CEILING = Math.pow(10, -1 / 20);
const KNEE = 0.7;
/** The shaper accepts input up to ±SHAPER_RANGE (it is pre-scaled by 1/SHAPER_RANGE). */
export const SHAPER_RANGE = 2;

export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const span = CEILING - KNEE;
  return Math.sign(x) * (KNEE + span * Math.tanh((a - KNEE) / span));
}

export function softClipCurve(points = 8193): Float32Array {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) curve[i] = softClip(((i / (points - 1)) * 2 - 1) * SHAPER_RANGE);
  return curve;
}

/** Peak including inter-sample peaks, estimated with 4× cubic interpolation. */
export function truePeak(channel: Float32Array): number {
  let peak = 0;
  const n = channel.length;
  for (let i = 0; i < n; i++) {
    const p1 = channel[i];
    const a = Math.abs(p1);
    if (a > peak) peak = a;
    if (a < peak * 0.6 || i < 1 || i > n - 3) continue;
    const p0 = channel[i - 1];
    const p2 = channel[i + 1];
    const p3 = channel[i + 2];
    for (let t = 0.25; t < 1; t += 0.25) {
      const v =
        0.5 *
        (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  return peak;
}

export const TARGET_RMS = Math.pow(10, -14 / 20);
const MAX_GAIN = Math.pow(10, 18 / 20);

/** Gain that brings the material to -14 dBFS RMS (boost limited to +18 dB). */
export function normalizationGain(channels: Float32Array[]): number {
  let sum = 0;
  let count = 0;
  for (const c of channels) {
    for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
    count += c.length;
  }
  const rms = count ? Math.sqrt(sum / count) : 0;
  return rms > 1e-5 ? Math.min(MAX_GAIN, TARGET_RMS / rms) : 1;
}

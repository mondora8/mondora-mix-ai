export const MIN_BPM = 70;
export const MAX_BPM = 180;
export const FALLBACK_BPM = 120;
export const CONFIDENCE_THRESHOLD = 0.25;

export interface TempoResult {
  bpm: number;
  /** Beat period in envelope frames. */
  periodFrames: number;
  /** Position of the first beat in envelope frames, within [0, period). */
  offsetFrames: number;
  confidence: number;
  estimated: boolean;
}

function smooth(x: Float32Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = 0.25 * (x[i - 1] ?? 0) + 0.5 * x[i] + 0.25 * (x[i + 1] ?? 0);
  return out;
}

function sample(x: Float32Array, pos: number): number {
  const i = Math.floor(pos);
  if (i < 0 || i >= x.length - 1) return 0;
  return x[i] + (x[i + 1] - x[i]) * (pos - i);
}

/** Cross-correlates a unit pulse train of `period` with the envelope. */
export function bestPhase(env: Float32Array, period: number, step = 0.25): { offset: number; score: number } {
  let offset = 0;
  let score = -1;
  for (let o = 0; o < period; o += step) {
    let sum = 0;
    let count = 0;
    for (let t = o; t < env.length - 1; t += period) {
      sum += sample(env, t);
      count++;
    }
    const s = count ? sum / count : 0;
    if (s > score) {
      score = s;
      offset = o;
    }
  }
  return { offset, score };
}

/** Finds the period in [centre - span, centre + span] whose pulse train fits best. */
function refine(env: Float32Array, centre: number, span: number, step: number, phaseStep: number): number {
  let best = centre;
  let bestScore = -1;
  for (let p = centre - span; p <= centre + span; p += step) {
    const { score } = bestPhase(env, p, phaseStep);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

export function estimateTempo(envelope: Float32Array, framesPerSecond: number): TempoResult {
  const env = smooth(envelope);
  const n = env.length;
  const minLag = Math.floor((60 * framesPerSecond) / MAX_BPM);
  const maxLag = Math.ceil((60 * framesPerSecond) / MIN_BPM);

  let mean = 0;
  for (const v of env) mean += v;
  mean /= n || 1;

  const acf = new Float64Array(maxLag * 2 + 2);
  for (let lag = 0; lag < acf.length && lag < n; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += (env[i] - mean) * (env[i - lag] - mean);
    acf[lag] = s / (n - lag);
  }

  let bestLag = 0;
  let bestValue = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * framesPerSecond) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / FALLBACK_BPM) / 0.9) ** 2);
    const harmonic = Math.max(acf[2 * lag - 1], acf[2 * lag], acf[2 * lag + 1]);
    const value = (acf[lag] + 0.5 * harmonic) * prior;
    if (value > bestValue) {
      bestValue = value;
      bestLag = lag;
    }
  }

  const fallback = (confidence: number): TempoResult => {
    const periodFrames = (60 * framesPerSecond) / FALLBACK_BPM;
    return {
      bpm: FALLBACK_BPM,
      periodFrames,
      offsetFrames: n ? bestPhase(env, periodFrames).offset : 0,
      confidence,
      estimated: true,
    };
  };
  if (!bestLag || acf[0] <= 0) return fallback(0);

  const l = acf[bestLag - 1];
  const c = acf[bestLag];
  const r = acf[bestLag + 1];
  const denom = l - 2 * c + r;
  const shift = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denom)) : 0;

  // The ACF lag is only accurate to a fraction of a frame; over a whole track
  // that drifts audibly, so sharpen it with the pulse train itself.
  const coarseStep = Math.max(0.002, Math.min(0.05, ((bestLag + shift) / Math.max(n, 1)) * 2));
  let period = refine(env, bestLag + shift, bestLag * 0.025, coarseStep, 1);
  period = refine(env, period, coarseStep, coarseStep / 8, 0.25);

  let bpm = (60 * framesPerSecond) / period;
  if (Math.abs(bpm - Math.round(bpm)) < 0.06) {
    bpm = Math.round(bpm);
    period = (60 * framesPerSecond) / bpm;
  }
  if (bpm < MIN_BPM - 1 || bpm > MAX_BPM + 1) return fallback(0);

  const phase = bestPhase(env, period, 0.125);
  const contrast = mean > 0 ? phase.score / mean : 0;
  const periodicity = Math.max(0, acf[bestLag] / acf[0]);
  const confidence =
    0.6 * Math.max(0, Math.min(1, (contrast - 1.4) / 2.5)) + 0.4 * Math.max(0, Math.min(1, periodicity * 2.5));

  if (confidence < CONFIDENCE_THRESHOLD) return fallback(confidence);
  return { bpm, periodFrames: period, offsetFrames: phase.offset, confidence, estimated: false };
}

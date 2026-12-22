import type { TrackAnalysis } from '../types';
import { chromaFrames, detectKey, fingerprint } from './key';
import { HOP, ONSET_LATENCY, onsetEnvelope, pickPeaks } from './onset';
import { estimateTempo } from './tempo';

export type AnalysisStage = 'onsets' | 'tempo' | 'key' | 'energy';

export function rmsOf(x: Float32Array, from = 0, to = x.length): number {
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(x.length, Math.ceil(to));
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return b > a ? Math.sqrt(s / (b - a)) : 0;
}

/** First and last moment the signal rises above -54 dBFS. */
export function soundBounds(x: Float32Array, sampleRate: number): { start: number; end: number } {
  const block = Math.max(1, Math.round(sampleRate * 0.01));
  const loud = (i: number) => rmsOf(x, i * block, (i + 1) * block) > 0.002;
  const blocks = Math.ceil(x.length / block);
  let a = 0;
  while (a < blocks && !loud(a)) a++;
  let b = blocks - 1;
  while (b > a && !loud(b)) b--;
  if (a >= blocks) return { start: 0, end: x.length / sampleRate };
  return { start: (a * block) / sampleRate, end: Math.min(x.length, (b + 1) * block) / sampleRate };
}

/** Picks which of the four beat positions is the "one" from bass hits and chord changes. */
function downbeatPhase(beatFrames: number[], low: Float32Array, chroma: Float64Array[], hopRatio: number): number {
  const scores = [0, 0, 0, 0];
  let lowTotal = 0;
  let changeTotal = 0;
  const change = [0, 0, 0, 0];
  const bass = [0, 0, 0, 0];
  for (let i = 0; i < beatFrames.length; i++) {
    const f = Math.round(beatFrames[i]);
    const b = Math.max(low[f - 1] ?? 0, low[f] ?? 0, low[f + 1] ?? 0);
    bass[i % 4] += b;
    lowTotal += b;
    const c = Math.round(beatFrames[i] / hopRatio);
    const before = chroma[c - 2];
    const after = chroma[c + 1];
    if (!before || !after) continue;
    const nb = Math.hypot(...before) || 1;
    const na = Math.hypot(...after) || 1;
    let d = 0;
    for (let k = 0; k < 12; k++) d += Math.abs(after[k] / na - before[k] / nb);
    change[i % 4] += d;
    changeTotal += d;
  }
  for (let k = 0; k < 4; k++) scores[k] = bass[k] / (lowTotal || 1) + change[k] / (changeTotal || 1);
  let best = 0;
  // Require a clear margin before moving the downbeat off the first beat.
  for (let k = 1; k < 4; k++) if (scores[k] > scores[best] * 1.02) best = k;
  return best;
}

export function analyzeSignal(
  signal: Float32Array,
  sampleRate: number,
  onStage: (stage: AnalysisStage) => void = () => {},
): TrackAnalysis {
  const durationSec = signal.length / sampleRate;

  onStage('onsets');
  const onsets = onsetEnvelope(signal, sampleRate);

  onStage('tempo');
  const tempo = estimateTempo(onsets.envelope, onsets.framesPerSecond);
  const period = (tempo.periodFrames * HOP) / sampleRate;
  let first = (tempo.offsetFrames * HOP + ONSET_LATENCY) / sampleRate;
  while (first - period >= -0.015) first -= period;
  while (first < -0.015) first += period;
  first = Math.max(0, first);
  const beats: number[] = [];
  for (let i = 0; first + i * period < durationSec; i++) beats.push(first + i * period);

  // Confidence also reflects how many real onsets land on the grid.
  const peaks = pickPeaks(onsets.envelope, onsets.framesPerSecond);
  const onGrid = peaks.filter((p) => {
    const t = (p * HOP + ONSET_LATENCY) / sampleRate;
    const phase = (((t - first) / period) % 1 + 1) % 1;
    return Math.min(phase, 1 - phase) < 0.12;
  }).length;
  const confidence = tempo.estimated
    ? tempo.confidence
    : Math.min(1, 0.8 * tempo.confidence + 0.2 * Math.min(1, onGrid / Math.max(1, peaks.length) / 0.5));

  onStage('key');
  const chroma = chromaFrames(signal, sampleRate);
  const key = detectKey(chroma);

  onStage('energy');
  const beatFrames = beats.map((t) => (t * sampleRate - ONSET_LATENCY) / HOP);
  const downbeat = tempo.estimated ? 0 : downbeatPhase(beatFrames, onsets.lowEnvelope, chroma, 4096 / HOP);
  const firstBarSec = first + downbeat * period;
  const bar = period * 4;
  const barRms: number[] = [];
  const hits: number[] = [];
  for (let k = 0; firstBarSec + (k + 1) * bar <= durationSec + 0.05; k++) {
    const from = firstBarSec + k * bar;
    barRms.push(rmsOf(signal, from * sampleRate, (from + bar) * sampleRate));
    let on = 0;
    let all = 0;
    const a = Math.round((from * sampleRate - ONSET_LATENCY) / HOP);
    const b = Math.round(((from + bar) * sampleRate - ONSET_LATENCY) / HOP);
    for (let f = Math.max(0, a); f < Math.min(b, onsets.envelope.length); f++) all += onsets.envelope[f];
    for (let j = 0; j < 4; j++) {
      const f = Math.round(beatFrames[downbeat + k * 4 + j] ?? -10);
      on = on + Math.max(onsets.envelope[f - 1] ?? 0, onsets.envelope[f] ?? 0, onsets.envelope[f + 1] ?? 0);
    }
    hits.push(all > 0 ? on / all : 0);
  }
  const maxHit = Math.max(1e-9, ...hits);
  const bounds = soundBounds(signal, sampleRate);

  return {
    durationSec,
    bpm: tempo.bpm,
    bpmConfidence: confidence,
    bpmEstimated: tempo.estimated,
    beats,
    beatPeriodSec: period,
    firstBarSec,
    key,
    barRms,
    barStability: hits.map((h) => h / maxHit),
    rms: rmsOf(signal),
    soundStartSec: bounds.start,
    soundEndSec: bounds.end,
    fingerprint: fingerprint(chroma),
  };
}

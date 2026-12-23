import { rmsOf, soundBounds } from '../dsp/analyze';
import { stft } from '../dsp/fft';
import { chromaFrames, detectKey } from '../dsp/key';
import { onsetEnvelope, pickPeaks } from '../dsp/onset';
import { estimateTempo } from '../dsp/tempo';
import type { SoundAnalysis, SoundType } from '../types';

const KEYWORDS: [SoundType, RegExp][] = [
  ['intro', /intro/],
  ['scratch', /scratch/],
  ['siren', /siren/],
  ['horn', /horn/],
  ['riser', /riser|uplift|build.?up|buildup/],
  ['impact', /impact|boom|crash|slam|\bhit\b/],
  ['sweep', /sweep|down.?lift|downer|whoosh|transition/],
  ['loop', /loop|drum|perc|groove|beat|top/],
  ['pad', /pad|atmos|ambien|drone|texture/],
  ['shot', /vox|vocal|voice|shout|chant|shot|stab/],
];

export function typeFromName(name: string): SoundType | null {
  const words = name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[_\-.\d]+/g, ' ');
  return KEYWORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

/** Geometric over arithmetic mean of the power spectrum: ~0 for tones, high for noise. */
function flatness(signal: Float32Array): number {
  let total = 0;
  let weight = 0;
  stft(signal, 1024, 512, (mags) => {
    let logs = 0;
    let sum = 0;
    for (let k = 1; k < mags.length; k++) {
      const p = mags[k] * mags[k] + 1e-12;
      logs += Math.log(p);
      sum += p;
    }
    const n = mags.length - 1;
    total += (Math.exp(logs / n) / (sum / n)) * sum;
    weight += sum;
  });
  return weight ? total / weight : 0;
}

/** Loops are normally cut to whole bars, which pins the tempo far better than detection can. */
export function loopTempo(durationSec: number, hint: number | null): { bpm: number; beats: number } | null {
  const candidates = [4, 8, 16, 32, 64]
    .map((beats) => ({ beats, bpm: (beats * 60) / durationSec }))
    .filter((c) => c.bpm >= 70 && c.bpm <= 180);
  if (!candidates.length) return null;
  const target = hint ?? 124;
  const distance = (bpm: number) => Math.abs(Math.log(bpm / target));
  return candidates.reduce((a, b) => (distance(b.bpm) < distance(a.bpm) ? b : a));
}

export function analyzeSound(signal: Float32Array, sampleRate: number, name: string): SoundAnalysis {
  const durationSec = signal.length / sampleRate;
  const bounds = soundBounds(signal, sampleRate);
  const audible = signal.subarray(Math.floor(bounds.start * sampleRate), Math.ceil(bounds.end * sampleRate));
  const length = audible.length / sampleRate;

  const block = Math.max(1, Math.round(sampleRate * 0.05));
  let peakBlock = 0;
  let loudest = 0;
  const levels: number[] = [];
  for (let i = 0; i * block < audible.length; i++) {
    const v = rmsOf(audible, i * block, (i + 1) * block);
    levels.push(v);
    if (v > loudest) {
      loudest = v;
      peakBlock = i;
    }
  }
  const peakOffset = (peakBlock * block) / sampleRate;
  const third = audible.length / 3;
  const rise = rmsOf(audible, 2 * third) / (rmsOf(audible, 0, third) + 1e-9);
  let peak = 0;
  for (const v of audible) peak = Math.max(peak, Math.abs(v));

  const flat = flatness(audible);
  // Rhythmic material pulses in level; a sustained pad hardly moves.
  const mean = levels.reduce((a, b) => a + b, 0) / (levels.length || 1);
  const pulse = Math.sqrt(levels.reduce((a, b) => a + (b - mean) ** 2, 0) / (levels.length || 1)) / (mean || 1);
  const onsets = onsetEnvelope(audible, sampleRate);
  const onsetsPerSec = pickPeaks(onsets.envelope, onsets.framesPerSecond).length / Math.max(0.1, length);
  const steady = rise > 0.6 && rise < 1.6;

  let type = typeFromName(name);
  if (!type) {
    const peakAt = peakOffset / Math.max(0.05, length);
    if (length >= 1 && rise > 2 && peakAt > 0.6) type = 'riser';
    else if (length >= 2 && flat > 0.2 && rise < 0.6) type = 'sweep';
    else if (length < 4 && peakAt < 0.2 && rise < 0.6) type = 'impact';
    else if (length >= 1.5 && steady && pulse > 0.4 && onsetsPerSec >= 1) type = 'loop';
    else if (length >= 5 && steady) type = 'pad';
    else type = 'shot';
  }

  const stated = /(\d{2,3})\s*bpm/i.exec(name);
  let loop: SoundAnalysis['loop'] = null;
  if (type === 'loop') {
    const detected = !stated && durationSec >= 6 ? estimateTempo(onsets.envelope, onsets.framesPerSecond) : null;
    const hint = stated ? Number(stated[1]) : detected && !detected.estimated ? detected.bpm : null;
    // The whole file is the loop: trimming silence would break the bar length.
    loop = loopTempo(durationSec, hint);
  }

  let camelot: string | null = null;
  if (!/drum|perc|kick|hat|snare|clap/i.test(name) && type !== 'sweep' && type !== 'impact' && flat < 0.1) {
    const chroma = chromaFrames(audible, sampleRate);
    const total = new Array<number>(12).fill(0);
    for (const frame of chroma) for (let i = 0; i < 12; i++) total[i] += frame[i];
    const sum = total.reduce((a, b) => a + b, 0);
    const top = [...total].sort((a, b) => b - a).slice(0, 4);
    if (sum > 0 && top.reduce((a, b) => a + b, 0) / sum > 0.6) camelot = detectKey(chroma).camelot;
  }

  return {
    durationSec,
    startSec: bounds.start,
    endSec: bounds.end,
    peakSec: bounds.start + peakOffset,
    rms: rmsOf(audible),
    peak,
    type,
    camelot,
    loop,
  };
}

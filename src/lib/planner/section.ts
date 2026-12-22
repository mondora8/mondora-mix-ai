import type { SectionBars, TrackAnalysis } from '../types';

export interface Section {
  startBar: number;
  bars: number;
  startSec: number;
  rms: number;
}

const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
const power = (x: number[]) => Math.sqrt(mean(x.map((v) => v * v)));

/** Strongest, most tempo-stable run of `length` bars, avoiding the intro. */
export function selectSection(a: TrackAnalysis, length: SectionBars): Section {
  const n = a.barRms.length;
  const bar = a.beatPeriodSec * 4;
  const make = (startBar: number, bars: number): Section => ({
    startBar,
    bars,
    startSec: a.firstBarSec + startBar * bar,
    rms: power(a.barRms.slice(startBar, startBar + bars)) || a.rms,
  });
  if (n <= length) return make(0, n);

  const last = n - length;
  // Skip the first 8 bars unless the track is short; if that leaves no room, start as late as possible.
  const first = Math.min(a.durationSec < 60 ? 0 : 8, last);
  let best = first;
  let bestScore = -1;
  for (let s = first; s <= last; s++) {
    const energy = power(a.barRms.slice(s, s + length));
    const stability = mean(a.barStability.slice(s, s + length));
    const phrase = s % 8 === 0 ? 1.03 : 1;
    const score = energy * (0.7 + 0.3 * stability) * phrase;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return make(best, length);
}

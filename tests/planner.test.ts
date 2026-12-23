import { describe, expect, it } from 'vitest';
import { analyzeSignal } from '@/lib/dsp/analyze';
import { areNearDuplicates } from '@/lib/dsp/key';
import { encodeMp3FromWav } from '@/lib/export/mp3';
import { encodeWav } from '@/lib/export/wav';
import { isCompatible } from '@/lib/planner/camelot';
import { buildPlan } from '@/lib/planner/plan';
import { selectSection } from '@/lib/planner/section';
import { CEILING, equalPowerCurve, softClip } from '@/lib/render/curves';
import { wsola } from '@/lib/render/wsola';
import type { MixSettings, PlannerTrack, TrackAnalysis } from '@/lib/types';
import { synth } from './synth';

const settings: MixSettings = { masterBpm: null, crossfadeBeats: 8, sectionBars: 32, format: 'wav', maxMinutes: null, soundAmount: 'medium' };

function track(id: string, bpm: number, camelot = '8A', seconds = 300): PlannerTrack {
  const period = 60 / bpm;
  const bars = Math.floor(seconds / (period * 4));
  const analysis: TrackAnalysis = {
    durationSec: seconds,
    bpm,
    bpmConfidence: 1,
    bpmEstimated: false,
    beats: [],
    beatPeriodSec: period,
    firstBarSec: 0,
    key: { tonic: 0, mode: 'minor', name: 'x', camelot, confidence: 1 },
    barRms: Array.from({ length: bars }, (_, i) => (i >= 40 && i < 72 ? 0.3 : 0.1)),
    barStability: new Array<number>(bars).fill(1),
    rms: 0.15,
    soundStartSec: 1,
    soundEndSec: seconds - 2,
    fingerprint: [],
  };
  return { id, name: id, analysis };
}

const plan = (tracks: PlannerTrack[], patch: Partial<MixSettings> = {}) =>
  buildPlan({ tracks, settings: { ...settings, ...patch }, manualOrder: null, overrides: {} })!;

describe('section selection', () => {
  it('takes the loudest window', () => expect(selectSection(track('a', 120).analysis, 32).startBar).toBe(40));
  it('uses the whole of a short track', () => {
    const s = selectSection(track('a', 120, '8A', 40).analysis, 32);
    expect([s.startBar, s.bars]).toEqual([0, 20]);
  });
  it('skips the first 8 bars', () => {
    const t = track('a', 120).analysis;
    t.barRms = t.barRms.map((_, i) => (i < 8 ? 1 : 0.1));
    expect(selectSection(t, 16).startBar).toBeGreaterThanOrEqual(8);
  });
});

describe('planner', () => {
  it('is empty for no tracks and trims a single one', () => {
    expect(buildPlan({ tracks: [], settings, manualOrder: null, overrides: {} })).toBeNull();
    const p = plan([track('a', 120)], { masterBpm: 140 });
    expect([p.mode, p.totalDurationSec, p.tracks[0].tempoRatio]).toEqual(['single', 297, 1]);
  });

  it('keeps every section and crossfade on the master grid', () => {
    const p = plan([track('a', 122), track('b', 126, '9A'), track('c', 131, '3B')]);
    expect(p.masterBpm).toBe(126);
    const beat = 60 / p.masterBpm;
    p.transitions.forEach((t, i) => {
      expect(t.startSec / beat).toBeCloseTo(Math.round(t.startSec / beat), 6);
      expect(t.startSec).toBeCloseTo(p.tracks[i + 1].startSec, 9);
      expect(t.startSec + t.durationSec).toBeCloseTo(p.tracks[i].startSec + p.tracks[i].durationSec, 9);
    });
    for (const t of p.tracks) expect((t.sourceEndSec - t.sourceStartSec) / t.tempoRatio).toBeCloseTo(t.durationSec, 9);
  });

  it('shortens harmonic blends and bass-swaps clashes', () => {
    expect(isCompatible('12A', '1A')).toBe(true);
    expect(isCompatible('8A', '8B')).toBe(true);
    expect(isCompatible('8A', '9B')).toBe(false);
    const good = plan([track('a', 120, '8A'), track('b', 120, '9A')]).transitions[0];
    const bad = plan([track('a', 120, '8A'), track('b', 120, '2B')]).transitions[0];
    expect([good.beats, good.bassSwap]).toEqual([4, false]);
    expect([bad.beats, bad.bassSwap]).toEqual([16, true]);
  });

  it('warns and lengthens the fade when tempi are far apart', () => {
    const p = plan([track('a', 100), track('b', 142)]);
    expect(p.transitions[0].beats).toBeGreaterThanOrEqual(16);
    expect(p.warnings.join()).toMatch(/40 %/);
  });

  it('treats half-time as a match', () => {
    const p = plan([track('a', 87), track('b', 174), track('c', 174)]);
    expect(p.tracks.find((t) => t.trackId === 'a')!.tempoRatio).toBeCloseTo(1, 6);
    expect(p.warnings).toEqual([]);
  });

  it('respects the duration cap', () => {
    const p = plan([track('a', 120), track('b', 120), track('c', 120)], { maxMinutes: 2 });
    expect(p.totalDurationSec).toBeLessThanOrEqual(120);
    expect(p.excluded.length).toBeGreaterThan(0);
  });

  it('keeps a manual order', () => {
    const tracks = [track('a', 120), track('b', 121), track('c', 122)];
    const p = buildPlan({ tracks, settings, manualOrder: ['c', 'a'], overrides: {} })!;
    expect(p.tracks.map((t) => t.trackId)).toEqual(['c', 'a', 'b']);
  });
});

describe('audio helpers', () => {
  it('has equal-power curves', () => {
    const up = equalPowerCurve('in');
    const down = equalPowerCurve('out');
    up.forEach((v, i) => expect(v * v + down[i] * down[i]).toBeCloseTo(1, 5));
  });

  it('never clips above -1 dBFS', () => {
    for (let x = -3; x <= 3; x += 0.01) expect(Math.abs(softClip(x))).toBeLessThanOrEqual(CEILING);
    expect(softClip(0.5)).toBe(0.5);
  });

  it('writes a valid WAV and MP3', () => {
    const tone = Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i / 16));
    const wav = encodeWav([tone, tone], 44100);
    const v = new DataView(wav);
    expect(wav.byteLength).toBe(44 + 44100 * 4);
    expect([v.getUint32(4, true), v.getUint32(24, true), v.getUint32(40, true)]).toEqual([wav.byteLength - 8, 44100, 176400]);
    const mp3 = encodeMp3FromWav(wav, 44100);
    expect(mp3.reduce((n, c) => n + c.length, 0)).toBeGreaterThan(30000);
  });

  for (const ratio of [0.82, 1.16, 1.4]) {
    it(`time-stretches by ${ratio} keeping pitch and beat positions`, () => {
      const sr = 44100;
      const source = synth({ bpm: 120, seconds: 40, sampleRate: sr });
      const [out] = wsola([source], ratio, sr);
      expect(out.length).toBe(Math.round(source.length / ratio));
      const down = Float32Array.from({ length: out.length >> 1 }, (_, i) => (out[2 * i] + out[2 * i + 1]) / 2);
      const a = analyzeSignal(down, sr / 2);
      // the detector may report half time for fast material
      expect(Math.min(...[1, 2].map((m) => Math.abs(a.bpm * m - 120 * ratio)))).toBeLessThan(0.3);
      expect(a.key.camelot).toBe('8A');
    });
  }

  it('flags duplicates but not different songs', () => {
    const a = analyzeSignal(synth({ bpm: 120, seconds: 40, seed: 1 }), 22050);
    const b = analyzeSignal(synth({ bpm: 120, seconds: 40, seed: 9, gain: 0.4 }), 22050);
    const c = analyzeSignal(synth({ bpm: 120, seconds: 40, root: 61 }), 22050);
    expect(areNearDuplicates(a, b)).toBe(true);
    expect(areNearDuplicates(a, c)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { analyzeSound, loopTempo, typeFromName } from '@/lib/sounds/analyze';
import { dropPoint, placeSounds } from '@/lib/sounds/place';
import type { MixPlan, PlanTrack, PlannerSound, SoundAmount } from '@/lib/types';
import { fx } from './soundfx';

const SR = 22050;
const KINDS = ['riser', 'impact', 'sweep', 'loop', 'pad'] as const;

const sound = (kind: (typeof KINDS)[number], id: string = kind): PlannerSound => {
  const analysis = analyzeSound(fx(kind), SR, `x${KINDS.indexOf(kind)}.wav`);
  return { id, name: `${id}.wav`, type: analysis.type, volumeDb: 0, analysis };
};

/** Three 32-bar songs at 120 BPM: one harmonic transition, then a key clash. */
function plan(): MixPlan {
  const track = (i: number, camelot: string): PlanTrack => ({
    trackId: `t${i}`, name: `t${i}`, bpm: 120, camelot, energy: 0.7, sourceStartSec: 0, sourceEndSec: 64,
    tempoRatio: 1, beatMultiplier: 1, stretch: 'none', beats: 128, startSec: [0, 60, 116][i], durationSec: 64,
  });
  const t = (from: number, startSec: number, beats: number, compatible: boolean) => ({
    fromId: `t${from}`, toId: `t${from + 1}`, startSec, durationSec: beats / 2, beats, compatible,
    bassSwap: !compatible, tempoGap: 0, overridden: false,
  });
  return {
    version: 1, mode: 'mix', masterBpm: 120, totalDurationSec: 180, fadeOutSec: 4, sounds: [], excluded: [], warnings: [],
    tracks: [track(0, '8A'), track(1, '9A'), track(2, '3B')],
    transitions: [t(0, 60, 8, true), t(1, 116, 16, false)],
  };
}

describe('sound analysis', () => {
  it.each(KINDS)('recognises a %s by ear', (kind) => {
    expect(analyzeSound(fx(kind), SR, 'untitled.wav').type).toBe(kind);
  });
  it('trusts a descriptive file name', () => {
    expect(typeFromName('Big_Riser_03.wav')).toBe('riser');
    expect(typeFromName('crowd-shout.mp3')).toBe('shot');
    expect(typeFromName('untitled.wav')).toBeNull();
  });
  it('derives loop tempo from its length and hears the key of a pad', () => {
    expect(loopTempo(2, null)).toEqual({ beats: 4, bpm: 120 });
    expect(analyzeSound(fx('loop', SR, 128), SR, 'a.wav').loop?.bpm).toBeCloseTo(128, 1);
    expect(analyzeSound(fx('pad'), SR, 'a.wav').camelot).toBe('8A');
  });
});

describe('DJ sounds', () => {
  const dj = (type: PlannerSound['type'], id: string): PlannerSound => ({ ...sound('impact', id), type });
  const set = [dj('intro', 'i'), dj('siren', 's1'), dj('siren', 's2'), dj('horn', 'h'), dj('scratch', 'sc')];

  it('opens with the intro, rotates sirens and hits horns on the drop', () => {
    const p = plan();
    const events = placeSounds(p, set, 'medium');
    expect(events.find((e) => e.type === 'intro')!.startSec).toBe(0);
    expect(new Set(events.filter((e) => e.type === 'siren').map((e) => e.soundId)).size).toBe(2);
    for (const e of events.filter((x) => x.type === 'horn')) {
      expect(p.transitions.some((t) => Math.abs(dropPoint(t) - e.startSec) < 0.11)).toBe(true);
    }
    expect(events.some((e) => e.type === 'scratch')).toBe(true);
  });
});

describe('sound placement', () => {
  const all = KINDS.map((k) => sound(k));
  const run = (amount: SoundAmount, sounds = all) => placeSounds(plan(), sounds, amount);

  it('adds nothing when off, and more as the amount rises', () => {
    expect(run('off')).toEqual([]);
    expect(run('subtle').length).toBe(2);
    expect(run('medium').length).toBeGreaterThan(run('subtle').length);
    expect(run('busy').length).toBeGreaterThan(run('medium').length);
  });

  it('ends risers and starts impacts on the drop', () => {
    const p = plan();
    const events = run('medium');
    for (const t of p.transitions) {
      const riser = events.find((e) => e.id === `${t.fromId}>${t.toId}:riser`)!;
      const impact = events.find((e) => e.id === `${t.fromId}>${t.toId}:impact`)!;
      expect(riser.startSec + riser.durationSec).toBeCloseTo(dropPoint(t), 6);
      expect(impact.startSec).toBeCloseTo(dropPoint(t), 1);
    }
  });

  it('covers only the clash with a sweep', () => {
    expect(run('medium').filter((e) => e.type === 'sweep').map((e) => e.id)).toEqual(['t1>t2:sweep']);
  });

  it('keeps a pitched sound away from clashing keys', () => {
    // The pad is in 8A: fine for the 8A opener, not for the 3B closer.
    const pads = run('busy').filter((e) => e.type === 'pad').map((e) => e.id);
    expect(pads).toContain('t0:pad');
    expect(pads).not.toContain('t2:pad');
  });

  it('puts loops on the master tempo, bar aligned', () => {
    for (const e of run('busy').filter((x) => x.type === 'loop')) {
      expect(e.loopSec! / e.rate % 2).toBeCloseTo(0, 6);
      expect(e.startSec % 2).toBeCloseTo(0, 6);
    }
  });

  it('applies manual edits and never runs past the end', () => {
    const edited = placeSounds(plan(), all, 'medium', { 't0>t1:riser': { offsetBars: -2, muted: true, gainDb: -6 } });
    const before = run('medium').find((e) => e.id === 't0>t1:riser')!;
    const after = edited.find((e) => e.id === 't0>t1:riser')!;
    expect(after.startSec).toBeCloseTo(before.startSec - 4, 6);
    expect([after.muted, after.gainDb]).toEqual([true, -6]);
    for (const e of run('busy')) expect(e.startSec + e.durationSec).toBeLessThanOrEqual(180 + 1e-9);
  });
});

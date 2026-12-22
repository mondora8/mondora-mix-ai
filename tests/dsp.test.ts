import { describe, expect, it } from 'vitest';
import { analyzeSignal } from '@/lib/dsp/analyze';
import { FFT } from '@/lib/dsp/fft';
import { camelotCode } from '@/lib/dsp/key';
import { synth } from './synth';

const SR = 22050;

describe('fft', () => {
  it('matches a naive DFT', () => {
    const n = 16;
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i) + i / n);
    const im = new Float64Array(n);
    const input = Array.from(re);
    new FFT(n).transform(re, im);
    for (let k = 0; k < n; k++) {
      let r = 0;
      let j = 0;
      input.forEach((x, t) => {
        r += x * Math.cos((2 * Math.PI * k * t) / n);
        j -= x * Math.sin((2 * Math.PI * k * t) / n);
      });
      expect(re[k]).toBeCloseTo(r, 8);
      expect(im[k]).toBeCloseTo(j, 8);
    }
  });
});

describe('camelot', () => {
  it('maps keys', () => {
    expect(camelotCode(0, 'major')).toBe('8B');
    expect(camelotCode(9, 'minor')).toBe('8A');
    expect(camelotCode(7, 'major')).toBe('9B');
    expect(camelotCode(4, 'minor')).toBe('9A');
    expect(camelotCode(11, 'major')).toBe('1B');
  });
});

describe('analysis', () => {
  for (const [bpm, offset] of [[90, 0.1], [120, 0], [124, 0.25], [128, 0.37], [140, 0.05], [174, 0.2], [123.5, 0.3]]) {
    it(`finds ${bpm} BPM and its beat phase`, () => {
      const a = analyzeSignal(synth({ bpm, seconds: 90, offset }), SR);
      expect(a.bpmEstimated).toBe(false);
      expect(Math.abs(a.bpm - bpm)).toBeLessThan(0.15);
      // every grid beat near the end of the track must still be on a real beat
      const beat = 60 / bpm;
      const errors = a.beats.slice(-16).map((t) => {
        const p = ((t - offset) / beat) % 1;
        return Math.min(Math.abs(p), Math.abs(1 - p)) * beat;
      });
      expect(Math.max(...errors)).toBeLessThan(0.03);
      // downbeat: bars start on chord changes
      const bars = (a.firstBarSec - offset) / (beat * 4);
      expect(Math.abs(bars - Math.round(bars)) * beat * 4).toBeLessThan(0.05);
    });
  }

  it.each([
    [57, true, '8A'],
    [60, false, '8B'],
    [64, true, '9A'],
    [55, false, '9B'],
    [62, true, '7A'],
    [65, false, '7B'],
  ])('detects key of root %i minor=%s as %s', (root, minor, camelot) => {
    const a = analyzeSignal(synth({ bpm: 120, seconds: 40, root, minor }), SR);
    expect(a.key.camelot).toBe(camelot);
  });

  it('falls back to an estimated 120 BPM on beatless audio', () => {
    let seed = 7;
    const noise = Float32Array.from({ length: SR * 40 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4);
    const a = analyzeSignal(noise, SR);
    expect(a.bpmEstimated).toBe(true);
    expect(a.bpm).toBe(120);
  });

  it('survives silence', () => {
    const a = analyzeSignal(new Float32Array(SR * 31), SR);
    expect(a.bpm).toBe(120);
    expect(a.barRms.every((v) => v === 0)).toBe(true);
  });

  it('handles a five-minute track in a few seconds', () => {
    const signal = synth({ bpm: 126, seconds: 300 });
    const t = performance.now();
    analyzeSignal(signal, SR);
    const ms = performance.now() - t;
    console.log(`5-minute analysis: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(10000);
  });
});

/** Deterministic test music: kick on every beat, hats on off-beats, chords per bar. */
export interface SynthOptions {
  bpm: number;
  seconds: number;
  sampleRate?: number;
  /** MIDI note of the tonic (e.g. 57 = A3). */
  root?: number;
  minor?: boolean;
  offset?: number;
  gain?: number;
  seed?: number;
}

export function synth(o: SynthOptions): Float32Array {
  const sr = o.sampleRate ?? 22050;
  const out = new Float32Array(Math.round(o.seconds * sr));
  const beat = 60 / o.bpm;
  const root = o.root ?? 57;
  const third = o.minor === false ? 4 : 3;
  // i – iv – V – i (or I – IV – V – I)
  const chords = [
    [0, third, 7],
    [5, 5 + third, 12],
    [7, 11, 14],
    [0, third, 7],
  ];
  let seed = o.seed ?? 1;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
  const add = (t: number, dur: number, fn: (x: number) => number) => {
    const a = Math.round(t * sr);
    for (let i = 0; i < dur * sr && a + i < out.length; i++) if (a + i >= 0) out[a + i] += fn(i / sr);
  };
  for (let n = 0, t = o.offset ?? 0; t < o.seconds; n++, t += beat) {
    add(t, 0.18, (x) => 0.7 * Math.sin(2 * Math.PI * (50 * x + 40 * 0.03 * (1 - Math.exp(-x / 0.03)))) * Math.exp(-x / 0.06));
    add(t + beat / 2, 0.04, (x) => 0.12 * noise() * Math.exp(-x / 0.01));
    if (n % 4 === 0) {
      for (const step of chords[Math.floor(n / 4) % 4]) {
        const f = hz(root + step);
        add(t, beat * 4, (x) => 0.09 * (Math.sin(2 * Math.PI * f * x) + 0.3 * Math.sin(4 * Math.PI * f * x)) * Math.min(1, x / 0.01, (beat * 4 - x) / 0.01));
      }
    }
  }
  const g = o.gain ?? 0.8;
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}

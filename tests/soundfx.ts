/** Deterministic short sounds for tests. */
export function fx(kind: 'riser' | 'impact' | 'sweep' | 'loop' | 'pad', sr = 22050, bpm = 120): Float32Array {
  const seconds = { riser: 6, impact: 1.5, sweep: 3, loop: (4 * 60) / bpm, pad: 10 }[kind];
  const out = new Float32Array(Math.round(seconds * sr));
  let seed = 11;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const x = t / seconds;
    if (kind === 'riser') out[i] = 0.5 * x * x * noise();
    else if (kind === 'impact') out[i] = 0.8 * Math.exp(-t / 0.25) * (Math.sin(2 * Math.PI * 55 * t) + 0.3 * noise());
    else if (kind === 'sweep') out[i] = 0.4 * Math.exp(-t / 1.2) * noise();
    else if (kind === 'loop') {
      const since = t % (60 / bpm / 2);
      out[i] = 0.4 * Math.exp(-since / 0.03) * noise();
    } else out[i] = 0.2 * Math.min(1, t, seconds - t) * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 261.63 * t) + Math.sin(2 * Math.PI * 329.63 * t));
  }
  return out;
}

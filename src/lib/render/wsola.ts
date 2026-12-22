/**
 * Waveform-similarity overlap-add time stretching.
 * `ratio` is the speed factor: >1 shortens. Pitch is preserved.
 */
export function wsola(channels: Float32Array[], ratio: number, sampleRate = 44100): Float32Array[] {
  if (!(ratio > 0.4 && ratio < 2.5)) throw new Error(`Unsupported stretch ratio ${ratio}`);
  const length = channels[0]?.length ?? 0;
  const frame = 2 * Math.round(sampleRate * 0.023);
  const hop = frame / 2;
  const search = Math.round(sampleRate * 0.012);
  if (length < frame * 2) throw new Error('Signal too short to time-stretch');
  const outLength = Math.round(length / ratio);

  const mono = new Float32Array(length);
  for (const c of channels) for (let i = 0; i < length; i++) mono[i] += c[i] / channels.length;

  const window = new Float32Array(frame);
  for (let i = 0; i < frame; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame);

  const out = channels.map(() => new Float32Array(outLength));
  const weight = new Float32Array(outLength);

  const similarity = (a: number, b: number, stride: number) => {
    let dot = 0;
    let energy = 1e-9;
    for (let i = 0; i < hop; i += stride) {
      const y = mono[b + i] ?? 0;
      dot += (mono[a + i] ?? 0) * y;
      energy += y * y;
    }
    return dot / Math.sqrt(energy);
  };

  let previous = 0;
  // Start one hop early so the first samples get full window coverage.
  for (let n = -1; n * hop < outLength; n++) {
    const writeAt = n * hop;
    const nominal = Math.round(writeAt * ratio);
    let pos = nominal;
    if (n > -1) {
      const natural = previous + hop; // what would follow without any stretching
      let best = -Infinity;
      for (let d = -search; d <= search; d += 4) {
        const s = similarity(natural, nominal + d, 4);
        if (s > best) {
          best = s;
          pos = nominal + d;
        }
      }
      const centre = pos;
      best = -Infinity;
      for (let d = -3; d <= 3; d++) {
        const s = similarity(natural, centre + d, 2);
        if (s > best) {
          best = s;
          pos = centre + d;
        }
      }
    }
    previous = pos;
    for (let i = Math.max(0, -writeAt); i < frame && writeAt + i < outLength; i++) {
      const src = pos + i;
      if (src < 0 || src >= length) continue;
      const w = window[i];
      weight[writeAt + i] += w;
      for (let c = 0; c < channels.length; c++) out[c][writeAt + i] += channels[c][src] * w;
    }
  }
  for (const c of out) for (let i = 0; i < outLength; i++) if (weight[i] > 1e-6) c[i] /= Math.max(weight[i], 0.5);
  return out;
}

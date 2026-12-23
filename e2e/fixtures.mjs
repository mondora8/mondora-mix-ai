// Generates synthetic MP3s. Run with: node --experimental-strip-types e2e/fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeMp3FromWavNode } from './mp3node.mjs';
import { synth } from '../tests/synth.ts';
import { fx } from '../tests/soundfx.ts';
import { encodeWav } from '../src/lib/export/wav.ts';

export const dir = join(import.meta.dirname, 'fixtures');
mkdirSync(dir, { recursive: true });

const song = (name, options) => {
  const mono = synth({ sampleRate: 44100, ...options });
  writeFileSync(join(dir, name), encodeMp3FromWavNode(mono, 44100));
};

song('alpha-124-8A.mp3', { bpm: 124, seconds: 120, root: 57, offset: 0.2, seed: 2 });
song('bravo-126-9A.mp3', { bpm: 126, seconds: 110, root: 64, offset: 0.4, seed: 3, gain: 0.5 });
song('charlie-128-8B.mp3', { bpm: 128, seconds: 100, root: 60, minor: false, seed: 4, gain: 1 });
// >6 % from the median tempo (time-stretched) and harmonically distant.
song('delta-108-3A.mp3', { bpm: 108, seconds: 100, root: 58, offset: 0.1, seed: 5 });
song('alpha-copy.mp3', { bpm: 124, seconds: 120, root: 57, offset: 0.2, seed: 2, gain: 0.7 });
// Beatless noise, a WAV input, and a file for drag-and-drop.
let state = 7;
const noise = Float32Array.from({ length: 44100 * 40 }, () => ((state = (state * 16807) % 2147483647) / 2147483647 - 0.5) * 0.3);
writeFileSync(join(dir, 'noise.wav'), Buffer.from(encodeWav([noise, noise], 44100)));
song('too-short.mp3', { bpm: 120, seconds: 12 });
// Short sounds to be placed automatically.
for (const kind of ['riser', 'impact', 'sweep', 'pad']) {
  const data = fx(kind, 44100);
  writeFileSync(join(dir, `fx-${kind}.wav`), Buffer.from(encodeWav([data, data], 44100)));
}
const loop = fx('loop', 44100, 100);
writeFileSync(join(dir, 'fx-loop.wav'), Buffer.from(encodeWav([loop, loop], 44100)));
writeFileSync(join(dir, 'corrupt.mp3'), Buffer.from('this is not audio'.repeat(500)));

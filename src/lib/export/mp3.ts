import { Mp3Encoder } from '@breezystack/lamejs';
import { WAV_HEADER_BYTES } from './wav';

/** Encodes a WAV produced by `encodeWav` (stereo, 16-bit) to 320 kbps MP3. */
export function encodeMp3FromWav(wav: ArrayBuffer, sampleRate: number): Uint8Array[] {
  const pcm = new Int16Array(wav, WAV_HEADER_BYTES);
  const frames = pcm.length / 2;
  const encoder = new Mp3Encoder(2, sampleRate, 320);
  const chunks: Uint8Array[] = [];
  const block = 1152;
  const left = new Int16Array(block);
  const right = new Int16Array(block);
  const push = (data: Uint8Array) => {
    if (data.length) chunks.push(new Uint8Array(data));
  };
  for (let i = 0; i < frames; i += block) {
    const size = Math.min(block, frames - i);
    for (let j = 0; j < size; j++) {
      left[j] = pcm[(i + j) * 2];
      right[j] = pcm[(i + j) * 2 + 1];
    }
    push(encoder.encodeBuffer(left.subarray(0, size), right.subarray(0, size)));
  }
  push(encoder.flush());
  return chunks;
}

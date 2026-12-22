import { Mp3Encoder } from '@breezystack/lamejs';

export function encodeMp3FromWavNode(mono, sampleRate) {
  const encoder = new Mp3Encoder(1, sampleRate, 192);
  const pcm = Int16Array.from(mono, (v) => Math.max(-1, Math.min(1, v)) * 32767);
  const chunks = [];
  for (let i = 0; i < pcm.length; i += 1152) chunks.push(Buffer.from(encoder.encodeBuffer(pcm.subarray(i, i + 1152))));
  chunks.push(Buffer.from(encoder.flush()));
  return Buffer.concat(chunks);
}

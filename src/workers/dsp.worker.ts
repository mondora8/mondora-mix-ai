import { encodeMp3FromWav } from '@/lib/export/mp3';
import { encodeWav } from '@/lib/export/wav';
import { wsola } from '@/lib/render/wsola';
import type { DspReply, DspRequest } from './protocol';

const reply = (message: DspReply, transfer: ArrayBufferLike[] = []) =>
  self.postMessage(message, { transfer: transfer as ArrayBuffer[] });

self.onmessage = (event: MessageEvent<DspRequest>) => {
  const request = event.data;
  const { id } = request;
  try {
    if (request.type === 'stretch') {
      const channels = wsola(request.channels, request.ratio, request.sampleRate);
      reply({ id, type: 'stretch', channels }, channels.map((c) => c.buffer));
    } else if (request.type === 'wav') {
      const wav = encodeWav(request.channels, request.sampleRate);
      reply({ id, type: 'wav', wav }, [wav]);
    } else {
      const chunks = encodeMp3FromWav(request.wav, request.sampleRate);
      reply({ id, type: 'mp3', chunks }, chunks.map((c) => c.buffer));
    }
  } catch (error) {
    reply({ id, type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

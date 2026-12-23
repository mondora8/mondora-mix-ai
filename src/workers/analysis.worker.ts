import { analyzeSignal } from '@/lib/dsp/analyze';
import { analyzeSound } from '@/lib/sounds/analyze';
import type { AnalysisReply, AnalysisRequest } from './protocol';

const reply = (message: AnalysisReply) => self.postMessage(message);

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  const { id, samples, sampleRate, soundName } = event.data;
  try {
    if (soundName !== undefined) return reply({ id, type: 'sound', analysis: analyzeSound(samples, sampleRate, soundName) });
    const analysis = analyzeSignal(samples, sampleRate, (stage) => reply({ id, type: 'stage', stage }));
    reply({ id, type: 'done', analysis });
  } catch (error) {
    reply({ id, type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

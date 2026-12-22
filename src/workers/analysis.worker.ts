import { analyzeSignal } from '@/lib/dsp/analyze';
import type { AnalysisReply, AnalysisRequest } from './protocol';

const reply = (message: AnalysisReply) => self.postMessage(message);

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  const { id, samples, sampleRate } = event.data;
  try {
    const analysis = analyzeSignal(samples, sampleRate, (stage) => reply({ id, type: 'stage', stage }));
    reply({ id, type: 'done', analysis });
  } catch (error) {
    reply({ id, type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

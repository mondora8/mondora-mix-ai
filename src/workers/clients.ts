import type { AnalysisStage } from '@/lib/dsp/analyze';
import type { SoundAnalysis, TrackAnalysis } from '@/lib/types';
import type { AnalysisReply, DspReply, DspRequest } from './protocol';

let nextId = 1;

interface Job {
  samples: Float32Array;
  sampleRate: number;
  soundName?: string;
  onStage: (stage: AnalysisStage) => void;
  resolve: (a: TrackAnalysis | SoundAnalysis) => void;
  reject: (e: Error) => void;
}

const createAnalysisWorker = () => new Worker(new URL('./analysis.worker.ts', import.meta.url));
const createDspWorker = () => new Worker(new URL('./dsp.worker.ts', import.meta.url));

/**
 * Small pool of analysis workers. Created when the app loads, so that no script
 * has to be fetched later.
 */
export class AnalysisPool {
  private idle: Worker[];
  private queue: Job[] = [];

  constructor(readonly size = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1))) {
    this.idle = Array.from({ length: size }, createAnalysisWorker);
  }

  analyze(samples: Float32Array, sampleRate: number, onStage: (s: AnalysisStage) => void): Promise<TrackAnalysis> {
    return new Promise((resolve, reject) => {
      this.queue.push({ samples, sampleRate, onStage, resolve: (a) => resolve(a as TrackAnalysis), reject });
      this.pump();
    });
  }

  analyzeSound(samples: Float32Array, sampleRate: number, soundName: string): Promise<SoundAnalysis> {
    return new Promise((resolve, reject) => {
      const done = (a: TrackAnalysis | SoundAnalysis) => resolve(a as SoundAnalysis);
      this.queue.push({ samples, sampleRate, soundName, onStage: () => {}, resolve: done, reject });
      this.pump();
    });
  }

  private pump() {
    while (this.idle.length && this.queue.length) {
      const worker = this.idle.pop()!;
      const job = this.queue.shift()!;
      const id = nextId++;
      const release = (replacement: Worker) => {
        this.idle.push(replacement);
        this.pump();
      };
      worker.onmessage = (event: MessageEvent<AnalysisReply>) => {
        const message = event.data;
        if (message.id !== id) return;
        if (message.type === 'stage') return job.onStage(message.stage);
        if (message.type === 'done' || message.type === 'sound') job.resolve(message.analysis);
        else job.reject(new Error(message.message));
        release(worker);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        worker.terminate();
        job.reject(new Error(event.message || 'Analysis worker crashed (possibly out of memory)'));
        release(createAnalysisWorker());
      };
      const { samples, sampleRate, soundName } = job;
      worker.postMessage({ id, samples, sampleRate, soundName }, [samples.buffer]);
    }
  }
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

export class DspClient {
  private worker = createDspWorker();
  private pending = new Map<number, { resolve: (r: DspReply) => void; reject: (e: Error) => void }>();

  constructor() {
    this.listen();
  }

  private listen() {
    this.worker.onmessage = (event: MessageEvent<DspReply>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if (reply.type === 'error') entry?.reject(new Error(reply.message));
      else entry?.resolve(reply);
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      for (const entry of this.pending.values()) entry.reject(new Error(event.message || 'Audio worker crashed'));
      this.pending.clear();
      this.worker.terminate();
      this.worker = createDspWorker();
      this.listen();
    };
  }

  private call(request: WithoutId<DspRequest>, transfer: ArrayBufferLike[]): Promise<DspReply> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...request, id }, transfer as ArrayBuffer[]);
    });
  }

  /** Takes ownership of (transfers) the channel buffers. */
  async stretch(channels: Float32Array[], ratio: number, sampleRate: number): Promise<Float32Array[]> {
    const r = await this.call({ type: 'stretch', channels, ratio, sampleRate }, channels.map((c) => c.buffer));
    if (r.type !== 'stretch') throw new Error('Unexpected worker reply');
    return r.channels;
  }

  async wav(channels: Float32Array[], sampleRate: number): Promise<ArrayBuffer> {
    const r = await this.call({ type: 'wav', channels, sampleRate }, channels.map((c) => c.buffer));
    if (r.type !== 'wav') throw new Error('Unexpected worker reply');
    return r.wav;
  }

  async mp3(wav: ArrayBuffer, sampleRate: number): Promise<Uint8Array[]> {
    const r = await this.call({ type: 'mp3', wav, sampleRate }, []);
    if (r.type !== 'mp3') throw new Error('Unexpected worker reply');
    return r.chunks;
  }
}

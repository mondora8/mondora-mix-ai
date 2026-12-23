export const SAMPLE_RATE = 44100;
export const ANALYSIS_RATE = 22050;

type AudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };

export function audioSupport(): { ok: boolean; reason?: string } {
  const w = window as AudioWindow;
  if (!(w.AudioContext ?? w.webkitAudioContext)) return { ok: false, reason: 'This browser has no Web Audio API.' };
  if (!(w.OfflineAudioContext ?? w.webkitOfflineAudioContext))
    return { ok: false, reason: 'This browser cannot render audio offline.' };
  if (typeof Worker === 'undefined') return { ok: false, reason: 'This browser does not support Web Workers.' };
  return { ok: true };
}

export function createOffline(channels: number, length: number, sampleRate: number): OfflineAudioContext {
  const w = window as AudioWindow;
  const Ctor = w.OfflineAudioContext ?? w.webkitOfflineAudioContext!;
  return new Ctor(channels, length, sampleRate);
}

export function startRendering(ctx: OfflineAudioContext): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    // Older Safari only fires the event; newer browsers also return a promise.
    ctx.oncomplete = (e) => resolve(e.renderedBuffer);
    const promise = ctx.startRendering() as Promise<AudioBuffer> | undefined;
    promise?.then(resolve, reject);
  });
}

let shared: AudioContext | null = null;

function context(): AudioContext {
  if (!shared) {
    const w = window as AudioWindow;
    const Ctor = w.AudioContext ?? w.webkitAudioContext!;
    try {
      shared = new Ctor({ sampleRate: SAMPLE_RATE });
    } catch {
      shared = new Ctor();
    }
  }
  return shared;
}

/** `offline` avoids creating an AudioContext before the user has interacted with the page. */
export async function decodeFile(file: Blob, offline = false): Promise<AudioBuffer> {
  const data = await file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const fail = (e?: unknown) => reject(e instanceof Error ? e : new Error('Unable to decode audio data'));
    // Callback form for older Safari, promise form for everyone else.
    const ctx = offline ? createOffline(2, 1, SAMPLE_RATE) : context();
    const promise = ctx.decodeAudioData(data, resolve, fail) as Promise<AudioBuffer> | undefined;
    promise?.then(resolve, fail);
  });
}

/** Mono 22.05 kHz copy for analysis; the offline context does the anti-aliasing. */
export async function toAnalysisSignal(buffer: AudioBuffer): Promise<Float32Array> {
  const ctx = createOffline(1, Math.ceil(buffer.duration * ANALYSIS_RATE), ANALYSIS_RATE);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  const rendered = await startRendering(ctx);
  return rendered.getChannelData(0).slice();
}

export function computePeaks(channels: Float32Array[], buckets = 600): number[] {
  const length = channels[0]?.length ?? 0;
  const peaks = new Array<number>(buckets).fill(0);
  for (const data of channels) {
    for (let b = 0; b < buckets; b++) {
      const end = Math.floor(((b + 1) * length) / buckets);
      for (let i = Math.floor((b * length) / buckets); i < end; i++) {
        const v = Math.abs(data[i]);
        if (v > peaks[b]) peaks[b] = v;
      }
    }
  }
  return peaks;
}

export const channelsOf = (b: AudioBuffer): Float32Array[] =>
  Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));

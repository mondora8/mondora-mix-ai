import type { AnalysisStage } from '@/lib/dsp/analyze';
import type { SoundAnalysis, TrackAnalysis } from '@/lib/types';

/** `soundName` selects the short-sound analysis instead of the song analysis. */
export type AnalysisRequest = { id: number; samples: Float32Array; sampleRate: number; soundName?: string };
export type AnalysisReply =
  | { id: number; type: 'stage'; stage: AnalysisStage }
  | { id: number; type: 'done'; analysis: TrackAnalysis }
  | { id: number; type: 'sound'; analysis: SoundAnalysis }
  | { id: number; type: 'error'; message: string };

export type DspRequest =
  | { id: number; type: 'stretch'; channels: Float32Array[]; ratio: number; sampleRate: number }
  | { id: number; type: 'wav'; channels: Float32Array[]; sampleRate: number }
  | { id: number; type: 'mp3'; wav: ArrayBuffer; sampleRate: number };
export type DspReply =
  | { id: number; type: 'stretch'; channels: Float32Array[] }
  | { id: number; type: 'wav'; wav: ArrayBuffer }
  | { id: number; type: 'mp3'; chunks: Uint8Array[] }
  | { id: number; type: 'error'; message: string };

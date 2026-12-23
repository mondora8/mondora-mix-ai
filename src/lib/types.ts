export type KeyMode = 'major' | 'minor';

export interface MusicalKey {
  /** Pitch class of the tonic, 0 = C. */
  tonic: number;
  mode: KeyMode;
  name: string;
  camelot: string;
  /** 0..1 */
  confidence: number;
}

export interface TrackAnalysis {
  durationSec: number;
  bpm: number;
  /** 0..1 */
  bpmConfidence: number;
  /** True when detection was too weak and 120 BPM was assumed. */
  bpmEstimated: boolean;
  /** Full beat grid, seconds. */
  beats: number[];
  beatPeriodSec: number;
  /** Time of the first downbeat (bar 0). */
  firstBarSec: number;
  key: MusicalKey;
  /** RMS of each complete 4-beat bar, starting at firstBarSec. */
  barRms: number[];
  /** 0..1 per bar: how well onsets sit on the grid. */
  barStability: number[];
  rms: number;
  soundStartSec: number;
  soundEndSec: number;
  /** Coarse chroma-over-time fingerprint for duplicate detection. */
  fingerprint: number[];
}

export type SectionBars = 16 | 32 | 64;
export type OutputFormat = 'wav' | 'mp3';

export interface MixSettings {
  /** null = automatic (median of track tempi). */
  masterBpm: number | null;
  /** Default overlap in beats, 4..32. */
  crossfadeBeats: number;
  sectionBars: SectionBars;
  format: OutputFormat;
  /** Minutes; null = no cap. */
  maxMinutes: number | null;
  /** How many of the user's sounds are layered over the mix. */
  soundAmount: SoundAmount;
}

export type SoundAmount = 'off' | 'subtle' | 'medium' | 'busy';
export type SoundType =
  | 'riser'
  | 'impact'
  | 'sweep'
  | 'loop'
  | 'pad'
  | 'shot'
  | 'horn'
  | 'siren'
  | 'scratch'
  | 'intro';

export interface SoundAnalysis {
  durationSec: number;
  /** Audible part of the file. */
  startSec: number;
  endSec: number;
  /** Loudest moment. */
  peakSec: number;
  rms: number;
  peak: number;
  /** Detected type, from the file name first and the audio second. */
  type: SoundType;
  /** Set for sounds with a clear pitch; they are only used over compatible keys. */
  camelot: string | null;
  /** Tempo and length in beats, if the file is a whole number of bars. */
  loop: { bpm: number; beats: number } | null;
}

export interface PlannerSound {
  id: string;
  name: string;
  type: SoundType;
  volumeDb: number;
  analysis: SoundAnalysis;
}

export interface SoundOverride {
  /** Shift from the automatic position, in bars. */
  offsetBars?: number;
  gainDb?: number;
  muted?: boolean;
  soundId?: string;
}

export interface SoundEvent {
  /** Stable across re-planning, so manual edits stick. */
  id: string;
  soundId: string;
  name: string;
  type: SoundType;
  startSec: number;
  durationSec: number;
  /** Where to start reading in the sound file. */
  offsetSec: number;
  /** Playback speed. */
  rate: number;
  stretch: 'none' | 'resample' | 'wsola';
  /** Length of the repeating region in the file, or null for one-shots. */
  loopSec: number | null;
  gain: number;
  gainDb: number;
  fadeInSec: number;
  fadeOutSec: number;
  muted: boolean;
  reason: string;
}

export interface TransitionOverride {
  beats?: number;
  bassSwap?: boolean;
}

/** What the planner needs to know about an analysed track. */
export interface PlannerTrack {
  id: string;
  name: string;
  analysis: TrackAnalysis;
}

export interface PlanTrack {
  trackId: string;
  name: string;
  bpm: number;
  camelot: string;
  /** Section energy relative to the loudest section, 0..1. */
  energy: number;
  sourceStartSec: number;
  sourceEndSec: number;
  /** playback speed = master tempo / track tempo */
  tempoRatio: number;
  /** 2 = played double-time against the master grid, 0.5 = half-time. */
  beatMultiplier: number;
  stretch: 'none' | 'resample' | 'wsola';
  /** Length in master-grid beats (0 in single-track mode). */
  beats: number;
  startSec: number;
  durationSec: number;
}

export interface PlanTransition {
  fromId: string;
  toId: string;
  startSec: number;
  durationSec: number;
  beats: number;
  compatible: boolean;
  bassSwap: boolean;
  /** Relative tempo difference of the two source tracks, after half/double folding. */
  tempoGap: number;
  overridden: boolean;
}

export interface MixPlan {
  version: 1;
  mode: 'mix' | 'single';
  masterBpm: number;
  totalDurationSec: number;
  /** Fade at the very end of the mix. */
  fadeOutSec: number;
  tracks: PlanTrack[];
  transitions: PlanTransition[];
  sounds: SoundEvent[];
  excluded: string[];
  warnings: string[];
}

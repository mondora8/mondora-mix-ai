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
  excluded: string[];
  warnings: string[];
}

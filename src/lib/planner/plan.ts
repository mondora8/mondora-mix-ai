import type { MixPlan, MixSettings, PlanTrack, PlanTransition, PlannerTrack, TransitionOverride } from '../types';
import { isCompatible } from './camelot';
import { autoOrder } from './order';
import { selectSection } from './section';

export const MIN_FADE_BEATS = 4;
export const MAX_FADE_BEATS = 32;
/** Above this speed change, pitch-preserving stretching is used. */
export const WSOLA_THRESHOLD = 0.06;

export const transitionKey = (fromId: string, toId: string): string => `${fromId}>${toId}`;

export interface PlanInput {
  tracks: PlannerTrack[];
  settings: MixSettings;
  /** null = automatic ordering. */
  manualOrder: string[] | null;
  overrides: Record<string, TransitionOverride>;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Chooses half / same / double time, whichever needs the smallest speed change. */
export function beatMultiplier(bpm: number, master: number): number {
  return [1, 2, 0.5].reduce((best, m) =>
    Math.abs(Math.log(master / (bpm * m))) < Math.abs(Math.log(master / (bpm * best))) - 1e-9 ? m : best,
  );
}

const quantize = (beats: number) => Math.round(beats / 4) * 4;

function singlePlan(track: PlannerTrack): MixPlan {
  const a = track.analysis;
  const duration = a.soundEndSec - a.soundStartSec;
  return {
    version: 1,
    mode: 'single',
    masterBpm: a.bpm,
    totalDurationSec: duration,
    fadeOutSec: 0.02,
    tracks: [
      {
        trackId: track.id,
        name: track.name,
        bpm: a.bpm,
        camelot: a.key.camelot,
        energy: 1,
        sourceStartSec: a.soundStartSec,
        sourceEndSec: a.soundEndSec,
        tempoRatio: 1,
        beatMultiplier: 1,
        stretch: 'none',
        beats: 0,
        startSec: 0,
        durationSec: duration,
      },
    ],
    transitions: [],
    sounds: [],
    excluded: [],
    warnings: ['Only one track: it will be trimmed and loudness-normalised, not mixed.'],
  };
}

export function buildPlan({ tracks, settings, manualOrder, overrides }: PlanInput): MixPlan | null {
  if (!tracks.length) return null;
  if (tracks.length === 1) return singlePlan(tracks[0]);

  const master = settings.masterBpm ?? Math.round(median(tracks.map((t) => t.analysis.bpm)) * 10) / 10;
  const sections = new Map(tracks.map((t) => [t.id, selectSection(t.analysis, settings.sectionBars)]));
  const loudest = Math.max(1e-9, ...[...sections.values()].map((s) => s.rms));
  const energy = (id: string) => sections.get(id)!.rms / loudest;

  const byId = new Map(tracks.map((t) => [t.id, t]));
  let order: string[];
  if (manualOrder) {
    order = manualOrder.filter((id) => byId.has(id));
    order.push(...tracks.map((t) => t.id).filter((id) => !order.includes(id)));
  } else {
    order = autoOrder(
      tracks.map((t) => ({ id: t.id, camelot: t.analysis.key.camelot, bpm: t.analysis.bpm, energy: energy(t.id) })),
    );
  }

  const warnings: string[] = [];
  const excluded: string[] = [];
  const planTracks: PlanTrack[] = [];
  const transitions: PlanTransition[] = [];
  const beatSec = 60 / master;
  const capBeats = settings.maxMinutes ? Math.floor((settings.maxMinutes * 60) / beatSec) : Infinity;
  let cursor = 0; // start beat of the next track

  for (const id of order) {
    const t = byId.get(id)!;
    const a = t.analysis;
    const section = sections.get(id)!;
    const mult = beatMultiplier(a.bpm, master);
    let beats = Math.floor((section.bars * 4 * mult) / 4) * 4;
    const previous = planTracks[planTracks.length - 1];
    let transition: PlanTransition | null = null;
    let overlap = 0;

    if (previous) {
      const prevBpm = previous.bpm * previous.beatMultiplier;
      const thisBpm = a.bpm * mult;
      const gap = Math.abs(prevBpm - thisBpm) / Math.min(prevBpm, thisBpm);
      const compatible = isCompatible(previous.camelot, a.key.camelot);
      const override = overrides[transitionKey(previous.trackId, id)] ?? {};
      const base = settings.crossfadeBeats;
      let wanted = override.beats ?? quantize(compatible ? base * 0.75 - 1 : Math.min(MAX_FADE_BEATS, base * 2));
      if (override.beats === undefined && gap > 0.4) wanted = Math.max(wanted, 16);
      // Fades at both ends of a section must not run into each other.
      const room = Math.floor(Math.min(previous.beats, beats) / 8) * 4;
      overlap = Math.max(MIN_FADE_BEATS, Math.min(MAX_FADE_BEATS, quantize(wanted), room));
      transition = {
        fromId: previous.trackId,
        toId: id,
        startSec: 0,
        durationSec: overlap * beatSec,
        beats: overlap,
        compatible,
        bassSwap: override.bassSwap ?? !compatible,
        tempoGap: gap,
        overridden: override.beats !== undefined || override.bassSwap !== undefined,
      };
    }

    const startBeat = previous ? cursor - overlap : 0;
    if (startBeat + beats > capBeats) {
      beats = Math.floor((capBeats - startBeat) / 4) * 4;
      if (beats < Math.max(16, overlap * 2)) {
        excluded.push(...order.slice(order.indexOf(id)));
        break;
      }
    }
    if (beats < MIN_FADE_BEATS * 2) {
      excluded.push(id);
      warnings.push(`“${t.name}” is too short to mix at ${master} BPM and was left out.`);
      continue;
    }

    const ratio = master / (a.bpm * mult);
    const effectivePeriod = a.beatPeriodSec / mult;
    const sourceLength = beats * effectivePeriod;
    const stretch = Math.abs(ratio - 1) < 1e-4 ? 'none' : Math.abs(ratio - 1) > WSOLA_THRESHOLD ? 'wsola' : 'resample';
    if (transition) {
      transition.startSec = startBeat * beatSec;
      transitions.push(transition);
      if (transition.tempoGap > 0.4) {
        warnings.push(
          `“${previous!.name}” and “${t.name}” are more than 40 % apart in tempo. Consider removing one of them.`,
        );
      }
    }
    planTracks.push({
      trackId: id,
      name: t.name,
      bpm: a.bpm,
      camelot: a.key.camelot,
      energy: energy(id),
      sourceStartSec: section.startSec,
      sourceEndSec: section.startSec + sourceLength,
      // Derived from the grid so output length is exactly `beats` master beats.
      tempoRatio: sourceLength / (beats * beatSec),
      beatMultiplier: mult,
      stretch,
      beats,
      startSec: startBeat * beatSec,
      durationSec: beats * beatSec,
    });
    cursor = startBeat + beats;
  }

  if (excluded.length && settings.maxMinutes) {
    warnings.push(`${excluded.length} track(s) left out to stay within ${settings.maxMinutes} minutes.`);
  }
  const total = cursor * beatSec;
  if (total > 3600) warnings.push('This mix is longer than 60 minutes; rendering needs a lot of memory.');
  const last = planTracks[planTracks.length - 1];
  return {
    version: 1,
    mode: 'mix',
    masterBpm: master,
    totalDurationSec: total,
    fadeOutSec: last ? Math.min(8, last.beats / 4) * beatSec : 0,
    tracks: planTracks,
    transitions,
    sounds: [],
    excluded,
    warnings,
  };
}

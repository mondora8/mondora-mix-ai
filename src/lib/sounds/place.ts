import { isCompatible } from '../planner/camelot';
import type { MixPlan, PlanTransition, PlannerSound, SoundAmount, SoundEvent, SoundOverride, SoundType } from '../types';

/** Loudness each kind of sound is brought to, dBFS RMS. Songs sit at -14. */
const LEVEL_DB: Record<SoundType, number> = { riser: -19, impact: -15, sweep: -21, loop: -21, pad: -25, shot: -18, horn: -18, siren: -20, scratch: -18, intro: -16 };
/** DJ effects are used over any key. */
const ANY_KEY = new Set<SoundType>(['horn', 'siren', 'scratch', 'intro']);
const MAX_STRETCH = 0.35;
const LOW_ENERGY: Record<SoundAmount, number> = { off: 0, subtle: 0, medium: 0.85, busy: 1.01 };

const db = (v: number) => Math.pow(10, v / 20);

/** The downbeat where the incoming song takes over. */
export function dropPoint(t: PlanTransition): number {
  return t.beats % 8 === 0 ? t.startSec + t.durationSec / 2 : t.startSec + t.durationSec;
}

interface Placement {
  id: string;
  types: SoundType[];
  /** Keys the sound has to fit, if it is pitched. */
  keys: string[];
  reason: string;
  /** Turns the chosen sound into a position; null if it does not fit there. */
  at: (sound: PlannerSound) => Partial<SoundEvent> & { startSec: number; durationSec: number } | null;
}

export function placeSounds(
  plan: MixPlan,
  sounds: PlannerSound[],
  amount: SoundAmount,
  overrides: Record<string, SoundOverride> = {},
): SoundEvent[] {
  if (amount === 'off' || plan.mode !== 'mix' || !sounds.length) return [];
  const master = plan.masterBpm;
  const bar = 240 / master;
  const total = plan.totalDurationSec;
  const used = new Map<string, number>();
  const events: SoundEvent[] = [];
  const spoken = (s: PlannerSound) => used.get(s.id) ?? 0;

  /** Speed that puts a loop on the master tempo, counting half and double time. */
  const loopRate = (s: PlannerSound): number | null => {
    if (!s.analysis.loop) return null;
    const rates = [1, 2, 0.5].map((m) => master / (s.analysis.loop!.bpm * m));
    const best = rates.reduce((a, b) => (Math.abs(Math.log(b)) < Math.abs(Math.log(a)) ? b : a));
    return Math.abs(best - 1) <= MAX_STRETCH ? best : null;
  };

  const fits = (s: PlannerSound, p: Placement) =>
    p.types.includes(s.type) && (ANY_KEY.has(s.type) || !s.analysis.camelot || p.keys.every((k) => isCompatible(s.analysis.camelot!, k)));

  const place = (p: Placement) => {
    const override = overrides[p.id] ?? {};
    const forced = sounds.find((s) => s.id === override.soundId);
    // Whichever has been used least, so the whole library gets heard; type order breaks ties.
    const ranked = forced
      ? [forced]
      : sounds
          .filter((s) => fits(s, p))
          .sort((a, b) => spoken(a) - spoken(b) || p.types.indexOf(a.type) - p.types.indexOf(b.type));
    for (const sound of ranked) {
      const at = p.at(sound);
      if (!at) continue;
      const a = sound.analysis;
      const gainDb = override.gainDb ?? sound.volumeDb;
      // Never boost a sound's own peak past -2 dBFS.
      const base = Math.min(db(LEVEL_DB[sound.type]) / Math.max(a.rms, 1e-4), db(-2) / Math.max(a.peak, 1e-4));
      let startSec = at.startSec + (override.offsetBars ?? 0) * bar;
      let offsetSec = at.offsetSec ?? a.startSec;
      let durationSec = at.durationSec;
      const rate = at.rate ?? 1;
      if (startSec < 0) {
        offsetSec -= startSec * rate;
        durationSec += startSec;
        startSec = 0;
      }
      durationSec = Math.min(durationSec, total - startSec);
      if (durationSec < 0.1) continue;
      used.set(sound.id, spoken(sound) + 1);
      events.push({
        id: p.id,
        soundId: sound.id,
        name: sound.name,
        type: sound.type,
        startSec,
        durationSec,
        offsetSec,
        rate,
        stretch: at.stretch ?? 'none',
        loopSec: at.loopSec ?? null,
        gain: base * db(gainDb),
        gainDb,
        fadeInSec: at.fadeInSec ?? 0.005,
        fadeOutSec: Math.min(at.fadeOutSec ?? 0.05, durationSec / 2),
        muted: override.muted ?? false,
        reason: p.reason,
      });
      return;
    }
  };

  /** A sound that repeats (or is cut) to fill [from, from + length]. */
  const bed = (from: number, length: number) => (s: PlannerSound) => {
    const a = s.analysis;
    if (s.type === 'loop') {
      const rate = loopRate(s);
      if (rate === null) return null;
      const stretch = Math.abs(rate - 1) < 1e-4 ? 'none' : Math.abs(rate - 1) > 0.06 ? 'wsola' : 'resample';
      return {
        startSec: from,
        durationSec: length,
        offsetSec: 0,
        rate,
        stretch: stretch as SoundEvent['stretch'],
        loopSec: (a.loop!.beats * 60) / a.loop!.bpm,
        fadeInSec: bar / 2,
        fadeOutSec: bar,
      };
    }
    return {
      startSec: from,
      durationSec: Math.min(length, a.endSec - a.startSec),
      fadeInSec: bar,
      fadeOutSec: bar,
    };
  };

  plan.transitions.forEach((t, i) => {
    const from = plan.tracks[i];
    const to = plan.tracks[i + 1];
    const drop = dropPoint(t);
    const key = `${t.fromId}>${t.toId}`;
    const rough = !t.compatible || t.tempoGap > 0.08;
    const riser: Placement = {
      id: `${key}:riser`,
      types: ['riser', 'siren'],
      keys: [from.camelot, to.camelot],
      reason: `Builds into ${to.name}`,
      at: (s) => {
        const a = s.analysis;
        const full = a.endSec - a.startSec;
        if (s.type === 'siren') {
          // A siren is recognised by its start, so play it from the top and cut it at the drop.
          const length = Math.min(full, 4 * bar, drop);
          return { startSec: drop - length, durationSec: length, fadeOutSec: 0.1 };
        }
        const length = Math.min(full, 8 * bar, drop);
        return { startSec: drop - length, durationSec: length, offsetSec: a.endSec - length, fadeInSec: length < full ? bar / 2 : 0.005 };
      },
    };
    const impact: Placement = {
      id: `${key}:impact`,
      types: ['impact', 'horn'],
      keys: [to.camelot],
      reason: `Marks the first beat of ${to.name}`,
      at: (s) => {
        const a = s.analysis;
        // Put the hit itself, not the start of the file, on the downbeat.
        const lead = Math.min(Math.max(0, a.peakSec - a.startSec), 0.1);
        return { startSec: drop - lead, durationSec: Math.min(a.endSec - a.startSec, 4 * bar), fadeOutSec: 0.3 };
      },
    };
    const sweep: Placement = {
      id: `${key}:sweep`,
      types: ['sweep'],
      keys: [to.camelot],
      reason: rough ? 'Smooths a rough transition' : 'Carries the handover',
      at: (s) => ({ startSec: drop, durationSec: Math.min(s.analysis.endSec - s.analysis.startSec, 8 * bar) }),
    };

    const scratch: Placement = {
      id: `${key}:scratch`,
      types: ['scratch'],
      keys: [],
      reason: `Scratch into ${to.name}`,
      // Ends on the drop.
      at: (s) => {
        const a = s.analysis;
        const length = Math.min(a.endSec - a.startSec, bar);
        return { startSec: drop - length, durationSec: length };
      },
    };

    if (amount === 'subtle') {
      // One effect per transition.
      const before = events.length;
      place(rough ? sweep : riser);
      if (events.length === before) place(rough ? riser : impact);
      if (events.length === before) place(scratch);
    } else {
      place(riser);
      place(impact);
      if (amount === 'busy' || i % 2 === 0) place(scratch);
      if (rough || amount === 'busy') place(sweep);
    }
  });

  if (amount !== 'subtle') {
    plan.tracks.forEach((track, i) => {
      // The stretch where this song plays on its own, on the bar grid.
      if (i === 0) {
        place({
          id: `${track.trackId}:intro`,
          types: ['intro'],
          keys: [],
          reason: 'Opens the mix',
          at: (s) => ({ startSec: 0, durationSec: s.analysis.endSec - s.analysis.startSec, fadeOutSec: 0.5 }),
        });
      }
      const from = i ? plan.transitions[i - 1].startSec + plan.transitions[i - 1].durationSec : 0;
      const to = i < plan.transitions.length ? plan.transitions[i].startSec : total;
      const bars = Math.floor((to - from) / bar + 1e-6);
      if (bars < 8) return;

      if (track.energy < LOW_ENERGY[amount]) {
        place({
          id: `${track.trackId}:loop`,
          types: ['loop'],
          keys: [track.camelot],
          reason: `Adds drive under ${track.name}`,
          at: bed(from + 4 * bar, Math.min(8, bars - 4) * bar),
        });
      }
      if (i === 0 || amount === 'busy') {
        place({
          id: `${track.trackId}:pad`,
          types: ['pad'],
          keys: [track.camelot],
          reason: i === 0 ? 'Sets the scene for the opening' : `Atmosphere under ${track.name}`,
          at: bed(i === 0 ? 0 : from, Math.min(8, bars) * bar),
        });
      }
      const every = amount === 'busy' ? 8 : 16;
      for (let b = 8, n = 0; b < bars - 2; b += every, n++) {
        if (amount === 'medium' && (i % 2 === 1 || n > 0)) break;
        place({
          id: `${track.trackId}:shot${n}`,
          types: ['shot'],
          keys: [track.camelot],
          reason: `Accent during ${track.name}`,
          at: (s) => ({ startSec: from + b * bar, durationSec: Math.min(s.analysis.endSec - s.analysis.startSec, 4 * bar) }),
        });
      }
    });
  }

  return events.sort((a, b) => a.startSec - b.startSec);
}

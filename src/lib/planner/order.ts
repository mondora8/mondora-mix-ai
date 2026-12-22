import { camelotDistance } from './camelot';

export interface Orderable {
  id: string;
  camelot: string;
  bpm: number;
  /** 0..1 relative to the loudest track in the set. */
  energy: number;
}

/** Start at 60 % of peak energy, crest at 80 % of the way through, then ease off. */
export function energyArc(position: number): number {
  if (position <= 0.8) return 0.6 + 0.4 * (position / 0.8);
  return 1 - 0.2 * ((position - 0.8) / 0.2);
}

export function transitionCost(from: Orderable, to: Orderable, position: number): number {
  const harmonic = camelotDistance(from.camelot, to.camelot) / 7;
  const ratio = to.bpm / from.bpm;
  // Half/double time counts as a match.
  const tempo = Math.min(...[0.5, 1, 2].map((m) => Math.abs(Math.log2(ratio * m))));
  const arc = Math.abs(to.energy - energyArc(position));
  const jump = Math.max(0, Math.abs(to.energy - from.energy) - 0.2);
  return 1.0 * harmonic + 4.0 * tempo + 1.2 * arc + 2.0 * jump;
}

/** Greedy nearest-neighbour ordering. */
export function autoOrder(tracks: Orderable[]): string[] {
  if (tracks.length < 2) return tracks.map((t) => t.id);
  const remaining = [...tracks];
  remaining.sort((a, b) => Math.abs(a.energy - energyArc(0)) - Math.abs(b.energy - energyArc(0)) || a.bpm - b.bpm);
  const order = [remaining.shift() as Orderable];
  while (remaining.length) {
    const current = order[order.length - 1];
    const position = order.length / (tracks.length - 1);
    let best = 0;
    for (let i = 1; i < remaining.length; i++) {
      if (transitionCost(current, remaining[i], position) < transitionCost(current, remaining[best], position)) best = i;
    }
    order.push(...remaining.splice(best, 1));
  }
  return order.map((t) => t.id);
}

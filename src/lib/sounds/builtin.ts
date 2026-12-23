import type { SoundType } from '../types';

/** Sounds that ship with the app, from public/sounds. Types are set by hand. */
export const BUILTIN_SOUNDS: { file: string; type: SoundType }[] = [
  { file: 'radio-intro.mp3', type: 'intro' },
  { file: 'rain.mp3', type: 'pad' },
  { file: 'dark-dist.mp3', type: 'pad' },
  { file: 'siren.mp3', type: 'siren' },
  { file: 'siren-hall.mp3', type: 'siren' },
  { file: 'kill-bill-siren.mp3', type: 'siren' },
  { file: 'kill-bill-siren-long.mp3', type: 'siren' },
  { file: 'air-horn.mp3', type: 'horn' },
  { file: 'two-horn.mp3', type: 'horn' },
  { file: 'reggae-horn.mp3', type: 'horn' },
  { file: 'dj-scratch.mp3', type: 'scratch' },
  { file: 'scratch-short.mp3', type: 'scratch' },
  { file: 'drop.mp3', type: 'shot' },
  { file: 'fx-sequence.mp3', type: 'shot' },
];

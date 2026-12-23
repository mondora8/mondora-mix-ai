'use client';

import { toast } from 'sonner';
import { create } from 'zustand';
import { ANALYSIS_RATE, channelsOf, computePeaks, decodeFile, toAnalysisSignal } from '@/lib/audio/context';
import type { AnalysisStage } from '@/lib/dsp/analyze';
import { areNearDuplicates } from '@/lib/dsp/key';
import { buildPlan, transitionKey } from '@/lib/planner/plan';
import { renderMix } from '@/lib/render/render';
import { BUILTIN_SOUNDS } from '@/lib/sounds/builtin';
import { placeSounds } from '@/lib/sounds/place';
import { deleteSound, loadSounds, saveSound } from '@/lib/sounds/storage';
import type {
  MixPlan,
  MixSettings,
  SoundAnalysis,
  SoundOverride,
  SoundType,
  TrackAnalysis,
  TransitionOverride,
} from '@/lib/types';
import { AnalysisPool, DspClient } from '@/workers/clients';

export const MAX_TRACKS = 20;
export const MAX_BYTES = 200 * 1024 * 1024;
export const MIN_SECONDS = 30;
export const ACCEPTED = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

export const MAX_SOUNDS = 40;
export const MAX_SOUND_BYTES = 50 * 1024 * 1024;
export const MAX_SOUND_SECONDS = 120;

export interface Sound {
  id: string;
  name: string;
  file: Blob;
  analysis: SoundAnalysis | null;
  typeOverride: SoundType | null;
  volumeDb: number;
  /** Ships with the app; never written to browser storage. */
  builtin?: boolean;
}

export interface Track {
  id: string;
  name: string;
  file: File;
  status: 'queued' | 'analyzing' | 'done' | 'error';
  stage: 'decoding' | AnalysisStage | null;
  progress: number;
  durationSec: number | null;
  peaks: number[] | null;
  analysis: TrackAnalysis | null;
  error: string | null;
}

export interface Rendered {
  url: string;
  wav: ArrayBuffer;
  sampleRate: number;
  durationSec: number;
  peaks: number[];
  trackCount: number;
  masterBpm: number;
  keyJourney: string[];
  signature: string;
}

interface State {
  tracks: Track[];
  settings: MixSettings;
  manualOrder: string[] | null;
  overrides: Record<string, TransitionOverride>;
  plan: MixPlan | null;
  sounds: Sound[];
  soundOverrides: Record<string, SoundOverride>;
  addSounds: (files: File[]) => void;
  removeSound: (id: string) => void;
  updateSound: (id: string, patch: { typeOverride?: SoundType; volumeDb?: number }) => void;
  setSoundEvent: (eventId: string, patch: SoundOverride) => void;
  renderStage: string | null;
  renderError: string | null;
  result: Rendered | null;
  init: () => void;
  addFiles: (files: File[]) => void;
  removeTrack: (id: string) => void;
  retryTrack: (id: string) => void;
  updateSettings: (patch: Partial<MixSettings>) => void;
  reorder: (order: string[]) => void;
  autoOrder: () => void;
  setTransition: (fromId: string, toId: string, patch: TransitionOverride) => void;
  applyPlanEdit: (json: string) => string | null;
  render: () => Promise<void>;
  download: () => Promise<void>;
}

let pool: AnalysisPool | null = null;
let dsp: DspClient | null = null;
let counter = 0;
/** Decode at most two files at once: each decoded track is ~100 MB. */
const decodeSlots = [Promise.resolve(), Promise.resolve()];
let nextSlot = 0;
let mp3Cache: { wav: ArrayBuffer; blob: Blob } | null = null;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const extension = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** Everything that affects the audio, so a stale render can be flagged. */
export const planSignature = (plan: MixPlan | null): string =>
  plan ? JSON.stringify([plan.mode, plan.tracks, plan.transitions, plan.fadeOutSec, plan.sounds.filter((s) => !s.muted)]) : '';

export const useMixStore = create<State>((set, get) => {
  const replan = () => {
    const { tracks, settings, manualOrder, overrides } = get();
    const ready = tracks.flatMap((t) => (t.analysis ? [{ id: t.id, name: t.name, analysis: t.analysis }] : []));
    const plan = buildPlan({ tracks: ready, settings, manualOrder, overrides });
    if (plan) {
      const { sounds, soundOverrides } = get();
      const usable = sounds.flatMap((s) =>
        s.analysis
          ? [{ id: s.id, name: s.name, type: s.typeOverride ?? s.analysis.type, volumeDb: s.volumeDb, analysis: s.analysis }]
          : [],
      );
      plan.sounds = placeSounds(plan, usable, settings.soundAmount, soundOverrides);
    }
    set({ plan });
  };

  const persist = (id: string) => {
    const s = get().sounds.find((x) => x.id === id);
    if (!s?.analysis || s.builtin) return;
    const { name, file, analysis, typeOverride, volumeDb } = s;
    void saveSound({ id, name, blob: file, analysis, typeOverride, volumeDb }).catch(() =>
      toast.warning(`“${name}” could not be saved in this browser`, { description: 'It works until you close the page.' }),
    );
  };

  let restored = false;
  const restore = async () => {
    if (restored) return;
    restored = true;
    try {
      const stored = await loadSounds();
      set((s) => ({
        sounds: [
          ...s.sounds.filter((x) => !stored.some((y) => y.id === x.id)),
          ...stored.map(({ blob, ...rest }) => ({ ...rest, file: blob })),
        ],
      }));
      replan();
    } catch {
      // Private browsing can block local storage; sounds then last for this visit only.
    }
  };

  let builtinsRequested = false;
  /** Fetched when the page loads, so nothing is requested later. */
  const loadBuiltins = async () => {
    if (builtinsRequested) return;
    builtinsRequested = true;
    const results = await Promise.all(
      BUILTIN_SOUNDS.map(async ({ file, type }) => {
        try {
          const response = await fetch(`/sounds/${file}`);
          if (!response.ok) return null;
          const blob = await response.blob();
          return { id: `builtin:${file}`, name: file, file: blob, analysis: null, typeOverride: type, volumeDb: 0, builtin: true };
        } catch {
          return null;
        }
      }),
    );
    const added: Sound[] = results.filter((s) => s !== null);
    if (added.length < BUILTIN_SOUNDS.length) toast.warning('Some built-in sounds could not be loaded. Reload to try again.');
    set((s) => ({ sounds: [...added, ...s.sounds] }));
    for (const s of added) await processSound(s.id);
  };

  const processSound = async (id: string) => {
    const sound = get().sounds.find((s) => s.id === id);
    if (!sound) return;
    const reject = (title: string, description: string) => {
      set((s) => ({ sounds: s.sounds.filter((x) => x.id !== id) }));
      toast.error(title, { description });
    };
    try {
      const buffer = await decodeFile(sound.file, sound.builtin);
      if (buffer.duration < 0.1 || buffer.duration > MAX_SOUND_SECONDS) {
        return reject(`“${sound.name}” was skipped`, `Sounds must be between 0.1 and ${MAX_SOUND_SECONDS} seconds long.`);
      }
      const analysis = await pool!.analyzeSound(await toAnalysisSignal(buffer), ANALYSIS_RATE, sound.name);
      if (analysis.rms < 1e-4) return reject(`“${sound.name}” is silent`, 'Nothing audible was found in it.');
      set((s) => ({ sounds: s.sounds.map((x) => (x.id === id ? { ...x, analysis } : x)) }));
      persist(id);
      replan();
    } catch {
      reject(`Could not read “${sound.name}”`, 'The file is corrupt or the codec is not supported. Try WAV or MP3.');
    }
  };

  const patch = (id: string, values: Partial<Track>) =>
    set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...values } : t)) }));
  const exists = (id: string) => get().tracks.some((t) => t.id === id);
  const drop = (id: string) => set((s) => ({ tracks: s.tracks.filter((t) => t.id !== id) }));

  const warnDuplicates = (id: string) => {
    const track = get().tracks.find((t) => t.id === id);
    if (!track?.analysis) return;
    for (const other of get().tracks) {
      if (other.id !== id && other.analysis && areNearDuplicates(track.analysis, other.analysis)) {
        toast.warning('Possible duplicate', { description: `“${track.name}” sounds the same as “${other.name}”.` });
        break;
      }
    }
  };

  const processTrack = async (id: string) => {
    const slot = nextSlot++ % decodeSlots.length;
    let release = () => {};
    const previous = decodeSlots[slot];
    decodeSlots[slot] = new Promise<void>((r) => (release = r));
    await previous;

    let analysing: Promise<TrackAnalysis>;
    try {
      const track = get().tracks.find((t) => t.id === id);
      if (!track) return;
      patch(id, { status: 'analyzing', stage: 'decoding', progress: 0.05, error: null });
      let buffer: AudioBuffer;
      try {
        buffer = await decodeFile(track.file);
      } catch {
        drop(id);
        toast.error(`Could not decode “${track.name}”`, {
          description: `The file is corrupt, or this browser does not support the ${extension(track.name).toUpperCase()} codec. Try converting it to MP3 or WAV.`,
        });
        return;
      }
      if (buffer.duration < MIN_SECONDS) {
        drop(id);
        toast.error(`“${track.name}” is too short`, {
          description: `Tracks need at least ${MIN_SECONDS} seconds; this one is ${buffer.duration.toFixed(1)} s.`,
        });
        return;
      }
      if (!exists(id)) return;
      patch(id, { durationSec: buffer.duration, peaks: computePeaks(channelsOf(buffer)), progress: 0.25 });
      const signal = await toAnalysisSignal(buffer);
      const progress: Record<AnalysisStage, number> = { onsets: 0.35, tempo: 0.5, key: 0.75, energy: 0.9 };
      analysing = pool!.analyze(signal, ANALYSIS_RATE, (stage) => patch(id, { stage, progress: progress[stage] }));
    } catch (error) {
      patch(id, { status: 'error', stage: null, error: message(error) });
      return;
    } finally {
      release();
    }

    try {
      const analysis = await analysing;
      if (!exists(id)) return;
      patch(id, { status: 'done', stage: null, progress: 1, analysis });
      replan();
      warnDuplicates(id);
    } catch (error) {
      patch(id, { status: 'error', stage: null, error: message(error) });
    }
  };

  return {
    tracks: [],
    settings: { masterBpm: null, crossfadeBeats: 8, sectionBars: 32, format: 'wav', maxMinutes: null, soundAmount: 'medium' },
    manualOrder: null,
    overrides: {},
    plan: null,
    renderStage: null,
    renderError: null,
    result: null,

    sounds: [],
    soundOverrides: {},

    init: () => {
      pool ??= new AnalysisPool();
      dsp ??= new DspClient();
      void restore();
      void loadBuiltins();
    },

    addSounds: (files) => {
      get().init();
      const added: Sound[] = [];
      for (const file of files) {
        if (!ACCEPTED.includes(extension(file.name))) {
          toast.error(`“${file.name}” was skipped`, { description: `Supported formats: ${ACCEPTED.join(', ')}.` });
        } else if (file.size > MAX_SOUND_BYTES) {
          toast.error(`“${file.name}” is too large`, { description: 'The limit is 50 MB per sound.' });
        } else if (get().sounds.some((s) => s.name === file.name && s.file.size === file.size)) {
          toast.info(`“${file.name}” is already in your sounds.`);
        } else if (get().sounds.filter((s) => !s.builtin).length + added.length >= MAX_SOUNDS) {
          toast.error(`“${file.name}” was skipped`, { description: `The library holds at most ${MAX_SOUNDS} sounds.` });
        } else {
          added.push({ id: crypto.randomUUID(), name: file.name, file, analysis: null, typeOverride: null, volumeDb: 0 });
        }
      }
      set((s) => ({ sounds: [...s.sounds, ...added] }));
      for (const s of added) void processSound(s.id);
    },
    removeSound: (id) => {
      set((s) => ({ sounds: s.sounds.filter((x) => x.id !== id) }));
      void deleteSound(id).catch(() => toast.warning('The sound could not be removed from browser storage.'));
      replan();
    },
    updateSound: (id, values) => {
      set((s) => ({ sounds: s.sounds.map((x) => (x.id === id ? { ...x, ...values } : x)) }));
      persist(id);
      replan();
    },
    setSoundEvent: (eventId, values) => {
      set((s) => ({ soundOverrides: { ...s.soundOverrides, [eventId]: { ...s.soundOverrides[eventId], ...values } } }));
      replan();
    },

    addFiles: (files) => {
      get().init();
      const added: Track[] = [];
      let overflow = 0;
      for (const file of files) {
        if (!ACCEPTED.includes(extension(file.name))) {
          toast.error(`“${file.name}” was skipped`, { description: `Supported formats: ${ACCEPTED.join(', ')}.` });
        } else if (file.size > MAX_BYTES) {
          toast.error(`“${file.name}” is too large`, { description: 'The limit is 200 MB per file.' });
        } else if (get().tracks.length + added.length >= MAX_TRACKS) {
          overflow++;
        } else {
          added.push({
            id: `t${++counter}`,
            name: file.name,
            file,
            status: 'queued',
            stage: null,
            progress: 0,
            durationSec: null,
            peaks: null,
            analysis: null,
            error: null,
          });
        }
      }
      if (overflow) toast.error(`${overflow} file(s) skipped`, { description: `A mix holds at most ${MAX_TRACKS} tracks.` });
      set((s) => ({ tracks: [...s.tracks, ...added], renderError: null }));
      for (const t of added) void processTrack(t.id);
    },

    removeTrack: (id) => {
      drop(id);
      set((s) => ({ manualOrder: s.manualOrder?.filter((x) => x !== id) ?? null }));
      replan();
    },
    retryTrack: (id) => void processTrack(id),
    updateSettings: (values) => {
      set((s) => ({ settings: { ...s.settings, ...values } }));
      replan();
    },
    reorder: (order) => {
      set({ manualOrder: order });
      replan();
    },
    autoOrder: () => {
      set({ manualOrder: null });
      replan();
    },
    setTransition: (fromId, toId, values) => {
      const key = transitionKey(fromId, toId);
      set((s) => ({ overrides: { ...s.overrides, [key]: { ...s.overrides[key], ...values } } }));
      replan();
    },

    applyPlanEdit: (json) => {
      const current = get().plan;
      if (!current) return 'There is no plan yet.';
      let edited: unknown;
      try {
        edited = JSON.parse(json);
      } catch (e) {
        return `Not valid JSON: ${message(e)}`;
      }
      const p = edited as Partial<MixPlan> | null;
      if (!p || !Array.isArray(p.tracks) || !Array.isArray(p.transitions)) return 'Keep the “tracks” and “transitions” arrays.';
      const order = p.tracks.map((t) => t?.trackId);
      const known = new Set(get().tracks.map((t) => t.id));
      if (order.some((id) => !known.has(id)) || new Set(order).size !== order.length) {
        return 'Each trackId must refer to an uploaded track, once.';
      }
      if (typeof p.masterBpm !== 'number' || p.masterBpm < 60 || p.masterBpm > 200) return 'masterBpm must be 60–200.';
      for (const t of p.transitions) {
        if (typeof t?.beats !== 'number' || t.beats < 4 || t.beats > 32) return 'Each transition needs beats from 4 to 32.';
      }
      // Only values that differ from the current plan become overrides.
      const overrides = { ...get().overrides };
      for (const t of p.transitions) {
        const old = current.transitions.find((c) => c.fromId === t.fromId && c.toId === t.toId);
        const key = transitionKey(t.fromId, t.toId);
        if (!old || old.beats !== t.beats) overrides[key] = { ...overrides[key], beats: t.beats };
        if (old && typeof t.bassSwap === 'boolean' && old.bassSwap !== t.bassSwap) {
          overrides[key] = { ...overrides[key], bassSwap: t.bassSwap };
        }
      }
      const orderChanged = order.join() !== current.tracks.map((t) => t.trackId).join();
      set((s) => ({
        overrides,
        manualOrder: orderChanged ? order : s.manualOrder,
        settings: p.masterBpm === current.masterBpm ? s.settings : { ...s.settings, masterBpm: p.masterBpm! },
      }));
      replan();
      return null;
    },

    render: async () => {
      const { plan, tracks } = get();
      if (!plan || get().renderStage) return;
      set({ renderStage: 'Preparing', renderError: null });
      try {
        get().init();
        const files = new Map(tracks.map((t) => [t.id, t.file]));
        const output = await renderMix(plan, {
          decode: async (id) => {
            const file = files.get(id);
            if (!file) throw new Error('A track was removed during rendering.');
            return decodeFile(file);
          },
          stretch: (channels, ratio, rate) => dsp!.stretch(channels, ratio, rate),
          decodeSound: async (id) => {
            const sound = get().sounds.find((s) => s.id === id);
            if (!sound) throw new Error('It was removed from the library.');
            return decodeFile(sound.file);
          },
          onStage: (renderStage) => set({ renderStage }),
        });
        output.warnings.forEach((w) => toast.warning(w));
        set({ renderStage: 'Encoding WAV' });
        const durationSec = output.channels[0].length / output.sampleRate;
        const peaks = computePeaks(output.channels, 900);
        const wav = await dsp!.wav(output.channels, output.sampleRate);
        const old = get().result;
        if (old) URL.revokeObjectURL(old.url);
        mp3Cache = null;
        set({
          result: {
            url: URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })),
            wav,
            sampleRate: output.sampleRate,
            durationSec,
            peaks,
            trackCount: plan.tracks.length,
            masterBpm: plan.masterBpm,
            keyJourney: plan.tracks.map((t) => t.camelot),
            signature: planSignature(plan),
          },
        });
      } catch (error) {
        const detail = message(error);
        set({
          renderError: /memory|allocation/i.test(detail)
            ? 'The browser ran out of memory. Lower the section length or set a mix duration cap, then render again.'
            : `${detail} You can adjust the plan and render again.`,
        });
      } finally {
        set({ renderStage: null });
      }
    },

    download: async () => {
      const { result, settings } = get();
      if (!result) return;
      try {
        let blob: Blob;
        if (settings.format === 'mp3') {
          if (mp3Cache?.wav !== result.wav) {
            set({ renderStage: 'Encoding MP3' });
            const chunks = await dsp!.mp3(result.wav, result.sampleRate);
            mp3Cache = { wav: result.wav, blob: new Blob(chunks as BlobPart[], { type: 'audio/mpeg' }) };
          }
          blob = mp3Cache.blob;
        } else blob = new Blob([result.wav], { type: 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        anchor.download = `mondo-mix-${stamp}.${settings.format}`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        // Revoking synchronously can cancel the download in some browsers.
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (error) {
        set({ renderError: `Export failed: ${message(error)}. Try the WAV format.` });
      } finally {
        set({ renderStage: null });
      }
    },
  };
});

import { SAMPLE_RATE, channelsOf, createOffline, startRendering } from '../audio/context';
import type { MixPlan, PlanTrack, PlanTransition } from '../types';
import { CEILING, SHAPER_RANGE, equalPowerCurve, normalizationGain, softClipCurve, truePeak } from './curves';

export interface RenderDeps {
  decode: (trackId: string) => Promise<AudioBuffer>;
  stretch: (channels: Float32Array[], ratio: number, sampleRate: number) => Promise<Float32Array[]>;
  onStage: (label: string) => void;
}

export interface RenderResult {
  channels: Float32Array[];
  sampleRate: number;
  warnings: string[];
}

interface Prepared {
  track: PlanTrack;
  buffer: AudioBuffer;
  rate: number;
  gain: number;
}

const BASS_HZ = 200;
/** A Butterworth response; Web Audio expresses low/high-pass Q in dB. */
const Q_DB = -3.01;
const LATENCY_PAD = 4096;

function sliceStereo(source: AudioBuffer, start: number, length: number): Float32Array[] {
  return [0, 1].map((c) => {
    const data = source.getChannelData(Math.min(c, source.numberOfChannels - 1));
    const out = new Float32Array(length);
    const from = Math.round(start * source.sampleRate);
    out.set(data.subarray(from, Math.min(data.length, from + length)));
    return out;
  });
}

async function prepare(track: PlanTrack, index: number, count: number, deps: RenderDeps, warnings: string[]): Promise<Prepared> {
  const label = `${index + 1}/${count}`;
  deps.onStage(`Decoding ${label}`);
  const source = await deps.decode(track.trackId);
  const sr = source.sampleRate;
  const wanted = track.sourceEndSec - track.sourceStartSec;
  // A little extra so resampling and stretching never run out of material.
  const length = Math.round((wanted + 0.25) * sr);
  let channels = sliceStereo(source, track.sourceStartSec, length);
  const gain = normalizationGain(channels.map((c) => c.subarray(0, Math.round(wanted * sr))));
  let rate = track.tempoRatio;

  if (track.stretch === 'wsola') {
    deps.onStage(`Time-stretching ${label}`);
    try {
      // The worker takes ownership, so hand it a copy and keep ours for the fallback.
      channels = await deps.stretch(channels.map((c) => c.slice()), track.tempoRatio, sr);
      rate = 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`Time-stretch failed for “${track.name}” (${reason}); changed playback speed instead.`);
    }
  }

  const buffer = createOffline(2, 1, sr).createBuffer(2, channels[0].length, sr);
  channels.forEach((data, c) => buffer.getChannelData(c).set(data));
  return { track, buffer, rate, gain };
}

interface Chain {
  input: AudioNode;
}

function masterChain(ctx: OfflineAudioContext, compress: boolean, makeup: number): Chain {
  const scale = ctx.createGain();
  scale.gain.value = 1 / SHAPER_RANGE;
  const shaper = ctx.createWaveShaper();
  shaper.curve = softClipCurve() as Float32Array<ArrayBuffer>;
  shaper.oversample = '4x';
  scale.connect(shaper).connect(ctx.destination);
  if (!compress) return { input: scale };
  const compressor = limiter(ctx);
  const trim = ctx.createGain();
  trim.gain.value = 1 / makeup;
  compressor.connect(trim).connect(scale);
  return { input: compressor };
}

function limiter(ctx: OfflineAudioContext): DynamicsCompressorNode {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = -6;
  c.ratio.value = 12;
  c.knee.value = 0;
  c.attack.value = 0.003;
  c.release.value = 0.2;
  return c;
}

/**
 * DynamicsCompressorNode adds automatic make-up gain and a look-ahead delay that
 * differ between browsers, so measure both and undo them.
 */
async function calibrate(compress: boolean): Promise<{ makeup: number; latency: number }> {
  let makeup = 1;
  if (compress) {
    const ctx = createOffline(1, SAMPLE_RATE / 2, SAMPLE_RATE);
    const osc = ctx.createOscillator();
    const level = ctx.createGain();
    level.gain.value = 0.1;
    osc.frequency.value = 1000;
    osc.connect(level).connect(limiter(ctx)).connect(ctx.destination);
    osc.start();
    const out = (await startRendering(ctx)).getChannelData(0);
    let sum = 0;
    for (let i = out.length / 2; i < out.length; i++) sum += out[i] * out[i];
    const measured = Math.sqrt(sum / (out.length / 2)) / (0.1 / Math.SQRT2);
    if (measured > 0.5 && measured < 4) makeup = measured;
  }
  const at = 1000;
  const ctx = createOffline(2, 8192, SAMPLE_RATE);
  const impulse = ctx.createBuffer(2, 1, SAMPLE_RATE);
  impulse.getChannelData(0)[0] = 0.25;
  impulse.getChannelData(1)[0] = 0.25;
  const source = ctx.createBufferSource();
  source.buffer = impulse;
  source.connect(masterChain(ctx, compress, makeup).input);
  source.start(at / SAMPLE_RATE);
  const out = (await startRendering(ctx)).getChannelData(0);
  let peak = at;
  for (let i = 0; i < out.length; i++) if (Math.abs(out[i]) > Math.abs(out[peak])) peak = i;
  return { makeup, latency: Math.max(0, Math.min(LATENCY_PAD, peak - at)) };
}

function bassFilter(
  ctx: OfflineAudioContext,
  type: 'highpass' | 'lowpass',
  transition: PlanTransition,
  beatSec: number,
): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = Q_DB;
  const mid = transition.startSec + transition.durationSec / 2;
  const ramp = Math.min(beatSec, transition.durationSec / 4);
  if (type === 'highpass') {
    // Incoming track: no bass for the first half, then open up.
    filter.frequency.setValueAtTime(BASS_HZ, 0);
    filter.frequency.setValueAtTime(BASS_HZ, mid - ramp / 2);
    filter.frequency.exponentialRampToValueAtTime(10, mid + ramp / 2);
  } else {
    // Outgoing track: roll down to a low-pass through the second half.
    const nyquist = ctx.sampleRate / 2;
    filter.frequency.setValueAtTime(nyquist, 0);
    filter.frequency.setValueAtTime(nyquist, mid - ramp / 2);
    filter.frequency.exponentialRampToValueAtTime(BASS_HZ, mid + ramp);
  }
  return filter;
}

/** Harmonically matched pairs keep both basslines, with a small lift on the newcomer. */
function lowBoost(ctx: OfflineAudioContext, transition: PlanTransition): BiquadFilterNode {
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'lowshelf';
  shelf.frequency.value = BASS_HZ;
  const end = transition.startSec + transition.durationSec;
  shelf.gain.setValueAtTime(2, 0);
  shelf.gain.setValueAtTime(2, transition.startSec + transition.durationSec / 2);
  shelf.gain.linearRampToValueAtTime(0, end);
  return shelf;
}

export async function renderMix(plan: MixPlan, deps: RenderDeps): Promise<RenderResult> {
  if (!plan.tracks.length) throw new Error('The mix plan is empty.');
  const warnings: string[] = [];
  const prepared: Prepared[] = [];
  for (let i = 0; i < plan.tracks.length; i++) {
    prepared.push(await prepare(plan.tracks[i], i, plan.tracks.length, deps, warnings));
  }

  deps.onStage('Rendering mix');
  const compress = plan.mode === 'mix';
  const { makeup, latency } = await calibrate(compress);
  const length = Math.round(plan.totalDurationSec * SAMPLE_RATE);
  const ctx = createOffline(2, length + LATENCY_PAD, SAMPLE_RATE);
  const master = masterChain(ctx, compress, makeup);
  const beatSec = 60 / plan.masterBpm;
  const fadeIn = equalPowerCurve('in');
  const fadeOut = equalPowerCurve('out');

  prepared.forEach(({ track, buffer, rate, gain }, i) => {
    const incoming = i > 0 ? plan.transitions[i - 1] : undefined;
    const outgoing = plan.transitions[i];
    const start = track.startSec;
    const end = start + track.durationSec;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;

    const level = ctx.createGain();
    level.gain.value = gain;
    let node: AudioNode = source.connect(level);

    if (incoming) {
      node = node.connect(incoming.bassSwap ? bassFilter(ctx, 'highpass', incoming, beatSec) : lowBoost(ctx, incoming));
    }
    if (outgoing?.bassSwap) node = node.connect(bassFilter(ctx, 'lowpass', outgoing, beatSec));

    const inGain = ctx.createGain();
    const outGain = ctx.createGain();
    if (incoming) {
      inGain.gain.value = 0;
      inGain.gain.setValueCurveAtTime(fadeIn as Float32Array<ArrayBuffer>, incoming.startSec, incoming.durationSec);
    } else {
      inGain.gain.setValueAtTime(0, start);
      inGain.gain.linearRampToValueAtTime(1, start + 0.01);
    }
    if (outgoing) {
      outGain.gain.setValueCurveAtTime(fadeOut as Float32Array<ArrayBuffer>, outgoing.startSec, outgoing.durationSec);
    } else {
      outGain.gain.setValueAtTime(1, Math.max(start + 0.01, end - plan.fadeOutSec));
      outGain.gain.linearRampToValueAtTime(0, end);
    }
    node.connect(inGain).connect(outGain).connect(master.input);
    source.start(start);
    source.stop(end);
  });

  const rendered = await startRendering(ctx);
  deps.onStage('Finalising');
  const channels = channelsOf(rendered).map((c) => c.slice(latency, latency + length));
  const peak = Math.max(...channels.map(truePeak));
  if (peak > CEILING) {
    const k = CEILING / peak;
    for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
  }
  return { channels, sampleRate: SAMPLE_RATE, warnings };
}

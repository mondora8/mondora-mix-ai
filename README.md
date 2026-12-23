# Mondo Mix AI

Upload songs, get one beat-matched, key-aware DJ mix. Everything runs in the browser: no server, no API keys, no uploads.

## Run

```bash
npm install
npm run dev          # development, http://localhost:3000
npm run build        # static site in ./out
npm start            # serve ./out locally
```

Deploy `out/` to any static host. On Vercel, import the folder as a Next.js project; no environment variables are needed.

## Check

```bash
npm run typecheck
npm test             # DSP and planner unit tests
npm run build && npm run test:e2e   # full pipeline in headless Chromium
```

The end-to-end run generates its own synthetic songs. It needs a Playwright Chromium (`npx playwright install chromium`).

## How it works

| Stage | Where |
| --- | --- |
| Decode, resample to 22.05 kHz | `src/lib/audio` |
| Onsets, tempo, beat grid, key, energy (Web Worker) | `src/lib/dsp`, `src/workers` |
| Section choice, ordering, mix plan | `src/lib/planner` |
| Time-stretch, crossfades, bass swap, limiter | `src/lib/render` |
| Sound classification, placement, storage | `src/lib/sounds` |
| WAV / MP3 export | `src/lib/export` |

## Sounds

The files in `public/sounds` ship with the app and are listed with their types in `src/lib/sounds/builtin.ts`. Make sure you have the right to distribute anything added there.

Add risers, impacts, sweeps, loops, pads or one-shots under **My sounds**. Each is classified from its file name, or from the audio if the name says nothing, and you can change the type. They are placed on the mix's bar grid:

| Sound | Where it goes |
| --- | --- |
| Riser, siren | ends where the next song takes over |
| Horn | on that first beat |
| Scratch | the bar just before it |
| Intro | opens the mix |
| Impact | on that first beat |
| Sweep | over transitions with a key or tempo clash |
| Loop | under quieter songs, stretched to the mix tempo |
| Pad | the opening |
| One-shot | accents during a song |

Pitched sounds are only used where their key fits. **Added sounds** in Settings sets how many are used. On the timeline each one can be moved, swapped, muted or turned down. Sounds are stored in the browser (IndexedDB), not on a server.

## Design decisions

- **Key detection uses its own 8192-point FFT.** The 1024-point onset STFT has 21 Hz bins, too coarse to separate semitones.
- **Tracks are re-decoded at render time** instead of being kept in memory (a decoded 5-minute song is about 100 MB).
- **One offline render** with an indeterminate progress bar and stage labels.
- **The compressor's automatic make-up gain and look-ahead delay are measured and removed**, so the output matches the plan's length.
- **Bass swap:** the incoming track is high-passed for the first half; the outgoing track is low-passed for the second half. This leaves the outgoing bass under the incoming one while it fades. For a strict one-bassline swap, change the outgoing filter in `bassFilter` (`src/lib/render/render.ts`) to a high-pass.

## Limits

- Tempo is assumed to be constant within a track. Live recordings that drift will align less well.
- Loudness is normalised to -14 dBFS RMS before the limiter; very percussive material ends up a little quieter.
- Codec support is the browser's. Safari may not decode OGG or FLAC; such files are rejected with a message.
- MP3 export uses `@breezystack/lamejs` (LGPL).

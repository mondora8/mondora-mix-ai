// Full pipeline in headless Chromium against the static export (`npm run build` first).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { db, readWav, stats } from './inspect.mjs';

const here = import.meta.dirname;
const fixtures = join(here, 'fixtures');
const output = join(here, 'output');
mkdirSync(output, { recursive: true });
if (!existsSync(join(fixtures, 'fx-loop.wav'))) {
  const made = spawnSync('node', ['--experimental-strip-types', join(here, 'fixtures.mjs')], { stdio: 'inherit' });
  assert.equal(made.status, 0, 'fixture generation failed');
}
const file = (name) => join(fixtures, name);
const port = 4173;
const server = spawn('node', [join(here, '../scripts/serve.mjs')], { env: { ...process.env, PORT: String(port) } });
await new Promise((r) => server.stdout.once('data', r));

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  const lateRequests = [];
  let loaded = false;
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  context.on('request', (r) => loaded && !/^(blob|data):/.test(r.url()) && lateRequests.push(r.url()));

  await page.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  loaded = true;

  await page.waitForFunction(() => document.querySelectorAll('[data-builtin] [role=combobox]').length === 14, null, { timeout: 60000 });
  console.log('✓ 14 built-in sounds load with the page');
  const setAmount = async (name) => {
    await page.getByRole('combobox', { name: 'Added sounds' }).click();
    await page.getByRole('option', { name }).click();
  };

  const upload = (...names) => page.getByTestId('file-input').setInputFiles(names.map(file));
  const step = (text) => console.log(`✓ ${text}`);

  // 1. single track: trim + normalise only
  await upload('alpha-124-8A.mp3');
  await page.getByTestId('camelot').waitFor();
  await setAmount('Off');
  assert.match(await page.getByTestId('plan-summary').innerText(), /Single track/);
  await page.getByRole('button', { name: 'Render track' }).click();
  await page.getByTestId('result').waitFor({ timeout: 120000 });
  step('single track renders without mixing');

  // 2. batch with bad files and a duplicate
  let t0 = Date.now();
  await upload('bravo-126-9A.mp3', 'corrupt.mp3', 'charlie-128-8B.mp3', 'too-short.mp3', 'delta-108-3A.mp3', 'alpha-copy.mp3');
  await page.getByText('Could not decode “corrupt.mp3”').waitFor();
  await page.getByText('“too-short.mp3” is too short').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=camelot]').length === 5, null, { timeout: 120000 });
  console.log(`  analysis of 4 new tracks: ${Date.now() - t0} ms`);
  await page.getByText('Possible duplicate').first().waitFor();
  assert.equal(await page.getByTestId('track-card').count(), 5);
  const cards = await page.getByTestId('track-card').evaluateAll((els) =>
    els.map((e) => [e.querySelector('h3').textContent, e.querySelector('[data-testid=bpm]').textContent, e.querySelector('[data-testid=camelot]').textContent]),
  );
  console.table(cards);
  for (const [name, bpm, camelot] of cards) {
    const expected = name.match(/-(\d+)-(\d+[AB])/);
    if (!expected) continue;
    assert.equal(bpm, `${expected[1]} BPM`, name);
    assert.equal(camelot, expected[2], name);
  }
  step('corrupt/short files rejected individually, duplicate flagged, BPM and key correct');

  await page.getByRole('button', { name: 'Remove alpha-copy.mp3' }).click();
  assert.equal(await page.getByTestId('timeline-block').count(), 4);

  // 3. plan editing
  const planJson = async () => {
    await page.getByRole('button', { name: 'Edit JSON' }).click();
    const value = await page.getByLabel('Mix plan JSON').inputValue();
    await page.getByRole('button', { name: 'Cancel' }).click();
    return JSON.parse(value);
  };
  const auto = await planJson();
  assert.equal(await page.getByTestId('crossfade-region').count(), 3);

  const order = () => page.getByTestId('timeline-block').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').split(': ')[1].split(',')[0]));
  const before = await order();
  await page.getByTestId('timeline-block').first().focus();
  for (const key of ['Space', 'ArrowRight', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  const after = await order();
  assert.equal(after[1], before[0], `keyboard reorder: ${before} -> ${after}`);
  const first = await page.getByTestId('timeline-block').first().boundingBox();
  const third = await page.getByTestId('timeline-block').nth(2).boundingBox();
  await page.mouse.move(first.x + 30, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width / 2, third.y + 10, { steps: 15 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.notDeepEqual(await order(), after, 'mouse drag did not reorder');
  await page.getByRole('button', { name: 'Auto order' }).click();
  assert.deepEqual(await order(), before);
  step('keyboard and mouse reordering, then back to auto order');

  await page.getByRole('combobox', { name: /^Crossfade length/ }).first().click();
  await page.getByRole('option', { name: '24 beats' }).click();
  const edited = await planJson();
  assert.equal(edited.transitions[0].beats, 24);
  assert.ok(edited.totalDurationSec < auto.totalDurationSec + 1e-6 || auto.transitions[0].beats > 24);
  for (const t of edited.transitions) {
    const beat = 60 / edited.masterBpm;
    assert.ok(Math.abs(t.startSec / beat - Math.round(t.startSec / beat)) < 1e-6, 'crossfade not on a beat');
    assert.equal(t.beats % 4, 0);
  }
  assert.ok(edited.tracks.some((t) => t.stretch === 'wsola'), 'expected a time-stretched track');
  step('per-transition override; every crossfade is beat-quantised');

  // 4. render + WAV
  t0 = Date.now();
  await page.getByRole('button', { name: 'Render mix' }).click();
  await page.getByText(/The plan has changed/).waitFor({ state: 'hidden', timeout: 180000 });
  await page.getByRole('button', { name: 'Download WAV' }).waitFor({ timeout: 180000 });
  await page.waitForFunction(() => document.querySelector('[data-testid=key-journey]')?.textContent.includes('→'), null, { timeout: 180000 });
  console.log(`  render: ${Date.now() - t0} ms; key journey ${await page.getByTestId('key-journey').innerText()}`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download WAV' }).click()]);
  assert.match(download.suggestedFilename(), /^mondo-mix-.*\.wav$/);
  const wavPath = join(output, 'mix.wav');
  await download.saveAs(wavPath);
  const { info, left, right, duration } = readWav(wavPath);
  assert.deepEqual([info.riff, info.wave, info.format, info.channels, info.sampleRate, info.bits], ['RIFF', 'WAVE', 1, 2, 44100, 16]);
  assert.equal(info.riffSize, info.fileSize - 8);
  assert.equal(info.dataSize, info.fileSize - 44);
  assert.ok(Math.abs(duration - edited.totalDurationSec) < 0.01, `duration ${duration} vs plan ${edited.totalDurationSec}`);
  const audioDuration = await page.locator('audio').evaluate((a) => a.duration);
  assert.ok(Math.abs(audioDuration - duration) < 0.05);
  step(`WAV header valid, ${duration.toFixed(2)} s matches plan and preview`);

  const sr = info.sampleRate;
  const whole = stats(left, 0, left.length);
  console.log(`  peak ${db(Math.max(whole.peak, stats(right, 0, right.length).peak)).toFixed(2)} dBFS, rms ${db(whole.rms).toFixed(1)} dBFS`);
  assert.ok(whole.peak <= 0.892);
  // Steady state inside each track, away from any fade, as the click baseline.
  const solo = stats(left, Math.round((edited.transitions[0].startSec - 8) * sr), Math.round(edited.transitions[0].startSec * sr));
  for (const t of edited.transitions) {
    for (const [label, at] of [['start', t.startSec], ['mid', t.startSec + t.durationSec / 2], ['end', t.startSec + t.durationSec]]) {
      const near = stats(left, Math.round((at - 0.05) * sr), Math.round((at + 0.05) * sr));
      assert.ok(near.jump <= Math.max(solo.jump * 1.5, 0.2), `click at ${label} of crossfade ${at.toFixed(2)}s: ${near.jump} vs ${solo.jump}`);
    }
    const region = stats(left, Math.round(t.startSec * sr), Math.round((t.startSec + t.durationSec) * sr));
    console.log(`  crossfade @${t.startSec.toFixed(1)}s ${t.beats} beats swap=${t.bassSwap}: rms ${db(region.rms).toFixed(1)} dBFS, max 2nd diff ${region.jump.toFixed(3)} (solo ${solo.jump.toFixed(3)})`);
  }
  for (let s = 1; s < duration - 6; s++) {
    assert.ok(db(stats(left, s * sr, (s + 1) * sr).rms) > -26, `gap or level drop at ${s}s`);
  }
  step('no clipping, clicks or dropouts');

  await page.screenshot({ path: join(output, 'app.png'), fullPage: true });

  // 5. MP3 export
  await page.getByRole('combobox', { name: 'Output format' }).click();
  await page.getByRole('option', { name: 'MP3 (320 kbps)' }).click();
  const [mp3] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.getByRole('button', { name: 'Download MP3' }).click()]);
  const mp3Path = join(output, 'mix.mp3');
  await mp3.saveAs(mp3Path);
  await page.getByRole('button', { name: 'Remove bravo-126-9A.mp3' }).waitFor();
  step('MP3 downloads');

  const mp3Seconds = await page.evaluate(async (bytes) => {
    const ctx = new OfflineAudioContext(2, 1, 44100);
    return (await ctx.decodeAudioData(new Uint8Array(bytes).buffer)).duration;
  }, [...readFileSync(mp3Path)]);
  assert.ok(Math.abs(mp3Seconds - duration) < 0.15, `MP3 length ${mp3Seconds}`);
  step('MP3 decodes to the same length');

  // 6. drag-and-drop, WAV input, beatless audio
  const transfer = await page.evaluateHandle((bytes) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'noise.wav', { type: 'audio/wav' }));
    return dt;
  }, [...readFileSync(file('noise.wav'))]);
  await page.getByRole('button', { name: /Add audio files/ }).dispatchEvent('drop', { dataTransfer: transfer });
  await page.getByText('estimated', { exact: true }).waitFor();
  step('dropped WAV analysed; beatless audio labelled "estimated" 120 BPM');

  // 7. apply a JSON edit, then cap the length
  await page.getByRole('button', { name: 'Edit JSON' }).click();
  const box = page.getByLabel('Mix plan JSON');
  const draft = JSON.parse(await box.inputValue());
  await box.fill('{ nope');
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByText(/Not valid JSON/).waitFor();
  draft.tracks.reverse();
  draft.masterBpm = 122;
  await box.fill(JSON.stringify(draft));
  await page.getByRole('button', { name: 'Apply' }).click();
  const applied = await planJson();
  assert.equal(applied.masterBpm, 122);
  assert.deepEqual(applied.tracks.map((t) => t.trackId), draft.tracks.map((t) => t.trackId));
  await page.getByText(/The plan has changed/).waitFor();
  await page.getByLabel('Max length (minutes)').fill('2');
  await page.getByLabel('Max length (minutes)').press('Enter');
  assert.ok((await planJson()).totalDurationSec <= 120);
  await page.getByText(/left out to stay within 2 minutes/).waitFor();
  step('JSON edit applied, stale render flagged, duration cap respected');

  // 8. the user's own sounds: detected, placed, edited, rendered, remembered
  await page.getByLabel('Max length (minutes)').fill('');
  await page.getByLabel('Max length (minutes)').press('Enter');
  await page.getByRole('button', { name: 'Render mix' }).click();
  await page.getByText(/The plan has changed/).waitFor({ state: 'hidden', timeout: 180000 });
  const saveWav = async (name) => {
    await page.getByRole('combobox', { name: 'Output format' }).click();
    await page.getByRole('option', { name: 'WAV (16-bit)' }).click();
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download WAV' }).click()]);
    await d.saveAs(join(output, name));
    return readWav(join(output, name));
  };
  const dry = await saveWav('dry.wav');
  await setAmount('Medium');
  const builtin = (await planJson()).sounds;
  console.log('  built-ins placed:', builtin.map((e) => `${e.name}@${e.startSec.toFixed(0)}`).join(' '));
  for (const type of ['intro', 'siren', 'horn', 'scratch']) assert.ok(builtin.some((e) => e.type === type), `no ${type}`);
  await page.getByRole('button', { name: 'Render mix' }).click();
  await page.getByText(/The plan has changed/).waitFor({ state: 'hidden', timeout: 180000 });
  const dj = await saveWav('builtin.wav');
  assert.ok(stats(dj.left, 0, dj.left.length).peak <= 0.892, 'clipping with built-in sounds');
  assert.ok(dj.left.some((v, i) => Math.abs(v - dry.left[i]) > 0.05), 'built-in sounds inaudible');
  step('built-in sounds are placed and rendered without clipping');
  // Take the built-ins out so the next steps measure the user's sounds alone.
  while (await page.locator('[data-builtin]').count()) await page.locator('[data-builtin] button[aria-label^="Delete"]').first().click();
  const kinds = ['riser', 'impact', 'sweep', 'loop', 'pad'];
  await page.getByTestId('sound-input').setInputFiles(kinds.map((k) => file(`fx-${k}.wav`)));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=sound] button[role=combobox]').length === 5);
  await page.getByTestId('sound-event').first().waitFor();
  const placed = (await planJson()).sounds;
  console.log('  placed:', placed.map((e) => `${e.type}@${e.startSec.toFixed(1)}`).join(' '));
  assert.ok(placed.some((e) => e.type === 'riser') && placed.some((e) => e.type === 'impact'));
  assert.ok(placed.some((e) => e.type === 'loop' && e.stretch === 'wsola'), 'expected a stretched loop');
  assert.equal(await page.getByTestId('sound-marker').count(), placed.length);
  await page.getByText(/The plan has changed/).waitFor();
  await page.getByRole('button', { name: 'Render mix' }).click();
  await page.getByText(/The plan has changed/).waitFor({ state: 'hidden', timeout: 180000 });
  const wet = await saveWav('sounds.wav');
  assert.equal(wet.left.length, dry.left.length);
  for (const e of placed.filter((x) => x.type === 'impact' || x.type === 'riser')) {
    const at = Math.round((e.type === 'riser' ? e.startSec + e.durationSec - 0.5 : e.startSec) * 44100);
    let diff = 0;
    for (let i = at; i < at + 22050; i++) diff += (wet.left[i] - dry.left[i]) ** 2;
    assert.ok(Math.sqrt(diff / 22050) > 0.01, `${e.type} at ${e.startSec} is inaudible`);
  }
  assert.ok(stats(wet.left, 0, wet.left.length).peak <= 0.892, 'clipping with sounds');
  step('sounds placed automatically and audible in the render, no clipping');

  const marker = page.getByTestId('sound-marker').nth(1);
  const startOf = async () => (await planJson()).sounds;
  const id = (await startOf())[1].id;
  const was = (await startOf()).find((e) => e.id === id).startSec;
  await marker.focus();
  await page.keyboard.press('ArrowRight');
  const bar = 240 / (await planJson()).masterBpm;
  assert.ok(Math.abs((await startOf()).find((e) => e.id === id).startSec - was - bar) < 1e-6);
  await page.getByRole('button', { name: /^Mute / }).first().click();
  assert.ok((await startOf()).some((e) => e.muted));
  step('a sound can be moved by a bar and muted');

  await page.screenshot({ path: join(output, 'sounds.png'), fullPage: true });

  loaded = false;
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=sound]:not([data-builtin]) [role=combobox]').length === 5);
  await page.waitForFunction(() => document.querySelectorAll('[data-builtin] [role=combobox]').length === 14);
  await page.waitForTimeout(500);
  loaded = true;
  await page.getByRole('button', { name: 'Delete sound fx-pad.wav' }).click();
  assert.equal(await page.locator('[data-testid=sound]:not([data-builtin])').count(), 4);
  step('sounds are still there after a reload, and can be deleted');
  await upload('alpha-124-8A.mp3', 'bravo-126-9A.mp3');
  await page.getByTestId('sound-event').first().waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px on a phone`);
  await page.screenshot({ path: join(output, 'phone.png') });
  step('no horizontal overflow at phone width');

  assert.deepEqual(lateRequests, [], 'network requests after load');
  assert.deepEqual(problems, [], 'console errors or warnings');
  step('no network requests after load, no console errors or warnings');
} finally {
  await browser.close();
  server.kill();
}

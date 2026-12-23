#!/usr/bin/env node
/**
 * Regression check for the BS.1770 worklet tap in `src/audio/loudnessTap.ts`.
 *
 * `check:enhancer` already proves the loudness MATH is right — it drives
 * `loudness.ts` against the EBU Tech 3341 tones under plain node. What it
 * cannot prove is that the number ever arrives: the tap does its filtering
 * inside an AudioWorklet, and a worklet whose output reaches nothing is not
 * guaranteed to be scheduled at all. The app connects the tap's output to
 * the limiter purely to keep it in the pulled graph, and that mitigation
 * shipped unverified in 1.4.13.
 *
 * The failure it guards is silent by construction. If the worklet is never
 * pulled, no quarters arrive, integrated loudness stays -Infinity, track
 * memory records no loudness, and level matching does nothing at all —
 * forever, with nothing logged and nothing to notice.
 *
 * So this reproduces the app's graph SHAPE, renders a known tone through it,
 * and asserts the tap agrees with `measureIntegratedLufs` on the same audio.
 * That compares the worklet path against the already-verified reference
 * rather than against a number typed in here.
 *
 * Unlike check-enhancer this needs a renderer: AudioContext and AudioWorklet
 * do not exist under node. It uses an OfflineAudioContext rather than a live
 * one — deterministic, faster than real time, and it does not care whether
 * the machine running it has an output device or an autoplay policy. Offline
 * rendering pulls strictly from the destination, so it is a stricter test of
 * "is this node scheduled" than real time would be.
 *
 * The page runs under the app's own Content-Security-Policy, read out of
 * index.html. Both taps load their processors from blob: URLs, and from
 * 1.4.13 to 1.4.30 the app's `script-src 'self'` refused them. Every case
 * here passed on a page with no policy at all, while the shipped app never
 * measured the loudness or tempo of a single track.
 *
 *   npm run check:loudness-tap
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const electronBin = join(
  repoRoot,
  'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
);
const esbuild = join(repoRoot, 'node_modules/.bin/esbuild');

const work = mkdtempSync(join(tmpdir(), 'av-loudness-tap-'));

/** Re-export both halves so the page can compare the worklet path against
 *  the reference implementation it is supposed to agree with. */
writeFileSync(
  join(work, 'entry.ts'),
  `export { createLoudnessTap } from ${JSON.stringify(join(repoRoot, 'src/audio/loudnessTap'))};\n` +
    `export { createOnsetTap } from ${JSON.stringify(join(repoRoot, 'src/audio/onsetTap'))};\n` +
    `export { measureIntegratedLufs } from ${JSON.stringify(join(repoRoot, 'src/audio/loudness'))};\n` +
    `export { createTransitionStage, scheduleSeam, setKill, scheduleKillReturn, echoPadDown, filterPadDown, resetSeam } from ${JSON.stringify(join(repoRoot, 'src/dj/seam'))};\n` +
    `export { planSeam, plannedLaneValues } from ${JSON.stringify(join(repoRoot, 'src/dj/transitions'))};\n`,
  'utf-8',
);

execFileSync(
  esbuild,
  [
    join(work, 'entry.ts'),
    '--bundle',
    '--format=esm',
    '--platform=browser',
    `--outfile=${join(work, 'tap.js')}`,
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);

/** Read from the app's page rather than restated here, so a change to the
 *  policy that blocks the worklets fails this check instead of shipping. */
const APP_CSP = readFileSync(join(repoRoot, 'index.html'), 'utf-8').match(
  /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/,
)?.[1];
if (!APP_CSP) {
  console.error('index.html has no Content-Security-Policy meta tag to run under');
  process.exit(1);
}

// The script is a file, not inline: the app's policy refuses inline scripts.
writeFileSync(
  join(work, 'probe.html'),
  `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${APP_CSP}">
<body><script type="module" src="./probe.js"></script></body>`,
  'utf-8',
);

/**
 * The page's script. Builds the app's graph shape around the tap, renders a
 * tone through it, and reports what the worklet measured.
 */
writeFileSync(
  join(work, 'probe.js'),
  `import { createLoudnessTap, createOnsetTap, measureIntegratedLufs, createTransitionStage, scheduleSeam, planSeam, plannedLaneValues, setKill, scheduleKillReturn, echoPadDown, filterPadDown, resetSeam } from './tap.js';

/** EBU Tech 3341 states its tones by peak amplitude, not RMS — same helper
 *  as check-enhancer, so the two checks are describing the same signal. */
function sine(seconds, dbfsPeak, rate, hz = 1000) {
  const amp = Math.pow(10, dbfsPeak / 20);
  const n = Math.round(seconds * rate);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return ch;
}

/** Wait for the worklet's port messages to drain. Offline rendering resolves
 *  when the AUDIO is done; the quarters it posted are still crossing to the
 *  main thread behind it. */
async function settle(meter) {
  let last = -Infinity;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const now = meter.integratedLufs();
    if (Number.isFinite(now) && now === last) return now;
    last = now;
  }
  return last;
}

/**
 * @param connectOutput mirrors the app's mitigation: whether the tap's
 *   output is connected onward to keep it in the pulled graph.
 * @param playthrough whether anything reaches ctx.destination at all. The
 *   app only connects its output when Live is on, and this check used to
 *   connect unconditionally — so every case it ran was the Live-on topology
 *   and it could not see a graph that stops being pulled when Live is off.
 */
async function measureThroughWorklet(seconds, dbfs, rate, connectOutput, playthrough = true) {
  const ctx = new OfflineAudioContext({
    numberOfChannels: 2,
    length: Math.round(seconds * rate),
    sampleRate: rate,
  });
  const tap = await createLoudnessTap(ctx);
  if (!tap) return { lufs: null, reason: 'createLoudnessTap returned null' };

  const ch = sine(seconds, dbfs, rate);
  const buf = ctx.createBuffer(2, ch.length, rate);
  buf.copyToChannel(ch, 0);
  buf.copyToChannel(ch, 1);
  const src = ctx.createBufferSource();
  src.buffer = buf;

  // The app's shape: the tap hangs off inputGain, upstream of everything,
  // and its output is connected onward only to keep it scheduled.
  const inputGain = ctx.createGain();
  const limiter = ctx.createGain();
  src.connect(inputGain);
  inputGain.connect(tap.node);
  if (connectOutput) tap.node.connect(limiter);
  inputGain.connect(limiter);
  if (playthrough) limiter.connect(ctx.destination);

  src.start();
  await ctx.startRendering();
  const lufs = await settle(tap.meter);
  return { lufs, reason: '' };
}

/**
 * The app's ACTUAL topology, not just the tap's corner of it.
 *
 * measureThroughWorklet above proves the tap agrees with the reference,
 * but it builds a two-node graph that always reaches the destination. The
 * app's graph is longer and its destination connection is conditional:
 *
 *     preamp → transition (at rest, the app's own createTransitionStage) → limiter
 *     limiter ─┬─→ duckGain → masterGain ─→ learnMuteGain ─→ destination  (Live only)
 *              │                       └─→ silentSink (gain 0) → destination
 *              ├─→ splitter ─→ analyserL / analyserR  (leaves; output meter)
 *              └─→ visualTap ─→ analyser               (leaf; visuals)
 *     inputGain ─→ measureTap ─→ tap
 *
 * Two things fall out of that shape, and this function measures both:
 *
 *   - analyserL/analyserR have NO output connections, so Blink adds them
 *     to its automatic-pull list. They keep the splitter, the limiter and
 *     everything upstream — including the tap — being processed even with
 *     nothing connected to the destination.
 *   - the main analyser used to be connected onward (to duckGain), which
 *     took it off that same list, so with Live off nothing processed it and
 *     the visualiser went flat. The silent sink fixed that, and the analyser
 *     has since moved onto visualTap as a leaf as well.
 *
 * measureTap and visualTap carry the capture compensation: what the macOS
 * slider took off BlackHole before capture, added back for the measuring side
 * only. compensationDb sets both. Returns the analyser's peak deviation from
 * the 128 midpoint, which is 0 for a graph that was never pulled, plus float
 * peaks for the comparisons the byte data is too coarse for.
 */
async function measureAppGraph(seconds, dbfs, rate, playthrough, compensationDb = 0, learnMuteGainValue = 1, kill = null) {
  const ctx = new OfflineAudioContext({
    numberOfChannels: 2,
    length: Math.round(seconds * rate),
    sampleRate: rate,
  });
  const tap = await createLoudnessTap(ctx);

  const ch = sine(seconds, dbfs, rate);
  const buf = ctx.createBuffer(2, ch.length, rate);
  buf.copyToChannel(ch, 0);
  buf.copyToChannel(ch, 1);
  const src = ctx.createBufferSource();
  src.buffer = buf;

  const inputGain = ctx.createGain();
  const preamp = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  // Tuned as useAudioEngine tunes it. At the defaults it compresses a -23 dBFS
  // tone, and the compensation cases below need the path to be linear below
  // the threshold, as the app's is.
  limiter.threshold.value = -1;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.05;
  const analyser = ctx.createAnalyser();
  const splitter = ctx.createChannelSplitter(2);
  const analyserL = ctx.createAnalyser();
  const analyserR = ctx.createAnalyser();
  const duckGain = ctx.createGain();
  const masterGain = ctx.createGain();
  const learnMuteGain = ctx.createGain();
  learnMuteGain.gain.value = learnMuteGainValue;
  const measureTap = ctx.createGain();
  const visualTap = ctx.createGain();
  measureTap.gain.value = Math.pow(10, compensationDb / 20);
  visualTap.gain.value = Math.pow(10, compensationDb / 20);
  // AI Enhance's pre-EQ group: preamp → preEqTap → splitter → leaf analysers.
  // Its tap was missed when the other two went in, and the enhancer gates on
  // absolute dBFS, so below full Mac volume the exciter read 0 %.
  const preEqTap = ctx.createGain();
  preEqTap.gain.value = Math.pow(10, compensationDb / 20);
  const preEqSplitter = ctx.createChannelSplitter(2);
  const preEqAnalyserL = ctx.createAnalyser();
  preEqAnalyserL.fftSize = 1024;

  // The app's own Auto DJ transition stage, built by the same function, at
  // rest. It sits in the sound path all the time, so the destination cases
  // below are what prove it inaudible.
  const transition = createTransitionStage(ctx);
  if (kill) setKill(transition.nodes, kill, true);

  src.connect(inputGain);
  inputGain.connect(preamp);
  preamp.connect(transition.input);
  preamp.connect(preEqTap);
  preEqTap.connect(preEqSplitter);
  preEqSplitter.connect(preEqAnalyserL, 0, 0);
  transition.output.connect(limiter);
  inputGain.connect(measureTap);
  if (tap) {
    measureTap.connect(tap.node);
    tap.node.connect(limiter);
  }
  // Both worklets feed the limiter, as in the app, so a processor that ever
  // started passing its input through would carry measureTap's compensation
  // into the sound — and the destination case below would catch it.
  const onset = await createOnsetTap(ctx);
  if (onset) {
    measureTap.connect(onset.node);
    onset.node.connect(limiter);
  }
  limiter.connect(duckGain);
  limiter.connect(splitter);
  splitter.connect(analyserL, 0, 0);
  splitter.connect(analyserR, 1, 0);
  limiter.connect(visualTap);
  visualTap.connect(analyser);
  duckGain.connect(masterGain);
  // Mirrors useAudioEngine: a gain-0 node wired to the destination
  // unconditionally, so the graph is pulled whether or not Live is on. If
  // that node is ever removed from the app, remove it here too and this
  // check goes red again — which is the point of modelling it rather than
  // asserting the invariant against a graph the app does not build.
  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;
  masterGain.connect(silentSink);
  silentSink.connect(ctx.destination);
  // Mirrors useAudioEngine: the learning mute sits after masterGain and
  // after every tap, and the playthrough switch connects IT to the
  // destination. silentSink stays on masterGain so the graph is still pulled.
  masterGain.connect(learnMuteGain);
  if (playthrough) learnMuteGain.connect(ctx.destination);

  src.start();
  const rendered = await ctx.startRendering();

  // What actually reached the speakers. The silent sink exists to make the
  // graph be PROCESSED, not to make it audible, so with Live off this must
  // be digital silence. Getting that wrong is not a cosmetic bug: system
  // output is routed through BlackHole so the app can capture it, and audio
  // leaking out of a visualize-only session is a feedback loop.
  // outputTailPeak is the last half only: a kill set before rendering ramps
  // over its first 10 ms with the tone already playing, so the whole-buffer
  // peak still contains the unkilled tone and cannot show the kill's depth.
  let outputPeak = 0;
  let outputTailPeak = 0;
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    const data = rendered.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > outputPeak) outputPeak = v;
      if (i >= data.length / 2 && v > outputTailPeak) outputTailPeak = v;
    }
  }

  const bytes = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(bytes);
  let analyserPeak = 0;
  for (let i = 0; i < bytes.length; i++) {
    const d = Math.abs(bytes[i] - 128);
    if (d > analyserPeak) analyserPeak = d;
  }

  const leafBytes = new Uint8Array(analyserL.fftSize);
  analyserL.getByteTimeDomainData(leafBytes);
  let leafPeak = 0;
  for (let i = 0; i < leafBytes.length; i++) {
    const d = Math.abs(leafBytes[i] - 128);
    if (d > leafPeak) leafPeak = d;
  }

  const floatPeak = (node) => {
    const data = new Float32Array(node.fftSize);
    node.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    return peak;
  };

  const lufs = tap ? await settle(tap.meter) : null;
  return {
    analyserPeak, leafPeak, lufs, outputPeak, outputTailPeak,
    analyserPeakF: floatPeak(analyser), leafPeakF: floatPeak(analyserL),
    preEqPeakF: floatPeak(preEqAnalyserL),
  };
}

/** Steady-state RMS (0.5-1.0 s, a whole number of cycles at every frequency
 *  the cases use) of a 1 s sine through the real stage, in dB relative to the
 *  input's RMS. Mono, 48 kHz, straight into the destination. */
async function stageGainDb(hz, kills) {
  const r = 48000;
  const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: r, sampleRate: r });
  const stage = createTransitionStage(ctx);
  for (const k of kills || []) setKill(stage.nodes, k, true);
  stage.output.connect(ctx.destination);
  const amp = 0.5;
  const buf = ctx.createBuffer(1, r, r);
  const d = buf.getChannelData(0);
  for (let i = 0; i < r; i++) d[i] = amp * Math.sin((2 * Math.PI * hz * i) / r);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(stage.input);
  src.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  return rmsDb(out, r / 2, r) - 20 * Math.log10(amp / Math.SQRT2);
}

/** RMS of out[from, to) in dBFS. */
function rmsDb(out, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += out[i] * out[i];
  return 10 * Math.log10(Math.max(sum / (to - from), 1e-24));
}

/** Frames each of the first four repeats of a click at the frame "at" lands from its
 *  whole beat, or null where none is heard. Strongest sample within 2 ms. */
function echoOffsets(out, at, beat) {
  const offsets = [];
  for (let n = 1; n <= 4; n++) {
    let best = -1, bestV = 0;
    for (let i = at + n * beat - 96; i <= at + n * beat + 96; i++) {
      if (Math.abs(out[i]) > bestV) { bestV = Math.abs(out[i]); best = i; }
    }
    offsets.push(best < 0 || bestV < 1e-4 ? null : best - (at + n * beat));
  }
  return offsets;
}

const PLAN_TOL_DB = 0.05;

window.__run = async () => {
  const results = [];
  const check = (n, ok, d) => results.push({ n, ok: !!ok, d: d === undefined ? '' : String(d) });
  const rate = 48000;
  const seconds = 20;
  const dbfs = -23;

  try {
    // First, because nothing below can pass without it. Chromium fires no
    // securitypolicyviolation event for a refused worklet module and the
    // taps swallow the error by design, so a refusal otherwise shows up only
    // as null taps and a dozen unrelated-looking failures. A trivial blob:
    // module tells "the policy refused it" apart from "a tap's own module is
    // broken".
    const policyCtx = new OfflineAudioContext({ numberOfChannels: 2, length: rate, sampleRate: rate });
    const trivial = URL.createObjectURL(new Blob(
      ['registerProcessor("csp-probe", class extends AudioWorkletProcessor { process() { return false; } });'],
      { type: 'application/javascript' },
    ));
    let refusal = '';
    try {
      await policyCtx.audioWorklet.addModule(trivial);
    } catch (e) {
      refusal = String((e && e.message) || e);
    } finally {
      URL.revokeObjectURL(trivial);
    }
    check("the app's CSP lets a blob: worklet module load", !refusal, refusal);
    check('so the loudness tap builds', await createLoudnessTap(policyCtx));
    check('and so does the onset tap', await createOnsetTap(policyCtx));

    const ref = measureIntegratedLufs([sine(seconds, dbfs, rate), sine(seconds, dbfs, rate)], rate);

    const wired = await measureThroughWorklet(seconds, dbfs, rate, true);
    check(
      'the worklet is scheduled and quarters arrive',
      Number.isFinite(wired.lufs),
      wired.lufs === null ? wired.reason : wired.lufs.toFixed(2) + ' LUFS',
    );
    // EBU's own tolerance. The worklet and the reference run the same filter
    // design over the same samples, so anything outside this is a wiring or
    // block-boundary bug, not arithmetic.
    check(
      'the worklet path agrees with the offline reference',
      Number.isFinite(wired.lufs) && Math.abs(wired.lufs - ref) <= 0.1,
      'worklet ' + Number(wired.lufs).toFixed(2) + ' vs reference ' + ref.toFixed(2) + ' LUFS',
    );
    check(
      'and both land on the tone that was fed in',
      Number.isFinite(wired.lufs) && Math.abs(wired.lufs - dbfs) <= 0.1,
      Number(wired.lufs).toFixed(2) + ' LUFS for a ' + dbfs + ' dBFS tone',
    );

    // Whether the output connection is load-bearing or belt-and-braces. Not
    // a pass/fail — it records which, so the next person to touch the wiring
    // knows whether they can drop it.
    const bare = await measureThroughWorklet(seconds, dbfs, rate, false);
    check(
      'the output connection is documented as necessary or not',
      true,
      Number.isFinite(bare.lufs)
        ? 'also works unconnected (' + bare.lufs.toFixed(2) + ') — the connection is belt-and-braces'
        : 'REQUIRED: unconnected, no quarters arrive at all',
    );

    // ── Live off ───────────────────────────────────────────────────────
    // Everything above renders into a graph that reaches the destination.
    // The app only connects its output when Live (playthrough) is on, and
    // that is the stored default for a fresh install — so the cases below
    // are the ones a new user actually runs.

    // Diagnostic, not pass/fail. This is the tap ALONE with no destination
    // and no analysers — not a shape the app ever builds. It is here to
    // record what the tap's survival actually rests on: with Live off and
    // nothing auto-pulled, it measures nothing at all. In the app it keeps
    // working, and the next check shows what saves it.
    const offTap = await measureThroughWorklet(seconds, dbfs, rate, true, false);
    check(
      'with no destination AND no analysers, the tap is not pulled',
      true,
      Number.isFinite(offTap.lufs)
        ? 'still measured ' + offTap.lufs.toFixed(2)
        : 'nothing arrives — so the tap depends on something else keeping the graph pulled',
    );

    const liveOn = await measureAppGraph(seconds, dbfs, rate, true);
    const liveOff = await measureAppGraph(seconds, dbfs, rate, false);

    check(
      'in the app graph with Live ON, the visualiser analyser sees audio',
      liveOn.analyserPeak > 0,
      'peak deviation from midpoint: ' + liveOn.analyserPeak,
    );

    // The one this file existed for until 1.4.27. analyser.connect(duckGain)
    // took the analyser off Blink's automatic-pull list, and with Live off
    // there was no other route to the destination — so it was never
    // processed and every byte read back as the 128 midpoint. The visualiser
    // drew a flat line, the EQ halo never filled and the meters read nothing.
    check(
      'in the app graph with Live OFF, the visualiser analyser still sees audio',
      liveOff.analyserPeak > 0,
      liveOff.analyserPeak > 0
        ? 'peak deviation from midpoint: ' + liveOff.analyserPeak
        : 'FLAT — analyser read back as a constant 128, the graph was never pulled',
    );

    // Contrast, and the reason the bug survived: the stereo analysers have
    // no output connections, so they ARE auto-pulled and keep working. That
    // is also what keeps the loudness and onset taps alive with Live off,
    // which is why no measurement noticed anything was wrong.
    check(
      'the leaf analysers are auto-pulled and work either way',
      liveOff.leafPeak > 0,
      'Live-off leaf peak: ' + liveOff.leafPeak + ' (vs main analyser ' + liveOff.analyserPeak + ')',
    );

    // In the app's real shape the tap DOES survive Live off — the leaf
    // analysers above keep the limiter and everything upstream of it being
    // processed. That is load-bearing and accidental: give either leaf an
    // output connection and it leaves the auto-pull list, the graph stops
    // being pulled with Live off, and loudness silently becomes -Infinity
    // forever. This assertion is what would catch that.
    // The other half of the silent-sink fix, and the one with teeth. Making
    // the graph always-pulled must not make it always-audible.
    check(
      'with Live OFF, nothing reaches the destination',
      liveOff.outputPeak === 0,
      liveOff.outputPeak === 0
        ? 'digital silence (peak 0)'
        : 'LEAKING AUDIO — destination peak ' + liveOff.outputPeak.toFixed(6),
    );
    check(
      'with Live ON, audio does reach the destination',
      liveOn.outputPeak > 0,
      'destination peak ' + liveOn.outputPeak.toFixed(4),
    );

    check(
      'in the app graph with Live OFF, the loudness tap still measures',
      Number.isFinite(liveOff.lufs),
      Number.isFinite(liveOff.lufs)
        ? liveOff.lufs.toFixed(2) + ' LUFS (kept alive by the leaf analysers)'
        : 'no quarters arrive — the leaf analysers are no longer pulling the graph',
    );

    // ── Capture compensation ───────────────────────────────────────────
    // The macOS slider turns BlackHole down before we capture it: 32 dB at
    // 50%. Model that as the same tone 32 dB quieter, with 32 dB of
    // compensation, and check where the 32 dB lands. The measuring side must
    // read the track as if the slider were at full; the sound and the output
    // meter must still be 32 dB down, because that slider is the volume.
    const SLIDER_DB = 32;
    const slid = await measureAppGraph(seconds, dbfs - SLIDER_DB, rate, true, SLIDER_DB);
    const dbOf = (ratio) => 20 * Math.log10(ratio);
    check(
      'compensated, the loudness tap reads the track and not the slider',
      Number.isFinite(slid.lufs) && Math.abs(slid.lufs - liveOn.lufs) <= 0.1,
      Number(slid.lufs).toFixed(2) + ' LUFS vs ' + Number(liveOn.lufs).toFixed(2) + ' at full volume',
    );
    check(
      'and the visual analyser sees the level it would at full volume',
      Math.abs(dbOf(slid.analyserPeakF / liveOn.analyserPeakF)) <= 0.1,
      dbOf(slid.analyserPeakF / liveOn.analyserPeakF).toFixed(2) + ' dB from full volume',
    );
    check(
      "and so do AI Enhance's pre-EQ analysers",
      liveOn.preEqPeakF > 0 && Math.abs(dbOf(slid.preEqPeakF / liveOn.preEqPeakF)) <= 0.1,
      dbOf(slid.preEqPeakF / liveOn.preEqPeakF).toFixed(2) + ' dB from full volume',
    );
    // The one with teeth: a compensation that reached the destination would
    // undo the user's volume control, and with the sink held at unity that
    // is a 32 dB jump in their ears.
    check(
      'but none of it reaches the destination: the sound is still 32 dB down',
      Math.abs(dbOf(slid.outputPeak / liveOn.outputPeak) + SLIDER_DB) <= 0.1,
      dbOf(slid.outputPeak / liveOn.outputPeak).toFixed(2) + ' dB at the destination',
    );
    check(
      'or the output meter: it still reads what goes out',
      Math.abs(dbOf(slid.leafPeakF / liveOn.leafPeakF) + SLIDER_DB) <= 0.1,
      dbOf(slid.leafPeakF / liveOn.leafPeakF).toFixed(2) + ' dB at the meter',
    );

    // ── Learning mute ──────────────────────────────────────────────────
    // An overnight learning run plays songs silently while the app measures
    // them. The silence must sit AFTER every measurement tap and must not be
    // the user's master level, or the run would either measure silence or
    // leave their volume at zero in the morning.
    const learnOn = await measureAppGraph(seconds, dbfs, rate, true, 0, 1);
    const learnOff = await measureAppGraph(seconds, dbfs, rate, true, 0, 0);
    check(
      'the learning mute never reaches the measurement',
      Number.isFinite(learnOn.lufs) && Number.isFinite(learnOff.lufs)
        && Math.abs(learnOn.lufs - learnOff.lufs) <= 0.01,
      Number(learnOff.lufs).toFixed(3) + ' LUFS muted vs ' + Number(learnOn.lufs).toFixed(3) + ' unmuted',
    );
    const learnOffDb = 20 * Math.log10(Math.max(learnOff.outputPeak, 1e-12));
    check(
      'and with the learning mute on, nothing reaches the destination',
      learnOffDb < -120,
      learnOffDb.toFixed(1) + ' dBFS at the destination (unmuted peak ' + learnOn.outputPeak.toFixed(4) + ')',
    );

    // Auto DJ's echo out is timed to the outgoing song's beat. Chromium adds
    // a render quantum to every pass round a feedback loop, which seam.ts
    // compensates for; a click through the real stage and the real schedule
    // shows whether every repeat still lands on a whole beat.
    {
      const echoRate = 48000;
      const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: 5 * echoRate, sampleRate: echoRate });
      const stage = createTransitionStage(ctx);
      stage.output.connect(ctx.destination);
      // 120 BPM: a beat is 24000 frames. Scheduled so the send is fully open
      // by the click at 1.25 s and still open through it.
      const plan = planSeam('echo', 120);
      scheduleSeam(stage.nodes, plan, 2.0);
      const click = ctx.createBuffer(1, 1, echoRate);
      click.getChannelData(0)[0] = 1;
      const src = ctx.createBufferSource();
      src.buffer = click;
      src.connect(stage.input);
      const at = Math.round(1.25 * echoRate);
      src.start(at / echoRate);
      const out = (await ctx.startRendering()).getChannelData(0);
      const beat = echoRate / 2;
      const offsets = echoOffsets(out, at, beat);
      check(
        'echo out: every repeat lands on the outgoing beat',
        offsets.every((o) => o !== null && Math.abs(o) <= 1),
        'frames off the beat, repeats 1-4: ' + offsets.join(', '),
      );
    }

    // ── Isolator, kills, pads and partial seams ────────────────────────
    {
      const flat = [];
      for (const hz of [20, 60, 250, 790, 2500, 10000, 20000]) flat.push([hz, await stageGainDb(hz, [])]);
      check(
        'isolator: at rest the stage is flat within 0.1 dB',
        flat.every(([, g]) => Math.abs(g) <= 0.1),
        flat.map(([hz, g]) => hz + ' Hz ' + g.toFixed(3)).join(', '),
      );

      const killCase = async (label, band, deep, floorDb, others) => {
        const dDeep = await stageGainDb(deep, [band]);
        const dOthers = [];
        for (const hz of others) dOthers.push(await stageGainDb(hz, [band]));
        check(
          label,
          dDeep <= -floorDb && dOthers.every((g) => Math.abs(g) <= 1),
          deep + ' Hz ' + dDeep.toFixed(1) + ' dB; ' + others.map((hz, i) => hz + ' Hz ' + dOthers[i].toFixed(2)).join(', '),
        );
      };
      await killCase('kill low: 60 Hz down at least 40 dB, 790 Hz and 10 kHz within 1 dB', 'low', 60, 40, [790, 10000]);
      await killCase('kill mid: 790 Hz down at least 30 dB, 60 Hz and 10 kHz within 1 dB', 'mid', 790, 30, [60, 10000]);
      await killCase('kill high: 10 kHz down at least 40 dB, 60 Hz and 790 Hz within 1 dB', 'high', 10000, 40, [60, 790]);

      // The kills sit in the sound path, after every tap. measureTap branches
      // from inputGain, so the tap must read the song as it was and only the
      // destination go down. Tail peak, not whole-buffer: see outputTailPeak.
      const killed = await measureAppGraph(seconds, dbfs, rate, true, 0, 1, 'mid');
      const tailDrop = 20 * Math.log10(killed.outputTailPeak / liveOn.outputTailPeak);
      check(
        'a kill never reaches the measurement tap',
        Number.isFinite(killed.lufs) && Math.abs(killed.lufs - liveOn.lufs) <= 0.1 && tailDrop <= -25,
        Number(killed.lufs).toFixed(2) + ' LUFS vs ' + Number(liveOn.lufs).toFixed(2) + '; destination tail ' + tailDrop.toFixed(1) + ' dB',
      );

      // Same click probe as the seam case, but the press, not a schedule. An
      // offline context's currentTime is 0 until it renders, so the send is
      // open from 30 ms and stays open through the click at 1.25 s.
      {
        const echoRate = 48000;
        const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: 5 * echoRate, sampleRate: echoRate });
        const stage = createTransitionStage(ctx);
        stage.output.connect(ctx.destination);
        echoPadDown(stage.nodes, 120);
        const click = ctx.createBuffer(1, 1, echoRate);
        click.getChannelData(0)[0] = 1;
        const src = ctx.createBufferSource();
        src.buffer = click;
        src.connect(stage.input);
        const at = Math.round(1.25 * echoRate);
        src.start(at / echoRate);
        const out = (await ctx.startRendering()).getChannelData(0);
        const beat = echoRate / 2;
        const offsets = echoOffsets(out, at, beat);
        check(
          'echo pad: every repeat lands on the beat',
          offsets.every((o) => o !== null && Math.abs(o) <= 1),
          'frames off the beat, repeats 1-4: ' + offsets.join(', '),
        );
      }

      // A tone held 3 s through an outro-only fade: the incoming half is
      // never scheduled, so the old song must stay down after the switch.
      const toneThrough = async (hz, schedule, secs = 3) => {
        const r = 48000;
        const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: secs * r, sampleRate: r });
        const stage = createTransitionStage(ctx);
        stage.output.connect(ctx.destination);
        schedule(stage.nodes);
        const buf = ctx.createBuffer(1, secs * r, r);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / r);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(stage.input);
        src.start();
        return (await ctx.startRendering()).getChannelData(0);
      };
      const downOut = await toneThrough(1000, (nodes) => scheduleSeam(nodes, planSeam('fade', 120), 1.0, { intro: false }));
      const downDb = rmsDb(downOut, Math.round(1.5 * 48000), 2 * 48000);
      check('an outro without its intro stays down', downDb < -60, downDb.toFixed(1) + ' dBFS over 1.5-2.0 s');

      // 10 s render, switch at 9.5 s: the filter plan's 9 s outro then fits
      // whole (it starts at 0.5 s) and the dry curve is the one the plan
      // draws. Squeezed into a 2 s render it started at 0.005 s and the
      // comparison only held inside a loose tolerance. 9.4-9.5 s is ten whole
      // cycles of 100 Hz, and the curve only reaches its 0.55 floor AT the
      // switch, so a wider window averages in the louder part.
      const fplan = planSeam('filter', 120);
      const skipOut = await toneThrough(100, (nodes) => scheduleSeam(nodes, fplan, 9.5, { skip: new Set(['filter']) }), 10);
      const toneDb = 20 * Math.log10(0.5 / Math.SQRT2);
      const skipDb = rmsDb(skipOut, Math.round(9.4 * 48000), Math.round(9.5 * 48000)) - toneDb;
      let planMs = 0;
      for (let i = 0; i < 100; i++) planMs += Math.pow(plannedLaneValues(fplan, -0.1 + (i + 0.5) / 1000).dry, 2);
      const planDb = 10 * Math.log10(planMs / 100);
      check(
        'a skipped filter lane is left alone',
        Math.abs(skipDb + 5.2) <= 0.5 && Math.abs(skipDb - planDb) <= PLAN_TOL_DB,
        'level ' + skipDb.toFixed(2) + ' dB vs plan ' + planDb.toFixed(2) + ' dB',
      );

      // A held filter pad owns the lane: a seam or a reset that skips it must
      // leave the cutoff swept up, not walk it back to 5 Hz. The pad sweeps
      // to 1200 Hz in 1 s at 120 BPM, so a 100 Hz tone is far down by 3.9 s.
      const padSeamOut = await toneThrough(100, (nodes) => {
        filterPadDown(nodes, 120);
        scheduleSeam(nodes, fplan, 4.0, { skip: new Set(['filter']) });
      }, 5);
      const padSeamDb = rmsDb(padSeamOut, Math.round(3.9 * 48000), 4 * 48000) - toneDb;
      check(
        'a held filter pad survives a seam that skips it',
        padSeamDb <= -30,
        'level ' + padSeamDb.toFixed(1) + ' dB over 3.9-4.0 s (dry curve alone would be about -4 dB)',
      );
      const padResetOut = await toneThrough(100, (nodes) => {
        filterPadDown(nodes, 120);
        resetSeam(nodes, 0.25, new Set(['filter']));
      }, 3);
      const padResetDb = rmsDb(padResetOut, 2 * 48000, Math.round(2.5 * 48000)) - toneDb;
      check(
        'reset leaves a held filter pad alone',
        padResetDb <= -30,
        'level ' + padResetDb.toFixed(1) + ' dB over 2.0-2.5 s',
      );

      // A latched kill comes back on the stage's clock when the AI's intro
      // starts, not when the poll sees the new song. 60 Hz: the low band's
      // centre, 24 whole cycles in each 0.4 s window.
      const killBack = await toneThrough(60, (nodes) => {
        setKill(nodes, 'low', true);
        scheduleKillReturn(nodes, 'low', 1.5);
      });
      const killedDb = rmsDb(killBack, 48000, Math.round(1.4 * 48000)) - toneDb;
      const backDb = rmsDb(killBack, Math.round(1.6 * 48000), 2 * 48000) - toneDb;
      check(
        'a latched kill comes back at the intro it was scheduled for',
        killedDb <= -40 && Math.abs(backDb) <= 1,
        'low band ' + killedDb.toFixed(1) + ' dB before 1.5 s, ' + backDb.toFixed(2) + ' dB after',
      );
      // A seam pulled before its intro latches the band again, which must
      // drop the return: a paused handover left the bass coming back at a
      // switch that never came.
      const killKept = await toneThrough(60, (nodes) => {
        setKill(nodes, 'low', true);
        scheduleKillReturn(nodes, 'low', 1.5);
        setKill(nodes, 'low', true);
      });
      const keptDb = rmsDb(killKept, Math.round(1.6 * 48000), 2 * 48000) - toneDb;
      check(
        'latching it again takes the scheduled return back',
        keptDb <= -40,
        'low band ' + keptDb.toFixed(1) + ' dB after 1.5 s',
      );
    }
  } catch (e) {
    check('probe ran without throwing', false, String((e && e.stack) || e));
  }
  return results;
};
`,
  'utf-8',
);

const PROBE = `
const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadFile(${JSON.stringify(join(work, 'probe.html'))});
  let results;
  try {
    results = await win.webContents.executeJavaScript('window.__run()');
  } catch (e) {
    results = [{ n: 'the probe page loaded and ran', ok: false, d: String(e) }];
  }
  process.stdout.write('__RESULTS__' + JSON.stringify(results) + '\\n');
  app.exit(0);
});
`;

const probeFile = join(work, 'probe.cjs');
writeFileSync(probeFile, PROBE, 'utf-8');

let results;
try {
  const out = execFileSync(
    electronBin,
    [probeFile, `--user-data-dir=${join(work, 'udd')}`],
    {
      encoding: 'utf-8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 120_000,
    },
  );
  const line = out.split('\n').find((l) => l.startsWith('__RESULTS__'));
  if (!line) throw new Error('probe produced no results');
  results = JSON.parse(line.slice('__RESULTS__'.length));
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log('\nBS.1770 worklet tap');
let failures = 0;
for (const r of results) {
  if (!r.ok) failures++;
  console.log(`  ${r.ok ? 'ok  ' : 'FAIL'}  ${r.n}${r.d ? `  (${r.d})` : ''}`);
}
console.log(
  failures === 0
    ? '\nWorklet tap checks passed.\n'
    : `\n${failures} worklet tap check(s) FAILED.\n`,
);
process.exit(failures === 0 ? 0 : 1);

#!/usr/bin/env node
/**
 * Regression check for the Stems screen.
 *
 * One script, five parts, run in order A to E. Each prints `part <X> ok`, or
 * `part <X> FAILED: <test name>: <detail>` and exits 1. A part whose
 * prerequisite is missing fails and names the fix: it never skips, because a
 * skipped part reads as a pass.
 *
 *   A  import-free modules, compiled standalone with tsc and run under node
 *   B  avstems --passthrough over stdin and stdout
 *   C  avstems with the real model on Apple Loops mixes
 *   D  the player worklet and its wiring, in an OfflineAudioContext in a hidden Electron window
 *   E  the model download under node, and the helper supervisor in real Electron main
 *
 *   npm run check:stems -- [--only A,C] [--model-dir <dir>] [--fetch-model]
 *
 * The whole check is silent: no part opens an audio device.
 */

import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ── Arguments ─────────────────────────────────────────────────────────────

const ALL_PARTS = ['A', 'B', 'C', 'D', 'E'];

const args = process.argv.slice(2);
const options = { only: null, modelDir: null, fetchModel: false };
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--only') {
    options.only = (args[++i] ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    // An empty list selects no parts, and a run of no parts exits 0: a typo
    // in a script's --only would read as a pass forever.
    if (options.only.length === 0) {
      console.error(`--only needs a comma-separated list of parts (parts are ${ALL_PARTS.join(', ')})`);
      process.exit(1);
    }
  } else if (arg === '--model-dir') {
    options.modelDir = args[++i] ?? null;
    // With nothing after it the flag would read as absent, and part C would
    // search on to a model nobody named.
    if (!options.modelDir) {
      console.error('--model-dir needs a directory');
      process.exit(1);
    }
  } else if (arg === '--fetch-model') options.fetchModel = true;
  else {
    console.error(`unknown argument: ${arg}`);
    process.exit(1);
  }
}

// ── Assertions ────────────────────────────────────────────────────────────

class CheckFailure extends Error {}

/** Deep equality with an optional numeric tolerance. Not JSON.stringify:
 *  it turns Infinity into null, so `slowestMs: Infinity` would pass against
 *  a value that was never measured. */
function same(a, b, tol) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === b) return true;
    return tol !== undefined && Math.abs(a - b) <= tol;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i], tol));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k], tol));
  }
  return Object.is(a, b);
}

const show = (v) => (typeof v === 'number' ? String(v) : JSON.stringify(v, (_, x) => (x === Infinity ? 'Infinity' : x)));

let current = '';
function eq(actual, expected, tol) {
  if (!same(actual, expected, tol)) {
    throw new CheckFailure(`${current}: got ${show(actual)}, expected ${show(expected)}`);
  }
}
function near(a, b, tol) {
  if (!(Math.abs(a - b) <= tol)) throw new CheckFailure(`${current}: got ${a}, expected ${b} +/- ${tol}`);
}
function fail(detail) {
  throw new CheckFailure(`${current}: ${detail}`);
}
/** Returns what `fn` returns, so an async test can be awaited. */
function test(name, fn) {
  current = name;
  return fn();
}

// ── Part A: import-free modules ───────────────────────────────────────────

async function partA() {
  const out = mkdtempSync(join(tmpdir(), 'stems-check-'));
  try {
    execFileSync(
      'npx',
      [
        'tsc',
        'src/audio/stemsTiming.ts',
        'src/state/heardPlayback.ts',
        'src/audio/stemEnvelopes.ts',
        'src/audio/stemStage.ts',
        'src/audio/stemsMachine.ts',
        'electron/stemsFrames.ts',
        '--outDir', out,
        // Pinned to the repo root, not src: electron/stemsFrames.ts joins
        // this list later, and tsc would otherwise re-derive the root from
        // the common prefix and move every module down a level.
        '--rootDir', '.',
        '--module', 'esnext',
        '--target', 'es2022',
        '--moduleResolution', 'bundler',
      ],
      { stdio: 'pipe' },
    );
    // Plain node needs to know the compiled output is ESM.
    execFileSync('node', ['-e', `require('fs').writeFileSync(${JSON.stringify(join(out, 'package.json'))}, '{"type":"module"}')`]);
    const load = (p) => import(pathToFileURL(join(out, p)).href);
    const { computeStemsDelay, delayFrames, effectiveGains, UNITY_MIX } = await load('src/audio/stemsTiming.js');
    const { entryAt, pruneBefore, progressAt, nextChangeMs, seekPending, heardAt } = await load('src/state/heardPlayback.js');
    const { createEnvelopeRing, pushEnvelope, laneValue, levelFraction, meterPeak, holdPeak, PEAK_HOLD_MS } = await load('src/audio/stemEnvelopes.js');
    const { stageBandEdges, stageBandEdgeHz, stageBandCentresHz, createStageBands, measureStageBands, summarizeStagePart } = await load('src/audio/stemStage.js');
    const { encodeAudio, encodeReset, FrameReader, FRAME_STEMS, FRAME_STATUS } = await load('electron/stemsFrames.js');
    const { STEMS_CLOSED, stemsReducer: r, stemsDelayMs, stemsEngineDelayS, isStemsOpen, stemsButtonState } = await load('src/audio/stemsMachine.js');

    const withPart = (mix, name, patch) => ({ ...mix, [name]: { ...mix[name], ...patch } });

    test('computeStemsDelay', () => {
      eq(computeStemsDelay([1670, 520, 510, 530]), { kind: 'ok', delayS: 3.53, slowestMs: 530 }, 1e-9);
      eq(computeStemsDelay([1700, 1500, 500, 500]), { kind: 'ok', delayS: 4.5, slowestMs: 1500 }, 1e-9);
      eq(computeStemsDelay([12900, 1600, 500, 500]), { kind: 'too-slow', slowestMs: 1600 });
      eq(computeStemsDelay([900]), { kind: 'too-slow', slowestMs: Infinity }); // nothing measured: never guess D
    });
    test('delayFrames', () => {
      eq(delayFrames(3.53, 48000), 169472);
      eq(delayFrames(3.53, 44100), 155776);
      eq(delayFrames(2.5, 51200), 128000); // an exact multiple stays put
    });
    test('effectiveGains', () => {
      eq(effectiveGains(UNITY_MIX), { gains: [1, 1, 1, 1], unity: true });
      eq(effectiveGains(withPart(UNITY_MIX, 'vocals', { solo: true })), { gains: [0, 0, 0, 1], unity: false });
      eq(effectiveGains(withPart(withPart(UNITY_MIX, 'vocals', { solo: true }), 'drums', { solo: true })), { gains: [1, 0, 0, 1], unity: false });
      eq(effectiveGains(withPart(UNITY_MIX, 'drums', { mute: true })), { gains: [0, 1, 1, 1], unity: false });
      eq(effectiveGains(withPart(UNITY_MIX, 'vocals', { solo: true, mute: true })), { gains: [0, 0, 0, 0], unity: false });
      eq(effectiveGains(withPart(UNITY_MIX, 'other', { level: 0.5 })), { gains: [1, 1, 0.5, 1], unity: false });
      eq(effectiveGains(withPart(withPart(UNITY_MIX, 'bass', { level: 0.25 }), 'bass', { solo: true })), { gains: [0, 0.25, 0, 0], unity: false });
    });

    // heardPlayback: the snapshot at now - D, and a track change landing D later
    const A = { id: 'A' }, B = { id: 'B' };
    const h = [{ value: A, receivedAtMs: 0 }, { value: B, receivedAtMs: 10000 }];
    test('heardPlayback history', () => {
      eq(entryAt(h, 12000 - 3500).value, A);
      eq(entryAt(h, 13500 - 3500).value, B);
      eq(nextChangeMs(h, 3500, 12000), 13500);
      eq(nextChangeMs(h, 3500, 13500), null);
      eq(nextChangeMs(h, 0, 5000), 10000);
      eq(entryAt(h, -1).value, A); // nothing old enough: the oldest stands in
      eq(entryAt([], 0), null);
      eq(pruneBefore(h, 9000).map((e) => e.value), [A, B]); // keeps the entry in effect at the cutoff
      eq(pruneBefore(h, 10000).map((e) => e.value), [B]);
      eq(pruneBefore([...h, { value: A, receivedAtMs: 20000 }], 15000).map((e) => e.value), [B, A]);
    });
    const snap = { progress_ms: 60000, is_playing: true, item: { duration_ms: 200000 } };
    test('heardPlayback progress and seek', () => {
      eq(progressAt(snap, 1000, 4500), 63500);
      eq(progressAt({ ...snap, is_playing: false }, 1000, 4500), 60000);
      eq(progressAt({ ...snap, progress_ms: 199000 }, 1000, 4500), 200000); // clamped to the duration
      eq(progressAt({ ...snap, item: null }, 1000, 4500), 63500);
      eq(seekPending(5000, 4000), true);
      eq(seekPending(5000, 6000), true); // a poll in flight at the seek can still carry the old position
      eq(seekPending(5000, 6100), false);
    });
    test('heardAt', () => {
      // A poll every 1.5 s, from 0 ms; each progress_ms is the position as the snapshot arrived.
      const at = (progressMs) => ({ progress_ms: progressMs, is_playing: true, item: { duration_ms: 200000 } });
      const polls = [at(10000), at(11500), at(13000), at(14500), at(16000)];
      // Stems never opened: each snapshot is the heard one, by identity, in the render it arrives
      let m = null;
      polls.forEach((p, k) => {
        m = heardAt(m, p, 0, k * 1500);
        eq(m.out.playback === p, true);
        eq(m.out.receivedAtMs, k * 1500);
      });
      const quiet = heardAt(m, polls[4], 0, 6200);
      eq(quiet.out === m.out, true); // nothing new: the same object, so no consumer re-anchors
      // open, 0 -> 3500 ms at 6200: the snapshot in effect at 2700 arrived at 1500, re-anchored to 2700
      m = heardAt(quiet, polls[4], 3500, 6200);
      eq(m.out.playback.progress_ms, 12700);
      eq([m.out.receivedAtMs, m.out.delayMs], [1500, 3500]);
      // close, 3500 -> 0 at 7000: the newest snapshot arrived at 6000, re-anchored to now, not left 1 s behind
      m = heardAt(m, polls[4], 0, 7000);
      eq(m.out.playback.progress_ms, 17000);
      eq([m.out.receivedAtMs, m.out.delayMs], [6000, 0]);
      // the next poll after the close passes through unchanged
      const next = at(17500);
      m = heardAt(m, next, 0, 7500);
      eq(m.out.playback === next, true);
      // a delay change passes a null snapshot or a null position through, never invents one
      eq(heardAt(heardAt(null, null, 0, 0), null, 3500, 100).out.playback, null);
      const unknown = { ...at(0), progress_ms: null };
      eq(heardAt(heardAt(null, unknown, 0, 0), unknown, 3500, 100).out.playback === unknown, true);
    });
    test('stemEnvelopes', () => {
      const ring = createEnvelopeRing(30, 10);
      eq(ring.capacity, 3000);
      pushEnvelope(ring, new Float32Array(3005 * 4).map((_, i) => Math.floor(i / 4) + (i % 4) / 10));
      eq(ring.count, 3000);
      near(laneValue(ring, 0, 0), 3004, 1e-3);
      near(laneValue(ring, 3, 0), 3004.3, 1e-3);
      near(laneValue(ring, 0, 2999), 5, 1e-3);
      eq(laneValue(ring, 0, 3000), 0);
    });

    test('levelFraction', () => {
      eq(levelFraction(1), 1);
      near(levelFraction(10 ** (-24 / 20)), 0.5, 1e-9);
      eq(levelFraction(0), 0);
      eq(levelFraction(10 ** (-60 / 20)), 0);
    });
    test('meterPeak', () => {
      const ring = createEnvelopeRing(1, 10);
      // oldest to newest for stem 0: a loud one, then 0.2, 0.5, 0.1
      pushEnvelope(ring, new Float32Array([0.9, 0, 0, 0, 0.2, 0, 0, 0, 0.5, 0, 0, 0, 0.1, 0, 0, 0]));
      near(meterPeak(ring, 0, 3), 0.5, 1e-6); // the 0.9 is older than 3 points
      near(meterPeak(ring, 0, 4), 0.9, 1e-6);
      near(meterPeak(ring, 0, 50), 0.9, 1e-6); // fewer recorded than asked: reads what is there
      eq(meterPeak(ring, 1, 3), 0);
    });
    test('holdPeak', () => {
      const start = { value: 0.8, heldMs: 0 };
      const frozen = JSON.stringify(start);
      eq(holdPeak(start, 0.9, 16), { value: 0.9, heldMs: 0 });
      eq(holdPeak({ value: 0.8, heldMs: 700 }, 0.8, 16), { value: 0.8, heldMs: 0 }); // a tie re-arms the hold
      eq(holdPeak(start, 0.2, PEAK_HOLD_MS).value, 0.8); // holds through the full 1000 ms
      near(holdPeak(start, 0.2, 1500).value, 0.55, 1e-9); // one long step
      let h = start;
      for (let i = 0; i < 15; i++) h = holdPeak(h, 0.2, 100); // the same 1500 ms in frames
      near(h.value, 0.55, 1e-9);
      eq(holdPeak(start, 0.7, 100000).value, 0.7); // never below the level
      eq(JSON.stringify(start), frozen);
    });

    test('stageBandEdges', () => {
      for (const sr of [48000, 44100]) {
        const e = stageBandEdges(sr, 4096, 30, 16000, 12);
        eq(e[0] >= 1, true);
        eq(e[e.length - 1] <= 2048, true);
        for (let i = 1; i < e.length; i++) if (!(e[i] > e[i - 1])) fail(`edges not increasing at ${i} (${sr})`);
        const bandOf = (hz) => {
          const bin = Math.round((hz * 4096) / sr);
          for (let b = 0; b < e.length - 1; b++) if (bin >= e[b] && bin < e[b + 1]) return b;
          return -1;
        };
        const a = bandOf(55), b = bandOf(110);
        eq(a >= 0 && b >= 0 && a !== b, true);
        const c = stageBandCentresHz(e, sr, 4096);
        eq(c.length, e.length - 1);
        for (let i = 1; i < c.length; i++) if (!(c[i] > c[i - 1])) fail(`centres not increasing at ${i} (${sr})`);
        // Bin k is centred on k * sr / 4096, so a band of bins [a, b) spans a - 0.5 to b - 0.5 bins.
        // Drawn from a to b, every band sat half a bin high, and a 100 Hz bass above the 100 Hz line.
        for (let hz = 40; hz < 15000; hz *= 1.01) {
          const band = bandOf(hz);
          const lo = stageBandEdgeHz(e[band], sr, 4096), hi = stageBandEdgeHz(e[band + 1], sr, 4096);
          if (!(lo <= hz && hz < hi)) fail(`${hz.toFixed(1)} Hz is in band ${band}, which spans ${lo.toFixed(1)} to ${hi.toFixed(1)} Hz (${sr})`);
          near(c[band], Math.sqrt(lo * hi), 1e-6 * hi);
        }
      }
    });
    test('measureStageBands', () => {
      const edges = Int32Array.from([10, 14]);
      const run = (l, r, m) => {
        const mk = (v) => new Float32Array(32).fill(v);
        const out = createStageBands(1);
        measureStageBands(mk(l), mk(r), mk(m), edges, out);
        for (const k of ['power', 'pan', 'spread']) if (!Number.isFinite(out[k][0])) fail(`${k} is ${out[k][0]}`);
        return out;
      };
      const db = (a) => 20 * Math.log10(a);
      let o = run(-20, -20, -20);
      near(o.pan[0], 0, 1e-6); near(o.spread[0], 0, 1e-6);
      o = run(-20, -Infinity, -20 - 20 * Math.log10(2));
      near(o.pan[0], -1, 1e-6); near(o.spread[0], 0, 1e-6);
      o = run(-20, -20, -20 - 10 * Math.log10(2));
      near(o.pan[0], 0, 1e-6); near(o.spread[0], 0.5, 1e-6);
      o = run(-20, -20, -Infinity);
      near(o.spread[0], 1, 1e-6);
      o = run(db(0.5), db(1), db(0.75));
      near(o.pan[0], 0.6, 1e-6); near(o.spread[0], 0, 1e-6);
      o = run(-Infinity, -Infinity, -Infinity);
      eq(o.power[0], 0); eq(o.pan[0], 0); eq(o.spread[0], 0);
    });
    test('summarizeStagePart', () => {
      const bands = createStageBands(3);
      bands.power.set([1, 1, 0.001]); bands.pan.set([-0.5, 0.5, 1]); bands.spread.set([0, 0, 0]);
      const centres = Float32Array.from([100, 400, 5000]);
      const s = summarizeStagePart(bands, centres, 0.01);
      near(s.pan, 0, 1e-6); near(s.panSpread, 0.5, 1e-6);
      near(s.log2Hz, (Math.log2(100) + Math.log2(400)) / 2, 1e-5);
      near(s.log2HzSpread, (Math.log2(400) - Math.log2(100)) / 2, 1e-5);
      near(s.powerDb, 10 * Math.log10(2), 1e-6);
      const quiet = summarizeStagePart(bands, centres, 10);
      eq(quiet, { powerDb: -Infinity, pan: 0, panSpread: 0, log2Hz: 0, log2HzSpread: 0 });
    });

    // stemsMachine: the session from open to running, and every way out
    test('stemsMachine', () => {
      const ok = { kind: 'ok', delayS: 3.53, slowestMs: 530 };
      let s = r(STEMS_CLOSED, { kind: 'open' });                   eq(s, { kind: 'preparing' });
      s = r(s, { kind: 'downloading', receivedBytes: 1, totalBytes: 287214824 }); eq(s.kind, 'downloading');
      s = r(s, { kind: 'starting' });                              eq(s, { kind: 'preparing' });
      eq(stemsEngineDelayS(s), null); eq(stemsDelayMs(s), 0);      // audio stays live while preparing
      s = r(s, { kind: 'measured', delay: ok });                   eq(s, { kind: 'filling', delayS: 3.53 });
      eq(stemsEngineDelayS(s), 3.53); eq(stemsDelayMs(s), 3530);
      s = r(s, { kind: 'player-started' });                        eq(s, { kind: 'filling', delayS: 3.53 });
      s = r(s, { kind: 'stems-started' });                         eq(s, { kind: 'running', delayS: 3.53, late: false });
      s = r(s, { kind: 'late', late: true });                      eq(s, { kind: 'running', delayS: 3.53, late: true });
      eq(r(s, { kind: 'late', late: false }).late, false);
      // rebuild-refills: a new player starts from empty again
      eq(r(s, { kind: 'player-started' }), { kind: 'filling', delayS: 3.53 });
      eq(r({ kind: 'filling', delayS: 3.53 }, { kind: 'late', late: true }), { kind: 'running', delayS: 3.53, late: true });
      eq(r({ kind: 'preparing' }, { kind: 'measured', delay: { kind: 'too-slow', slowestMs: 1600 } }), { kind: 'too-slow', slowestMs: 1600 });
      eq(r({ kind: 'running', delayS: 3.53, late: false }, { kind: 'failed', message: 'x' }), { kind: 'error', message: 'x' });
      eq(r({ kind: 'error', message: 'x' }, { kind: 'stems-started' }), { kind: 'error', message: 'x' });
      eq(r({ kind: 'preparing' }, { kind: 'unsupported', reason: 'y' }), { kind: 'unsupported', reason: 'y' });
      eq(r({ kind: 'running', delayS: 3.53, late: true }, { kind: 'close' }), STEMS_CLOSED);
      eq(r(STEMS_CLOSED, { kind: 'stems-started' }), STEMS_CLOSED);   // stragglers after close
      eq(r(STEMS_CLOSED, { kind: 'failed', message: 'x' }), STEMS_CLOSED);
      // reopen-resets: no delay survives a close
      eq(r(r({ kind: 'running', delayS: 3.53, late: true }, { kind: 'close' }), { kind: 'open' }), { kind: 'preparing' });
      // D is fixed for the session: a duplicate open re-sends ready, and that must not re-measure it
      const filling = { kind: 'filling', delayS: 3.53 };
      const running = { kind: 'running', delayS: 3.53, late: false };
      for (const held of [filling, running]) {
        eq(r(held, { kind: 'measured', delay: { kind: 'ok', delayS: 4.5, slowestMs: 1500 } }), held);
        eq(r(held, { kind: 'measured', delay: { kind: 'too-slow', slowestMs: 1600 } }), held);
        eq(r(held, { kind: 'starting' }), held);
        eq(r(held, { kind: 'downloading', receivedBytes: 1, totalBytes: 2 }), held);
      }
      // terminal messages ignore everything but close
      for (const t of [{ kind: 'too-slow', slowestMs: 1600 }, { kind: 'unsupported', reason: 'y' }, { kind: 'error', message: 'x' }]) {
        eq(r(t, { kind: 'open' }), t);
        eq(r(t, { kind: 'failed', message: 'z' }), t);
        eq(r(t, { kind: 'close' }), STEMS_CLOSED);
        eq(isStemsOpen(t), true);
      }
      eq(isStemsOpen(STEMS_CLOSED), false);
      // the engine unwires to live in anything but filling and running
      eq(stemsEngineDelayS({ kind: 'running', delayS: 3.53, late: true }), 3.53);
      eq(stemsEngineDelayS({ kind: 'error', message: 'x' }), null);
    });
    test('stemsButtonState', () => {
      const base = { supported: true, hasInput: true, live: true, learnerActive: false, autoDjOn: false, mixing: false };
      eq(stemsButtonState(base), { kind: 'enabled' });
      eq(stemsButtonState({ ...base, mixing: true }), { kind: 'disabled', reason: 'Stems is off until the mix finishes' });
      // Auto DJ outranks a Mix now: switching it off is something to do, and the run then ends by itself
      eq(stemsButtonState({ ...base, autoDjOn: true, mixing: true }), { kind: 'disabled', reason: 'Turn off Auto DJ to use Stems' });
      eq(stemsButtonState({ ...base, supported: false, learnerActive: true }), { kind: 'hidden' });
      eq(stemsButtonState({ ...base, learnerActive: true, autoDjOn: true }), { kind: 'disabled', reason: 'Stems is off while Learn playlists runs' });
      eq(stemsButtonState({ ...base, autoDjOn: true }), { kind: 'disabled', reason: 'Turn off Auto DJ to use Stems' });
      eq(stemsButtonState({ ...base, hasInput: false, live: false }), { kind: 'disabled', reason: 'Choose an audio source to use Stems' });
      eq(stemsButtonState({ ...base, live: false }), { kind: 'disabled', reason: 'Turn on Live to use Stems' });
      // A run or Auto DJ outranks a missing source or Live: choosing one would not enable the button
      eq(stemsButtonState({ ...base, hasInput: false, live: false, learnerActive: true }), { kind: 'disabled', reason: 'Stems is off while Learn playlists runs' });
      eq(stemsButtonState({ ...base, hasInput: false, live: false, autoDjOn: true }), { kind: 'disabled', reason: 'Turn off Auto DJ to use Stems' });
      eq(stemsButtonState({ ...base, hasInput: false, live: false, mixing: true }), { kind: 'disabled', reason: 'Stems is off until the mix finishes' });
    });

    // stemsFrames: the wire format, byte for byte, then reassembly
    test('encodeAudio', () => {
      const frame = encodeAudio(1234567, new Float32Array([0.5, -0.5]));
      eq(frame.length, 21);
      const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      eq(frame[0], 0x01);
      eq(view.getUint32(1, true), 16);
      eq(view.getFloat64(5, true), 1234567);
      eq(view.getFloat32(13, true), 0.5);
      eq(view.getFloat32(17, true), -0.5);
    });
    test('encodeReset', () => {
      const frame = encodeReset(48000, 7);
      eq(frame.length, 17);
      const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      eq(frame[0], 0x02);
      eq(view.getUint32(1, true), 12);
      eq(view.getFloat64(5, true), 48000);
      eq(view.getUint32(13, true), 7);
    });
    const floats = new Float32Array(16).map((_, i) => i * 0.25 - 1);
    const stemsFrame = new Uint8Array(5 + 16 + 64);
    {
      const v = new DataView(stemsFrame.buffer);
      stemsFrame[0] = FRAME_STEMS;
      v.setUint32(1, 16 + 64, true);
      v.setUint32(5, 7, true);
      v.setFloat64(9, 96000, true);
      v.setUint32(17, 2, true);
      stemsFrame.set(new Uint8Array(floats.buffer), 21);
    }
    const statusJson = new TextEncoder().encode('{"ready":true,"warmupMs":[1,2]}');
    const statusFrame = new Uint8Array(5 + statusJson.length);
    statusFrame[0] = FRAME_STATUS;
    new DataView(statusFrame.buffer).setUint32(1, statusJson.length, true);
    statusFrame.set(statusJson, 5);
    const both = new Uint8Array([...stemsFrame, ...statusFrame]);
    const expectedFrames = [
      { kind: 'stems', generation: 7, startFrame: 96000, frames: 2, planar: floats },
      { kind: 'status', status: { ready: true, warmupMs: [1, 2] } },
    ];
    const feed = (bytes, size) => {
      const reader = new FrameReader();
      const got = [];
      for (let i = 0; i < bytes.length; i += size) got.push(...reader.push(bytes.subarray(i, i + size)));
      return got;
    };
    test('FrameReader 3-byte chunks', () => {
      eq(feed(both, 3).map((f) => (f.kind === 'stems' ? { ...f, planar: [...f.planar] } : f)), expectedFrames.map((f) => (f.kind === 'stems' ? { ...f, planar: [...floats] } : f)));
    });
    test('FrameReader two frames in one chunk', () => {
      eq(feed(both, both.length).length, 2);
    });
    test('unaligned-floats', () => {
      const shifted = new Uint8Array(both.length + 1);
      shifted.set(both, 1);
      const got = feed(shifted.subarray(1), 7);
      eq([...got[0].planar], [...floats]);
      eq(got[0].planar.byteOffset, 0);
    });
    test('FrameReader holds a partial final frame', () => {
      eq(feed(stemsFrame.subarray(0, stemsFrame.length - 1), 11), []);
      eq(feed(stemsFrame.subarray(0, 3), 3), []);
    });
    test('FrameReader accepts a 768 kHz hop', () => {
      // 16 + 32 x 1,536,000 bytes: a legitimate frame, which a 16 MiB cap refused.
      const header = new Uint8Array([FRAME_STEMS, 0, 0, 0, 0]);
      new DataView(header.buffer).setUint32(1, 16 + 32 * 1536000, true);
      eq(new FrameReader().push(header), []);
    });
    test('FrameReader refuses an oversized length', () => {
      const bad = new Uint8Array([FRAME_STATUS, 0x00, 0x00, 0x00, 0x05]); // 80 MiB // 64 MiB + 16 MiB: over the cap
      let threw = false;
      try {
        new FrameReader().push(bad);
      } catch {
        threw = true;
      }
      eq(threw, true);
    });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// ── Part B: avstems --passthrough ─────────────────────────────────────────
//
// Passthrough swaps the model for fixed gains, so every stem has an exact
// expected value: k[i] × what was sent, at the same frame index. That checks
// the protocol, windowing, crossfades, resampling and lifecycle without the
// model. Nothing here opens an audio device: the helper only sees pipes.

const AVSTEMS = 'build/helpers/avstems';
/** k, in STEM_ORDER: passthrough's source i is k[i] × the mix. */
const PASSTHROUGH_GAINS = [0.1, 0.2, 0.3, 0.4];
const STEM_NAMES = ['drums', 'bass', 'other', 'vocals'];
const FRAME_AUDIO = 0x01;
const FRAME_RESET = 0x02;
const FRAME_STEMS = 0x81;
const FRAME_STATUS = 0x82;
const SIGNAL_HZ = [110, 440, 1234.5, 5000, 15000];
const SIGNAL_AMPLITUDES = [0.2, 0.15, 0.1, 0.05, 0.02];
const BLOCK_FRAMES = 2048;
const STEP_S = 0.5;
const QUIET_MS = 100;
/** A helper that never pauses for QUIET_MS would otherwise hang part B
 *  instead of failing it. */
const QUIET_TIMEOUT_MS = 10000;
const EXIT_WITHIN_MS = 2000;
/** A write the helper does not take within this has stopped reading stdin. */
const SEND_TIMEOUT_MS = 5000;
/** Not 0: stems indexed from 0 instead of the origin would still tile. */
const ORIGIN_FRAME = 1234567;

/** Interleaved L,R: L = Σ a_j sin(2π f_j t + φ_j), R the same with φ_j + π/3. */
function makeSignal(rate, seconds, phase) {
  const frames = Math.round(rate * seconds);
  const out = new Float32Array(frames * 2);
  for (let n = 0; n < frames; n++) {
    const t = n / rate;
    let l = 0;
    let r = 0;
    for (let j = 0; j < SIGNAL_HZ.length; j++) {
      const x = 2 * Math.PI * SIGNAL_HZ[j] * t + phase(j);
      l += SIGNAL_AMPLITUDES[j] * Math.sin(x);
      r += SIGNAL_AMPLITUDES[j] * Math.sin(x + Math.PI / 3);
    }
    out[2 * n] = l;
    out[2 * n + 1] = r;
  }
  return out;
}

// Frames are [u8 type][u32 payload length][payload], all little-endian, which
// is also the byte order of a Float32Array on both Apple architectures.
function encodeFrame(type, payload) {
  const frame = Buffer.alloc(5 + payload.length);
  frame[0] = type;
  frame.writeUInt32LE(payload.length, 1);
  payload.copy(frame, 5);
  return frame;
}
function resetFrame(sampleRate, generation) {
  const payload = Buffer.alloc(12);
  payload.writeDoubleLE(sampleRate, 0);
  payload.writeUInt32LE(generation, 8);
  return encodeFrame(FRAME_RESET, payload);
}
function audioFrame(startFrame, interleaved) {
  const payload = Buffer.alloc(8 + interleaved.byteLength);
  payload.writeDoubleLE(startFrame, 0);
  Buffer.from(interleaved.buffer, interleaved.byteOffset, interleaved.byteLength).copy(payload, 8);
  return encodeFrame(FRAME_AUDIO, payload);
}

/** Never throws: it runs in a stdout callback, where a throw would end the
 *  check without stopping its helpers. A test fails on `malformed` instead. */
function decodeFrame(type, body) {
  if (type === FRAME_STEMS) {
    const frames = body.length >= 16 ? body.readUInt32LE(12) : -1;
    if (body.length !== 16 + frames * 32) return { kind: 'malformed', detail: `a STEMS payload of ${body.length} bytes` };
    return {
      kind: 'stems',
      generation: body.readUInt32LE(0),
      start: body.readDoubleLE(4),
      frames,
      // Copied out: a Float32Array needs 4-byte alignment, which a slice of
      // the frame does not have.
      planes: new Float32Array(body.buffer.slice(body.byteOffset + 16, body.byteOffset + body.length)),
    };
  }
  if (type === FRAME_STATUS) {
    try {
      return { kind: 'status', status: JSON.parse(body.toString('utf8')) };
    } catch {
      return { kind: 'malformed', detail: `a STATUS that is not JSON: ${body.toString('utf8')}` };
    }
  }
  return { kind: 'malformed', detail: `unknown frame type 0x${type.toString(16)}` };
}

/** Reassembles frames from stdout chunks. A STEMS frame runs to megabytes, so
 *  it is filled in place: concatenating per 64 KB chunk would be quadratic. */
function frameReader(onFrame) {
  let header = Buffer.alloc(0);
  let type = 0;
  let body = null;
  let filled = 0;
  return (chunk) => {
    let at = 0;
    while (at < chunk.length) {
      if (!body) {
        const take = Math.min(5 - header.length, chunk.length - at);
        header = Buffer.concat([header, chunk.subarray(at, at + take)]);
        at += take;
        if (header.length < 5) return;
        type = header[0];
        body = Buffer.alloc(header.readUInt32LE(1));
        filled = 0;
        header = Buffer.alloc(0);
      }
      const take = Math.min(body.length - filled, chunk.length - at);
      chunk.copy(body, filled, at, at + take);
      filled += take;
      at += take;
      if (filled === body.length) {
        onFrame(type, body);
        body = null;
      }
    }
  };
}

/** Every helper parts B and C start, so a failed assertion cannot leave one running. */
const helpers = new Set();

function startHelper(args = ['run', '--passthrough']) {
  const child = spawn(AVSTEMS, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  const h = { child, frames: [], lastOutputMs: performance.now(), exit: null, closed: false, error: null, stderr: '' };
  helpers.add(h);
  h.exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      h.exit = { code, signal, atMs: performance.now() };
      resolve();
    });
  });
  // 'close', not 'exit': it waits for stdout to end, so every frame is in.
  h.done = new Promise((resolve) => {
    child.on('close', () => {
      h.closed = true;
      resolve();
    });
    child.on('error', (err) => {
      h.error = err;
      h.closed = true;
      resolve();
    });
  });
  // A refused frame ends the helper while frames may still be in flight to
  // it. That EPIPE is expected: the refusal is read from stdout.
  child.stdin.on('error', () => {});
  child.stderr.on('data', (data) => {
    h.stderr += data;
  });
  // Stamped on arrival: part C's keeps-up compares it with when the audio went.
  const read = frameReader((type, body) => {
    const frame = decodeFrame(type, body);
    frame.atMs = performance.now();
    h.frames.push(frame);
  });
  child.stdout.on('data', (chunk) => {
    h.lastOutputMs = performance.now();
    read(chunk);
  });
  return h;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const statuses = (h) => h.frames.filter((f) => f.kind === 'status').map((f) => f.status);
const stemsOf = (h, generation) => h.frames.filter((f) => f.kind === 'stems' && f.generation === generation);

function describeEnd(h) {
  if (h.error) return `could not run (${h.error.message})`;
  const how = h.exit?.signal ? `was killed by ${h.exit.signal}` : `exited ${h.exit?.code}`;
  const error = statuses(h).find((s) => s.error);
  return `${how}${error ? ` after ${JSON.stringify(error)}` : ''}${h.stderr.trim() ? `; stderr: ${h.stderr.trim()}` : ''}`;
}

async function waitUntil(h, condition, what, timeoutMs = 10000) {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (h.closed) fail(`the helper ${describeEnd(h)} before ${what}`);
    if (performance.now() > deadline) fail(`no ${what} within ${timeoutMs} ms`);
    await sleep(5);
  }
}

const ready = (h) => waitUntil(h, () => statuses(h).some((s) => s.ready === true), 'ready');

/** Resolves once the pipe has taken the frame, or the helper has gone. */
function send(h, frame) {
  return new Promise((resolve, reject) => {
    const what = current;
    const timer = setTimeout(() => reject(new CheckFailure(`${what}: the helper stopped reading stdin`)), SEND_TIMEOUT_MS);
    h.child.stdin.write(frame, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Waits until the helper has written nothing for QUIET_MS. */
async function quiet(h) {
  const since = performance.now();
  for (;;) {
    const now = performance.now();
    const idleMs = now - Math.max(h.lastOutputMs, since);
    if (idleMs >= QUIET_MS || h.closed) return;
    if (now - since >= QUIET_TIMEOUT_MS) fail(`the helper never paused for ${QUIET_MS} ms in ${QUIET_TIMEOUT_MS} ms`);
    await sleep(QUIET_MS - idleMs);
  }
}

/** Sends `signal` from `origin` in BLOCK_FRAMES-frame AUDIO frames. With
 *  `onStep` it goes STEP_S at a time, waits for quiet after each step, and
 *  reports F, the frames sent so far, and E, the end of the stems received,
 *  both as frame indices. Without it, everything goes at once. */
async function sendSignal(h, signal, rate, origin, generation, onStep) {
  const total = signal.length / 2;
  const stepFrames = onStep ? Math.round(rate * STEP_S) : total;
  let sent = 0;
  while (sent < total) {
    const stepEnd = Math.min(total, sent + stepFrames);
    while (sent < stepEnd) {
      const n = Math.min(BLOCK_FRAMES, stepEnd - sent);
      await send(h, audioFrame(origin + sent, signal.subarray(2 * sent, 2 * (sent + n))));
      sent += n;
    }
    if (onStep) {
      await quiet(h);
      const last = stemsOf(h, generation).at(-1);
      onStep(origin + sent, last ? last.start + last.frames : origin);
    }
  }
}

/** Closes stdin, which ends the helper, and waits until every frame is in. */
async function finish(h) {
  h.child.stdin.end();
  await Promise.race([h.done, sleep(EXIT_WITHIN_MS)]);
  if (!h.closed) fail(`the helper was still running ${EXIT_WITHIN_MS} ms after stdin closed`);
  const bad = h.frames.find((f) => f.kind === 'malformed');
  if (bad) fail(`the helper wrote ${bad.detail}`);
}

/** Fails unless every frame of `stems` is k[i] × `signal` within `tolerance`.
 *  Non-finite samples fail outright, so a NaN cannot pass a comparison. */
function expectExact(stems, signal, origin, tolerance) {
  let worst = { error: 0, frame: -1, stem: '' };
  for (const s of stems) {
    for (let j = 0; j < s.frames; j++) {
      const n = s.start - origin + j;
      if (2 * n + 1 >= signal.length) fail(`stems came back for frame ${n}, which was never sent`);
      for (let i = 0; i < 4; i++) {
        for (let c = 0; c < 2; c++) {
          const got = s.planes[(2 * i + c) * s.frames + j];
          if (!Number.isFinite(got)) fail(`${STEM_NAMES[i]} is ${got} at frame ${n}`);
          const error = Math.abs(got - PASSTHROUGH_GAINS[i] * signal[2 * n + c]);
          if (error > worst.error) worst = { error, frame: n, stem: STEM_NAMES[i] };
        }
      }
    }
  }
  if (worst.error > tolerance) fail(`${worst.stem} is off by ${worst.error} at frame ${worst.frame}; limit ${tolerance}`);
}

function expectTiling(stems, origin) {
  if (stems.length === 0) fail('no STEMS frames came back');
  let expected = origin;
  for (const s of stems) {
    if (s.start !== expected) fail(`a STEMS frame starts at ${s.start}, expected ${expected}`);
    expected = s.start + s.frames;
  }
}

async function passthroughAt(rate) {
  const signal = makeSignal(rate, 20, (j) => j);
  const h = startHelper();
  await test(`ready-reported (${rate} Hz)`, async () => {
    await waitUntil(h, () => statuses(h).length > 0, 'a STATUS');
    const first = statuses(h)[0];
    const ok = first.ready === true && Array.isArray(first.warmupMs) && first.warmupMs.length === 4
      && first.warmupMs.every((ms) => Number.isFinite(ms) && ms >= 0);
    if (!ok) fail(`the first STATUS was ${JSON.stringify(first)}`);
  });
  const steps = [];
  await test(`streaming (${rate} Hz)`, async () => {
    await send(h, resetFrame(rate, 1));
    await sendSignal(h, signal, rate, ORIGIN_FRAME, 1, (F, E) => steps.push({ F, E }));
    await finish(h);
  });
  const stems = stemsOf(h, 1);
  test(`contiguous (${rate} Hz)`, () => expectTiling(stems, ORIGIN_FRAME));
  test(`passthrough-exact (${rate} Hz)`, () => {
    if (rate === 44100) {
      // 1e-6 catches a crossfade ramp one frame out, which is off by up to
      // 9.4e-6 and passed at 1e-5. A correct helper is within 3e-8.
      expectExact(stems, signal, ORIGIN_FRAME, 1e-6);
      return;
    }
    // Resampled: compared by error power, away from the edges, where the
    // converters see the signal start from silence and stop mid-filter.
    const last = stems.at(-1);
    const end = last.start + last.frames - ORIGIN_FRAME;
    const edge = Math.round(0.1 * rate);
    const errorPower = [0, 0, 0, 0];
    const stemPower = [0, 0, 0, 0];
    for (const s of stems) {
      for (let j = 0; j < s.frames; j++) {
        const n = s.start - ORIGIN_FRAME + j;
        if (n < edge || n >= end - edge) continue;
        for (let i = 0; i < 4; i++) {
          for (let c = 0; c < 2; c++) {
            const want = PASSTHROUGH_GAINS[i] * signal[2 * n + c];
            const got = s.planes[(2 * i + c) * s.frames + j];
            if (!Number.isFinite(got)) fail(`${STEM_NAMES[i]} is ${got} at frame ${n}`);
            errorPower[i] += (got - want) ** 2;
            stemPower[i] += want ** 2;
          }
        }
      }
    }
    for (let i = 0; i < 4; i++) {
      const db = 10 * Math.log10(errorPower[i] / stemPower[i]);
      if (!(db <= -40)) fail(`${STEM_NAMES[i]}'s error is ${db.toFixed(1)} dB against the stem; limit -40 dB`);
    }
  });
  test(`lag-bounded (${rate} Hz)`, () => {
    const limit = Math.ceil(2.75 * rate) + 512;
    for (const { F, E } of steps) {
      if (E > F) fail(`stems reached frame ${E} with only ${F} sent`);
      if (F - E > limit) fail(`stems trailed input by ${F - E} frames at ${F - ORIGIN_FRAME} sent; limit ${limit}`);
    }
  });
}

async function resetStartsNewTimeline() {
  const first = makeSignal(48000, 5, (j) => j);
  const second = makeSignal(44100, 6, (j) => 2 * j);
  const h = startHelper();
  await test('reset-starts-new-timeline', async () => {
    await ready(h);
    await send(h, resetFrame(48000, 1));
    // No pause before the RESET: it lands while generation 1's windows are
    // still queued or computing, which is the case that must not leak.
    await sendSignal(h, first, 48000, ORIGIN_FRAME, 1);
    await send(h, resetFrame(44100, 2));
    await sendSignal(h, second, 44100, 0, 2);
    await quiet(h);
    await finish(h);
    expectTiling(stemsOf(h, 2), 0);
    // 1e-6, as in passthrough-exact: catches a crossfade ramp one frame out.
    expectExact(stemsOf(h, 2), second, 0, 1e-6);
    const stems = h.frames.filter((f) => f.kind === 'stems');
    const late = stems.slice(stems.findIndex((f) => f.generation === 2)).find((f) => f.generation === 1);
    if (late) fail(`generation 1's stems from frame ${late.start} arrived after generation 2's`);
  });
}

/** A passthrough window took 1.4 ms on an M5, so a warm-up this long holds
 *  the compute queue for about 1.4 s, while both generations go out in under
 *  20 ms: generation 1's windows are cut, and the RESET and generation 2
 *  land, while those windows still wait behind it. */
const STALE_WARMUP_WINDOWS = 1000;

/** reset-starts-new-timeline cannot see a missing drop: windows run in order,
 *  so generation 1's always land before generation 2's either way. Here they
 *  are still queued when the RESET lands, so only the epoch checks keep
 *  them out. */
async function resetDropsStaleWindows() {
  const first = makeSignal(48000, 5, (j) => j);
  const second = makeSignal(44100, 6, (j) => 2 * j);
  const h = startHelper(['run', '--passthrough', '--warmup', String(STALE_WARMUP_WINDOWS)]);
  await test('reset-drops-stale-windows', async () => {
    await send(h, resetFrame(48000, 1));
    await sendSignal(h, first, 48000, ORIGIN_FRAME, 1);
    await send(h, resetFrame(44100, 2));
    await sendSignal(h, second, 44100, 0, 2);
    // A warm-up that ended first would have run generation 1's windows
    // before the RESET, and the test would pass without dropping anything.
    if (statuses(h).length > 0) fail(`the warm-up ended before generation 2 was sent, so nothing was left queued: ${JSON.stringify(statuses(h)[0])}`);
    await ready(h);
    await quiet(h);
    await finish(h);
    const stale = stemsOf(h, 1);
    if (stale.length > 0) fail(`generation 1 wrote ${stale.length} STEMS frames after the RESET, the first from frame ${stale[0].start - ORIGIN_FRAME}`);
    expectTiling(stemsOf(h, 2), 0);
    expectExact(stemsOf(h, 2), second, 0, 1e-6);
  });
}

async function refused(name, frames) {
  const h = startHelper();
  await test(name, async () => {
    await ready(h);
    for (const frame of frames) await send(h, frame);
    await Promise.race([h.done, sleep(EXIT_WITHIN_MS)]);
    if (!h.closed) fail(`the helper was still running ${EXIT_WITHIN_MS} ms after the bad frame`);
    const error = statuses(h).find((s) => s.error);
    if (error?.error !== 'protocol') fail(`expected a protocol error, got ${JSON.stringify(statuses(h))}`);
    if (h.exit?.code !== 1) fail(`the helper ${describeEnd(h)}, expected exit code 1`);
  });
}

async function exitsOn(name, stop, expectedCode) {
  const h = startHelper();
  await test(name, async () => {
    await ready(h);
    // Mid-stream, with a window run and input buffered, as at a real close.
    await send(h, resetFrame(48000, 1));
    await sendSignal(h, makeSignal(48000, 3, (j) => j), 48000, 0, 1);
    const stoppedMs = performance.now();
    stop(h);
    await Promise.race([h.exited, sleep(EXIT_WITHIN_MS)]);
    if (!h.exit) fail(`the helper was still running ${EXIT_WITHIN_MS} ms later`);
    const tookMs = h.exit.atMs - stoppedMs;
    if (tookMs > EXIT_WITHIN_MS) fail(`the helper took ${tookMs.toFixed(0)} ms to exit; limit ${EXIT_WITHIN_MS} ms`);
    if (expectedCode !== undefined && h.exit.code !== expectedCode) fail(`the helper ${describeEnd(h)}, expected exit code ${expectedCode}`);
  });
}

/** A failed assertion leaves its helper running. SIGTERM only: CLAUDE.md
 *  forbids SIGKILL on helpers, and these need nothing more. */
async function stopHelpers() {
  const left = [...helpers].filter((h) => !h.closed);
  for (const h of left) h.child.kill('SIGTERM');
  await Promise.race([Promise.all(left.map((h) => h.done)), sleep(EXIT_WITHIN_MS)]);
}

async function partB() {
  current = 'setup';
  if (!existsSync(AVSTEMS)) fail(`${AVSTEMS} is missing; run: bash scripts/build-helper.sh`);
  try {
    for (const rate of [44100, 48000, 96000]) await passthroughAt(rate);
    await resetStartsNewTimeline();
    await resetDropsStaleWindows();
    await refused('audio-before-reset-is-refused', [audioFrame(0, new Float32Array(BLOCK_FRAMES * 2))]);
    const block = new Float32Array(BLOCK_FRAMES * 2);
    await refused('gap-is-refused', [resetFrame(48000, 1), audioFrame(0, block), audioFrame(BLOCK_FRAMES + 128, block)]);
    await exitsOn('exits-on-eof', (h) => h.child.stdin.end(), 0);
    await exitsOn('exits-on-sigterm', (h) => h.child.kill('SIGTERM'));
  } finally {
    await stopHelpers();
  }
}

// ── Part C: avstems with the real model ───────────────────────────────────
//
// The spec's benchmark, rebuilt: mixes made from Apple Loops, so the true
// parts are known exactly, separated by HT-Demucs through the helper's own
// windowing, crossfades and resampling. Scores have to land within 1 dB of
// the benchmark's chosen-layout row, not on it: the AAC loops do not decode
// bit-identically twice. The model runs on the GPU; no audio device is
// opened, and the decoded loops in the temp dir are Apple's material, not
// captured audio.

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const ESBUILD = join(REPO_ROOT, 'node_modules/.bin/esbuild');

/** Where --fetch-model puts the model: the check's own, never the app's. */
const MODEL_CACHE_DIR = join(homedir(), 'Library/Caches/av-stems-check/htdemucs');
/** Where the app downloads it. userData is named after productName, "Electron". */
const APP_MODEL_DIR = join(homedir(), 'Library/Application Support/Electron/models/htdemucs');
const MODEL_FILES = ['htdemucs.mlmodelc', 'htdemucs.mlpackage'];
const LOOPS_DIR = '/Library/Audio/Apple Loops/Apple';
/** The spec's benchmark table, loop and gain. "Other" is the guitar plus the clav. */
const LOOPS = {
  drums: ['09 Disco Funk/Down With It Beat 01.caf', 0.8],
  bass: ['09 Disco Funk/Down With It Slap Bass 01.caf', 0.9],
  guitar: ['09 Disco Funk/Down With It Funk Guitar 01.caf', 0.6],
  clav: ['09 Disco Funk/Down With It Synth Clav.caf', 0.5],
  talkbox: ['09 Disco Funk/Down With It Vox Synth.caf', 0.9],
  gospel: ['Apple Loops for GarageBand/Gospel Improv 01.caf', 0.9],
};
const MIX_S = 40;
const MIX_PEAK = 0.9;
/** The benchmark's span: the whole mix except its first and last 7.8 s. */
const SCORE_FROM_S = 7.8;
const SCORE_TO_S = 32.2;
/** The benchmark's chosen-layout row, in STEM_ORDER. */
const BENCHMARK_SDR_DB = { gospel: [11.64, 9.87, 4.99, 13.16], talkbox: [11.88, 9.7, 0.78, 0.08] };
const SDR_TOLERANCE_DB = 1.0;
const SEAM_WINDOW_S = 0.5;
const SEAM_TOLERANCE_DB = 1.0;
const RECONSTRUCT_MIN_DB = 10;
const MODEL_WARMUP_WINDOWS = 4;
// The helper's layout (avstems.swift), in 44.1 kHz frames.
const SEPARATION_RATE_HZ = 44100;
const HOP_FRAMES = 88200;
const REGION_OFFSET_FRAMES = 66150;
const PLATEAU_HALF_FRAMES = 33075;
/** More than the output converter ever keeps back: at most 35 frames,
 *  measured (avstems.swift, Resampler). */
const RESAMPLER_HOLDBACK_FRAMES = 64;
/** A first run compiles the .mlpackage, then the GPU kernels: the spike's very
 *  first window took 12.9 s on its own. */
const MODEL_READY_TIMEOUT_MS = 300000;
/** From a timeline's last AUDIO. 20 windows at 1.5 s, the most one may take,
 *  come to 30 s. */
const STEMS_TIMEOUT_MS = 60000;

/** Bundles a TypeScript module for plain node and imports it. */
async function importBundle(work, source) {
  const out = join(work, `${basename(source, '.ts')}.mjs`);
  execFileSync(ESBUILD, [join(REPO_ROOT, source), '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`], { stdio: 'pipe' });
  return import(pathToFileURL(out).href);
}

/** The app's own download code, pointed at the pinned Hugging Face original
 *  and the same sha256, into the check's cache. */
async function fetchModel(work) {
  const { ensureStemsModel, MODEL_SOURCE_URL, MODEL_SHA256, MODEL_BYTES } = await importBundle(work, 'electron/stemsModel.ts');
  console.log(`fetching the model (${Math.round(MODEL_BYTES / 1e6)} MB) into ${MODEL_CACHE_DIR}`);
  const startMs = performance.now();
  await ensureStemsModel({
    dir: MODEL_CACHE_DIR,
    url: MODEL_SOURCE_URL,
    sha256: MODEL_SHA256,
    bytes: MODEL_BYTES,
    fetchImpl: fetch,
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  console.log(`model ready in ${((performance.now() - startMs) / 1000).toFixed(1)} s`);
}

const holdsModel = (dir) => MODEL_FILES.some((name) => existsSync(join(dir, name)));

/** A directory the user names is used or fails, never searched past:
 *  searching on could compile the app's own model folder in place, and would
 *  measure a model nobody asked for. Only the two defaults fall through to
 *  each other. */
function findModel() {
  for (const [name, dir] of [['--model-dir', options.modelDir], ['$STEMS_MODEL_DIR', process.env.STEMS_MODEL_DIR]]) {
    if (!dir) continue;
    if (!holdsModel(dir)) fail(`${name} ${dir} holds no ${MODEL_FILES.join(' or ')}`);
    return resolve(dir);
  }
  const found = [MODEL_CACHE_DIR, APP_MODEL_DIR].find(holdsModel);
  if (!found) fail('part C needs the model: rerun with --fetch-model (downloads 287 MB) or --model-dir <dir>');
  return found;
}

/** The samples of a WAV afconvert wrote as LEF32: its data chunk, interleaved L,R. */
function readWavData(path) {
  const file = readFileSync(path);
  for (let at = 12; at + 8 <= file.length; ) {
    const size = file.readUInt32LE(at + 4);
    if (file.toString('latin1', at, at + 4) === 'data') {
      // Copied out: a Float32Array needs 4-byte alignment.
      return new Float32Array(file.buffer.slice(file.byteOffset + at + 8, file.byteOffset + at + 8 + size));
    }
    at += 8 + size + (size & 1);
  }
  fail(`${path} has no data chunk`);
}

/** Decodes loops at `rate` the benchmark's way, afconvert straight to the rate. */
function decodeLoops(work, rate, names) {
  const dir = join(work, String(rate));
  mkdirSync(dir);
  const loops = {};
  for (const name of names) {
    const loop = join(LOOPS_DIR, LOOPS[name][0]);
    if (!existsSync(loop)) fail(`${loop} is missing: part C builds its mixes from Apple's loops`);
    const wav = join(dir, `${name}.wav`);
    execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEF32@${rate}`, '-c', '2', loop, wav], { stdio: 'pipe' });
    loops[name] = readWavData(wav);
  }
  return loops;
}

/** A loop tiled to `frames` and scaled by `gain`. */
function tile(loop, frames, gain) {
  const loopFrames = loop.length / 2;
  const out = new Float32Array(frames * 2);
  for (let n = 0; n < frames; n++) {
    const m = n % loopFrames;
    out[2 * n] = loop[2 * m] * gain;
    out[2 * n + 1] = loop[2 * m + 1] * gain;
  }
  return out;
}

/** Drums, bass, other and `vocals`, then one common factor on all of them so
 *  the mix peaks at MIX_PEAK. Parts and mix are interleaved L,R. */
function buildMix(loops, rate, vocals) {
  const frames = MIX_S * rate;
  const part = (name) => tile(loops[name], frames, LOOPS[name][1]);
  const clav = part('clav');
  const parts = [part('drums'), part('bass'), part('guitar').map((x, k) => x + clav[k]), part(vocals)];
  const mix = parts[0].map((x, k) => x + parts[1][k] + parts[2][k] + parts[3][k]);
  const scale = MIX_PEAK / mix.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0);
  return { mix: mix.map((x) => x * scale), parts: parts.map((p) => p.map((x) => x * scale)) };
}

/** Sends `signal` in BLOCK_FRAMES-frame AUDIO frames, each when its last frame
 *  would have been captured, and returns when each one went. */
async function sendPaced(h, signal, rate, origin) {
  const sends = [];
  const total = signal.length / 2;
  const startMs = performance.now();
  for (let sent = 0; sent < total; ) {
    const n = Math.min(BLOCK_FRAMES, total - sent);
    const waitMs = startMs + ((sent + n) / rate) * 1000 - performance.now();
    if (waitMs > 0) await sleep(waitMs);
    // Writes to a dead helper still call back (its EPIPE is swallowed), so
    // without this the loop would run out its 40 s before anything noticed.
    if (h.closed) fail(`the helper ${describeEnd(h)} during the paced run`);
    sends.push({ start: origin + sent, frames: n, atMs: performance.now() });
    await send(h, audioFrame(origin + sent, signal.subarray(2 * sent, 2 * (sent + n))));
    sent += n;
  }
  return sends;
}

/** Where a mix's stems end, counted from its origin, once every window its
 *  input completes has run. Window w runs once input reaches w·H at 44.1 kHz
 *  and makes frames final up to w·H − d + a, so 40 s, exactly 20 hops, ends
 *  at 39.25 s. Resampled, the input converter holds back the last few frames,
 *  so window 20 never runs (37.25 s), and the output converter keeps a few. */
function finalStemsEnd(rate) {
  const resampled = rate !== SEPARATION_RATE_HZ;
  const windows = (MIX_S * SEPARATION_RATE_HZ) / HOP_FRAMES - (resampled ? 1 : 0);
  const end = windows * HOP_FRAMES - REGION_OFFSET_FRAMES + PLATEAU_HALF_FRAMES;
  return resampled ? Math.floor((end * rate) / SEPARATION_RATE_HZ) - RESAMPLER_HOLDBACK_FRAMES : end;
}

function stemsEnd(h, generation) {
  const last = stemsOf(h, generation).at(-1);
  return last ? last.start + last.frames - ORIGIN_FRAME : 0;
}

/** One generation's STEMS frames as interleaved L,R per part, on the mix's frame indices. */
function assembleStems(stems, frames) {
  const parts = STEM_NAMES.map(() => new Float32Array(frames * 2));
  for (const s of stems) {
    for (let j = 0; j < s.frames; j++) {
      const n = s.start - ORIGIN_FRAME + j;
      for (let i = 0; i < 4; i++) {
        parts[i][2 * n] = s.planes[2 * i * s.frames + j];
        parts[i][2 * n + 1] = s.planes[(2 * i + 1) * s.frames + j];
      }
    }
  }
  return parts;
}

/** 10·log10(Σs² / Σ(s − ŝ)²) over frames [from, to), both channels in one sum. */
function sdr(truth, estimate, from, to) {
  let signal = 0;
  let error = 0;
  for (let k = 2 * from; k < 2 * to; k++) {
    signal += truth[k] ** 2;
    error += (truth[k] - estimate[k]) ** 2;
  }
  return 10 * Math.log10(signal / error);
}

async function partC() {
  current = 'setup';
  if (!existsSync(AVSTEMS)) fail(`${AVSTEMS} is missing; run: bash scripts/build-helper.sh`);
  const work = mkdtempSync(join(tmpdir(), 'stems-check-c-'));
  try {
    if (options.fetchModel) {
      current = 'fetch-model';
      await fetchModel(work);
      current = 'setup';
    }
    const modelDir = findModel();
    // Bundled here, not taken from part A's output, so --only C stands alone.
    const { computeStemsDelay, delayFrames } = await importBundle(work, 'src/audio/stemsTiming.ts');
    const at44 = decodeLoops(work, 44100, ['drums', 'bass', 'guitar', 'clav', 'talkbox', 'gospel']);
    const at48 = decodeLoops(work, 48000, ['drums', 'bass', 'guitar', 'clav', 'gospel']);
    const timelines = [
      { id: 'gospel-44k', rate: 44100, paced: false, expected: BENCHMARK_SDR_DB.gospel, ...buildMix(at44, 44100, 'gospel') },
      { id: 'talkbox-44k', rate: 44100, paced: false, expected: BENCHMARK_SDR_DB.talkbox, ...buildMix(at44, 44100, 'talkbox') },
      { id: 'gospel-48k', rate: 48000, paced: true, expected: BENCHMARK_SDR_DB.gospel, ...buildMix(at48, 48000, 'gospel') },
    ];
    console.log(`model: ${modelDir}`);
    const h = startHelper(['run', '--model', modelDir, '--warmup', String(MODEL_WARMUP_WINDOWS)]);

    let delay;
    await test('ready-reported', async () => {
      await waitUntil(h, () => statuses(h).length > 0, 'a STATUS', MODEL_READY_TIMEOUT_MS);
      const first = statuses(h)[0];
      const ok = first.ready === true && Array.isArray(first.warmupMs) && first.warmupMs.length === MODEL_WARMUP_WINDOWS
        && first.warmupMs.every((ms) => Number.isFinite(ms) && ms >= 0);
      if (!ok) fail(`the first STATUS was ${JSON.stringify(first)}`);
      delay = computeStemsDelay(first.warmupMs);
      if (delay.kind !== 'ok') fail(`computeStemsDelay(${show(first.warmupMs)}) is ${show(delay)}`);
      console.log(`warm-up: ${first.warmupMs.map((ms) => ms.toFixed(0)).join(', ')} ms; D = ${delay.delayS.toFixed(3)} s`);
    });

    await test('streaming', async () => {
      for (const [i, t] of timelines.entries()) {
        t.generation = i + 1;
        await send(h, resetFrame(t.rate, t.generation));
        if (t.paced) t.sends = await sendPaced(h, t.mix, t.rate, ORIGIN_FRAME);
        else await sendSignal(h, t.mix, t.rate, ORIGIN_FRAME, t.generation);
        // The next RESET drops whatever is still queued, so every window
        // this input completes has to be in first.
        const target = finalStemsEnd(t.rate);
        await waitUntil(h, () => stemsEnd(h, t.generation) >= target, `${t.id} stems through frame ${target}`, STEMS_TIMEOUT_MS);
      }
      await finish(h);
    });
    for (const t of timelines) test(`contiguous (${t.id})`, () => expectTiling(stemsOf(h, t.generation), ORIGIN_FRAME));

    // Every number first, so that a failed assertion still shows them all.
    for (const t of timelines) {
      t.stems = assembleStems(stemsOf(h, t.generation), t.mix.length / 2);
      t.from = Math.round(SCORE_FROM_S * t.rate);
      t.to = Math.round(SCORE_TO_S * t.rate);
      t.sdr = t.parts.map((truth, i) => sdr(truth, t.stems[i], t.from, t.to));
    }
    const windowMs = statuses(h).filter((s) => typeof s.window === 'number').map((s) => s.ms).sort((a, b) => a - b);
    const meanMs = windowMs.reduce((sum, ms) => sum + ms, 0) / windowMs.length;
    const p95Ms = windowMs[Math.min(windowMs.length - 1, Math.floor(windowMs.length * 0.95))];

    // Seams, on gospel at 44.1 kHz: window w hands over to window w + 1 half
    // a hop after its region's centre, at w·88200 − 22050, and the midpoint
    // between two handovers is the next region's centre.
    const gospel = timelines[0];
    const half = Math.round((SEAM_WINDOW_S * gospel.rate) / 2);
    const centres = (offset) => {
      const found = [];
      for (let w = 1; ; w++) {
        const c = w * HOP_FRAMES - REGION_OFFSET_FRAMES + offset;
        if (c + half > gospel.to) return found;
        if (c - half >= gospel.from) found.push(c);
      }
    };
    const boundaries = centres(HOP_FRAMES / 2);
    const midways = centres(HOP_FRAMES);
    const meanSdr = (i, at) => at.reduce((sum, c) => sum + sdr(gospel.parts[i], gospel.stems[i], c - half, c + half), 0) / at.length;
    const seams = STEM_NAMES.map((_, i) => ({ boundary: meanSdr(i, boundaries), midway: meanSdr(i, midways) }));
    const sum = gospel.stems[0].map((x, k) => x + gospel.stems[1][k] + gospel.stems[2][k] + gospel.stems[3][k]);
    const reconstructDb = sdr(gospel.mix, sum, gospel.from, gospel.to);

    const paced = timelines[2];
    const delayMs = (delayFrames(delay.delayS, paced.rate) / paced.rate) * 1000;
    current = 'keeps-up';
    let latest = null;
    for (const s of stemsOf(h, paced.generation)) {
      const sent = paced.sends.find((e) => s.start >= e.start && s.start < e.start + e.frames);
      if (!sent) fail(`a STEMS frame starts at frame ${s.start - ORIGIN_FRAME}, which was never sent`);
      const lateMs = s.atMs - (sent.atMs + delayMs);
      if (!latest || lateMs > latest.lateMs) latest = { lateMs, frame: s.start - ORIGIN_FRAME };
    }

    console.log(`windows: mean ${meanMs.toFixed(0)} ms, p95 ${p95Ms.toFixed(0)} ms over ${windowMs.length}`);
    for (const t of timelines) console.log(`sdr-${t.id}: ${STEM_NAMES.map((name, i) => `${name} ${t.sdr[i].toFixed(2)}`).join(', ')} dB`);
    console.log(`seam-free, across ${boundaries.length} crossfades / between them: ${STEM_NAMES.map((name, i) => `${name} ${seams[i].boundary.toFixed(2)} / ${seams[i].midway.toFixed(2)}`).join(', ')} dB`);
    console.log(`reconstructs: ${reconstructDb.toFixed(2)} dB`);
    console.log(`keeps-up: the closest STEMS frame came ${(-latest.lateMs).toFixed(0)} ms inside D (${delayMs.toFixed(0)} ms)`);

    for (const t of timelines) {
      test(`sdr-${t.id}`, () => {
        t.sdr.forEach((db, i) => {
          if (!(Math.abs(db - t.expected[i]) <= SDR_TOLERANCE_DB)) fail(`${STEM_NAMES[i]} scored ${db.toFixed(2)} dB, expected ${t.expected[i]} +/- ${SDR_TOLERANCE_DB}`);
        });
      });
    }
    test('seam-free', () => {
      seams.forEach(({ boundary, midway }, i) => {
        if (!(boundary >= midway - SEAM_TOLERANCE_DB)) fail(`${STEM_NAMES[i]} scored ${boundary.toFixed(2)} dB across crossfades and ${midway.toFixed(2)} dB between them; limit ${SEAM_TOLERANCE_DB} dB lower`);
      });
    });
    test('reconstructs', () => {
      if (!(reconstructDb >= RECONSTRUCT_MIN_DB)) fail(`the stems sum to the mix within ${reconstructDb.toFixed(2)} dB; limit ${RECONSTRUCT_MIN_DB} dB`);
    });
    test('keeps-up', () => {
      if (latest.lateMs > 0) fail(`the STEMS frame from frame ${latest.frame} arrived ${latest.lateMs.toFixed(0)} ms after its audio was sent plus D (${delayMs.toFixed(0)} ms)`);
    });
  } finally {
    await stopHelpers();
    rmSync(work, { recursive: true, force: true });
  }
}

// ── Part D: the player worklet ────────────────────────────────────────────
//
// The real `stems-player` processor, in an OfflineAudioContext in a hidden
// Electron window, under the app's own CSP: the processor loads from a blob:
// URL, and from 1.4.13 to 1.4.30 that policy refused every worklet while a
// page with no policy passed. Offline rendering is deterministic and opens no
// audio device. Every one of the six stereo outputs lands on its own pair of
// destination channels, so each is compared sample by sample against the
// stems and input the page made.
//
// Then the wiring, on the engine's graph in miniature: the player wired in as
// the Stems screen opens and out as it closes, each tap it moves on its own
// pair of channels, and the Mac's volume on either side of the player.

/** The page's script. It returns the results; it never decides pass or fail. */
const PLAYER_PROBE = `import {
  createStemsPlayer, delayFrames, wireStems, createCaptureProbe, applyCaptureCompensation, RISE_GUARD_S,
  createSpectrumAnalysers, connectSpectrumTaps, disconnectSpectrumTaps,
  createStageTaps, connectStageTaps, disconnectStageTaps,
  STAGE_FFT_SIZE, STAGE_LO_HZ, STAGE_HI_HZ, STAGE_BANDS_PER_OCTAVE,
  stageBandEdges, stageBandCentresHz, createStageBands, measureStageBands,
} from './player.js';

const RATE_HZ = 48000;
// 12 s, not 8: D is 3.53 s, so an 8 s render plays source frames up to only
// 4.47 s, and the late cases happen at 5 to 6 s.
const RENDER_S = 12;
const LENGTH = RENDER_S * RATE_HZ;
const D = delayFrames(3.53, RATE_HZ);
const GENERATION = 1;
const STEMS = 4;
const CHANNELS = 2;
const OUTPUTS = 2 + STEMS;
const TOLERANCE = 1e-6;
// Written out, not imported from stemsTiming, so a changed constant fails here.
const RAMP_FRAMES = 0.02 * RATE_HZ;
const BATCH_FRAMES = 2048;
const ENVELOPE_FRAMES = 480;
const ENVELOPE_FLOATS = 20;
const frameAt = (s) => Math.round(s * RATE_HZ);
// The late cases push nothing for source [STOP_S, RESUME_S).
const STOP_S = 5;
const RESUME_S = 6;
const LATE_FROM = frameAt(STOP_S) + D;
const LATE_TO = frameAt(RESUME_S) + D;
const UNITY = [1, 1, 1, 1];
const CUT = [1, 1, 0.5, 1];
// Unity is every gain exactly 1. 0.9999 is a slider left a hair off it. The
// nearest float32 below 1 is as close as a gain can come without being 1: an
// epsilon compare, the usual way to make an exact float compare "safe",
// treats it as unity where the session's own verdict does not.
const NEAR_UNITY = [1, 1, 1, 0.9999];
const NEAREST_BELOW_UNITY = [1, 1, 1, 1 - 2 ** -24];
// The most batches the player holds for a listener not yet registered: D + 1 s.
const INPUT_QUEUE_BATCHES = Math.ceil((D + RATE_HZ) / BATCH_FRAMES);
// The wiring runs' taps, each on its own pair of destination channels.
const TAPS = ['preamp', 'abRaw', 'measureTap', 'preEqTap', 'visualTap'];
// When a wiring run opens Stems, closes it, opens it again, turns the pre-EQ
// feed off or on, and closes it with the feed off, in seconds.
const WIRE_S = 1;
const UNWIRE_S = 4;
const REWIRE_S = 5;
const DETACH_S = 8;
// The spectrum's analysers: attached, read once, detached.
const SPECTRUM_ATTACH_S = 6;
const SPECTRUM_READ_S = 8;
const SPECTRUM_DETACH_S = 9;
const SPECTRUM_FFT = 4096;
// The capture probe's run: read in the fill, then with the fill over and every
// part at 0, then after the capture wedges into zeros with the parts at unity.
const ZERO_GAINS = [0, 0, 0, 0];
const PROBE_FILL_S = 2;
const PROBE_ZEROED_S = 5;
const PROBE_UNITY_S = 6;
const WEDGE_S = 7;
const PROBE_WEDGED_S = 8;
const PROBE_READS_S = [PROBE_FILL_S, PROBE_ZEROED_S, PROBE_WEDGED_S];
const ATTACH_S = 9;
const UNWIRE_DETACHED_S = 10;
// autoLevel and preamp at wire time. preEqTap sits behind both: 0.4.
const AUTO_LEVEL_GAIN = 0.5;
const PREAMP_GAIN = 0.8;
// The capture compensation glide's time constant, as the engine passes it:
// its PARAM_RAMP.
const COMPENSATION_TAU_S = 0.02;
// The Mac's volume runs. Turned down: BlackHole at 50% (the capture at 0.5,
// compensation 2) when Stems opens, down to 25% (0.25, compensation 4) at
// VOLUME_S, back up to 50% at VOLUME_BACK_S, and the screen closed at
// CLOSE_S, with that rise still waiting. Turned up: 25% to 50%, with
// BlackHole stepping READING_LATE_S before the compensation reaches the
// wiring at VOLUME_UP_S. Tracking lost: BlackHole held at 50% while the
// compensation falls to 1 at TRACKING_LOST_S. The last two close at
// CLOSE_AFTER_RISE_S, after their rise at D and RISE_GUARD_S. Turned down
// with the reading early: 50% to 25%, the compensation at VOLUME_S and
// BlackHole READING_LATE_S after it, closed at EARLY_CLOSE_S, then back up
// to 50% at CLOSED_MOVE_S with the screen closed. Powers of two, so lifting
// the capture back is exact in float32 and the comparisons can stay exact.
const MAC_HALF = 0.5;
const MAC_QUARTER = 0.25;
const VOLUME_S = 6;
const VOLUME_BACK_S = 8;
const CLOSE_S = 9;
const VOLUME_UP_S = 5;
const READING_LATE_S = 1024 / RATE_HZ;
const TRACKING_LOST_S = 5;
const CLOSE_AFTER_RISE_S = 11;
const EARLY_CLOSE_S = 10;
const CLOSED_MOVE_S = 11;
// The closed taps glide, and 25 time constants on are within float32 of
// where they are going: e^-25 is 1.4e-11.
const GLIDE_SETTLED_S = 25 * COMPENSATION_TAU_S;
// What RISE_GUARD_S has to cover, as measured: the separator's smear of a
// burst, 77 ms, and the render skew, 11 ms. See RISE_GUARD_S. The runs
// import the guard, so their windows alone would pass with a guard of 0.
const RISE_GUARD_FLOOR_S = 0.077 + 0.011;

/** mulberry32: seeded, so every run renders the same stems. */
function noise(seed, amplitude) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return amplitude * ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1);
  };
}
function sinePair(f1, a1, f2, a2, phase) {
  let k = 0;
  return () => {
    const t = k++ / RATE_HZ;
    return a1 * Math.sin(2 * Math.PI * f1 * t + phase) + a2 * Math.sin(2 * Math.PI * f2 * t + 2 * phase);
  };
}

// In STEM_ORDER (drums, bass, other, vocals), L then R.
const stems = [
  [noise(1, 0.15), noise(2, 0.15)],
  [sinePair(55, 0.12, 110, 0.06, 0), sinePair(55, 0.12, 110, 0.06, Math.PI / 3)],
  [sinePair(330, 0.08, 495, 0.05, 0.5), sinePair(330, 0.08, 495, 0.05, 0.5 + Math.PI / 3)],
  [noise(3, 0.1), noise(4, 0.1)],
].map((pair) => pair.map((next) => {
  const ch = new Float32Array(LENGTH);
  for (let k = 0; k < LENGTH; k++) ch[k] = next();
  return ch;
}));
// Their exact sum, so unity has nothing to hide behind.
const input = [0, 1].map((c) => {
  const ch = new Float32Array(LENGTH);
  for (let k = 0; k < LENGTH; k++) ch[k] = stems[0][c][k] + stems[1][c][k] + stems[2][c][k] + stems[3][c][k];
  return ch;
});
const inputBuffer = new AudioBuffer({ numberOfChannels: CHANNELS, length: LENGTH, sampleRate: RATE_HZ });
input.forEach((ch, c) => inputBuffer.copyToChannel(ch, c));

/** The wire layout: plane (stem * 2 + channel), each one chunk long. */
function planar(start, frames, sign) {
  const p = new Float32Array(STEMS * CHANNELS * frames);
  for (let i = 0; i < STEMS; i++) {
    for (let c = 0; c < CHANNELS; c++) {
      const plane = (i * CHANNELS + c) * frames;
      for (let j = 0; j < frames; j++) p[plane + j] = sign * stems[i][c][start + j];
    }
  }
  return p;
}

/**
 * One render. At each 1 s boundary t it suspends, pushes the stems for
 * source [t, t + 1 s) as generation pushFor(t) (null pushes nothing), applies
 * gainsAt(t) if there are any, and resumes. The stems run 1 s ahead of the
 * capture, so the ring never holds more than D + 1 s.
 *
 * With startS the player is only built and connected at that boundary, so
 * its first quantum, f0, is not frame 0. In the app it never is: a player
 * that counted frames from 0 instead of the context's frame would key its
 * batches where no stems ever land, and play the raw capture forever.
 *
 * With disconnectS the input is unplugged at that boundary, as a capture blip
 * can leave it: the player must carry on with silence rather than stall.
 *
 * inputListenS and eventListenS are the boundaries at which onInput and
 * onEvent are registered, from startS by default. In the app the session
 * registers them a React commit after the player exists, while the processor
 * posts from its first quantum. flushed and eventsFlushed count what was
 * handed over at registration: the queue flushes inside the call.
 *
 * latePush(t) names stems pushed at t as well, { fromS, seconds } of source,
 * as a helper that fell behind delivers them: partly played already.
 */
async function render(name, {
  pushFor = () => GENERATION, gainsAt = () => null, startS = 0, disconnectS = null,
  inputListenS = startS, eventListenS = startS, latePush = () => null,
} = {}) {
  const ctx = new OfflineAudioContext({ numberOfChannels: OUTPUTS * CHANNELS, length: LENGTH, sampleRate: RATE_HZ });
  ctx.destination.channelInterpretation = 'discrete';
  const merger = ctx.createChannelMerger(OUTPUTS * CHANNELS);
  merger.connect(ctx.destination);
  const source = new AudioBufferSourceNode(ctx, { buffer: inputBuffer });
  source.start(0);
  if (startS > 0) {
    // Chromium does not advance a source that nothing pulls. Left unconnected
    // until startS, it was measured playing the buffer from its first frame
    // from then on. Pulled through a silent gain, it keeps the context's
    // time, as the live capture does.
    const keepTime = new GainNode(ctx, { gain: 0 });
    source.connect(keepTime);
    keepTime.connect(ctx.destination);
  }

  const run = {
    name, f0: frameAt(startS), inputEnd: disconnectS === null ? LENGTH : frameAt(disconnectS),
    events: [], batches: [], out: [], flushed: 0, eventsFlushed: 0,
  };
  const errors = [];
  const lastEnvelope = (LENGTH - run.f0) / ENVELOPE_FRAMES / (ENVELOPE_FLOATS / STEMS);
  let envelopes = 0;
  let drained = () => {};
  const allIn = new Promise((resolve) => {
    drained = resolve;
  });
  let player = null;
  const start = async () => {
    player = await createStemsPlayer(ctx, { delayFrames: D, generation: GENERATION });
    for (let k = 0; k < OUTPUTS; k++) {
      const split = ctx.createChannelSplitter(CHANNELS);
      player.node.connect(split, k);
      for (let c = 0; c < CHANNELS; c++) split.connect(merger, c, k * CHANNELS + c);
    }
    source.connect(player.node);
  };
  const listen = (t) => {
    if (t === eventListenS) {
      player.onEvent((e) => {
        run.events.push(e);
        if (e.kind === 'envelope' && ++envelopes === lastEnvelope) drained();
      });
      run.eventsFlushed = run.events.length;
    }
    if (t === inputListenS) {
      player.onInput((startFrame, interleaved) => run.batches.push({ startFrame, interleaved }));
      run.flushed = run.batches.length;
    }
  };
  if (startS === 0) await start();
  // Registers the processor before rendering, so nothing has to load while
  // the context is suspended.
  else (await createStemsPlayer(ctx, { delayFrames: D, generation: GENERATION })).dispose();
  for (let t = 0; t < RENDER_S; t++) {
    ctx.suspend(t).then(async () => {
      if (t === startS && !player) await start();
      // The suspend at 0 comes before the first quantum, so a listener
      // registered here at startS 0 misses nothing even without the queue.
      if (player) listen(t);
      if (t === disconnectS) source.disconnect(player.node);
      if (player) {
        const generation = pushFor(t);
        if (generation !== null) {
          player.pushStems(generation, frameAt(t), frameAt(1), planar(frameAt(t), frameAt(1), generation === GENERATION ? 1 : -1));
        }
        const behind = latePush(t);
        if (behind) {
          const from = frameAt(behind.fromS);
          player.pushStems(GENERATION, from, frameAt(behind.seconds), planar(from, frameAt(behind.seconds), 1));
        }
        const gains = gainsAt(t);
        if (gains) player.setGains(gains, gains.every((g) => g === 1));
      }
      return ctx.resume();
    }).catch((e) => errors.push('the suspend at ' + t + ' s failed: ' + e));
  }
  const rendered = await ctx.startRendering();
  // Rendering can resolve with the worklet's last messages still crossing.
  // The final envelope goes out in the last quantum and the port keeps order,
  // so once it is in, everything posted before it is too.
  await Promise.race([allIn, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (player) player.dispose();
  if (errors.length > 0) throw new Error(name + ': ' + errors.join('; '));
  for (let ch = 0; ch < OUTPUTS * CHANNELS; ch++) run.out.push(rendered.getChannelData(ch));
  return run;
}

const outputAt = (run, k, c, n) => run.out[k * CHANNELS + c][n];
/** What the player was fed for source frame s: the input until it was unplugged. */
const rawOf = (run, c, s) => (s < run.inputEnd ? input[c][s] : 0);
function mixOf(gains, c, s) {
  let sum = 0;
  for (let i = 0; i < STEMS; i++) sum += gains[i] * stems[i][c][s];
  return sum;
}
/** What setGains promises: linear from the gains in force to the new ones
 *  over RAMP_FRAMES, from the frame the call was made at. */
function gainsAtFrame(changes, n) {
  let gains = UNITY;
  for (const change of changes) {
    if (n < change.frame) break;
    const x = Math.min(1, (n - change.frame) / RAMP_FRAMES);
    gains = gains.map((g, i) => g + (change.gains[i] - g) * x);
  }
  return gains;
}
const lateEvents = (run) => run.events.filter((e) => e.kind === 'late').map((e) => e.late);

/** Throws on the worst error over output frames [from, to), both channels.
 *  A sample that is not finite counts as infinitely wrong, so a NaN cannot
 *  compare its way through. want(c, s, n) gets the source frame s = n - D. */
function expectOutput(run, k, from, to, want, what) {
  let worst = { error: 0, n: -1, c: -1 };
  for (let n = from; n < to; n++) {
    for (let c = 0; c < CHANNELS; c++) {
      const got = outputAt(run, k, c, n);
      const error = Number.isFinite(got) ? Math.abs(got - want(c, n - D, n)) : Infinity;
      if (error > worst.error) worst = { error, n, c };
    }
  }
  if (worst.error > TOLERANCE) {
    throw new Error(run.name + ': ' + what + ' is off by ' + worst.error + ' at output frame ' + worst.n
      + ' (source ' + (worst.n - D) + ', channel ' + worst.c + '); limit ' + TOLERANCE);
  }
}
/** Silence is exact: the player writes zeros, so anything else leaked in. */
function expectSilent(run, k, from, to, what) {
  for (let n = from; n < to; n++) {
    for (let c = 0; c < CHANNELS; c++) {
      const got = outputAt(run, k, c, n);
      if (got !== 0) {
        throw new Error(run.name + ': ' + what + ' is ' + got + ' at output frame ' + n
          + ' (source ' + (n - D) + ', channel ' + c + '), not silence');
      }
    }
  }
}
function expectStems(run, from, to, what) {
  for (let i = 0; i < STEMS; i++) expectOutput(run, 2 + i, from, to, (c, s) => stems[i][c][s], 'output ' + (2 + i) + ' ' + what);
}
function expectLateEvents(run, expected) {
  const got = lateEvents(run);
  if (got.join() !== expected.join()) {
    throw new Error(run.name + ': late events were [' + got.join(', ') + '], expected [' + expected.join(', ') + ']');
  }
}
/** The batches must run unbroken from firstStart to the end of the render:
 *  contiguous, BATCH_FRAMES each, interleaved L, R, equal to what the player
 *  was fed. */
function expectBatches(run, firstStart) {
  const batches = run.batches;
  const expected = Math.floor((LENGTH - run.f0) / BATCH_FRAMES) - (firstStart - run.f0) / BATCH_FRAMES;
  if (batches.length !== expected) throw new Error(run.name + ': ' + batches.length + ' batches arrived, expected ' + expected);
  batches.forEach((batch, j) => {
    if (batch.startFrame !== firstStart + j * BATCH_FRAMES) {
      throw new Error(run.name + ': batch ' + j + ' starts at frame ' + batch.startFrame + ', expected ' + (firstStart + j * BATCH_FRAMES));
    }
    if (!(batch.interleaved instanceof Float32Array) || batch.interleaved.length !== BATCH_FRAMES * CHANNELS) {
      throw new Error(run.name + ': batch ' + j + ' is not ' + BATCH_FRAMES * CHANNELS + ' interleaved floats');
    }
    for (let f = 0; f < BATCH_FRAMES; f++) {
      for (let c = 0; c < CHANNELS; c++) {
        const got = batch.interleaved[f * CHANNELS + c];
        const want = rawOf(run, c, batch.startFrame + f);
        if (!(Math.abs(got - want) <= TOLERANCE)) {
          throw new Error(run.name + ': batch ' + j + ' holds ' + got + ' for frame ' + (batch.startFrame + f) + ', channel ' + c + '; the input is ' + want);
        }
      }
    }
  });
}
/** Every event, in order and exactly, as the reference run received them. */
function expectSameEvents(run, reference) {
  const describe = (e) => (e ? (e.kind === 'late' ? 'late: ' + e.late : e.kind) : 'missing');
  const count = Math.max(run.events.length, reference.events.length);
  for (let j = 0; j < count; j++) {
    const got = run.events[j];
    const want = reference.events[j];
    const same = got && want && got.kind === want.kind && (got.kind !== 'late' || got.late === want.late)
      && (got.kind !== 'envelope' || (got.points.length === want.points.length && got.points.every((v, i) => v === want.points[i])));
    if (!same) {
      throw new Error(run.name + ': event ' + j + ' is ' + describe(got) + ', where ' + reference.name
        + ', listening from the start, got ' + describe(want) + (got && want && got.kind === want.kind ? ' with other points' : ''));
    }
  }
}

/** Two players created at once on one fresh context, as a quick close and
 *  reopen can do. Counts how many times the module was added. */
async function createTwoAtOnce() {
  const ctx = new OfflineAudioContext({ numberOfChannels: CHANNELS, length: LENGTH, sampleRate: RATE_HZ });
  const worklet = ctx.audioWorklet;
  const addModule = worklet.addModule.bind(worklet);
  let adds = 0;
  worklet.addModule = (url, options) => {
    adds++;
    return addModule(url, options);
  };
  const settled = await Promise.allSettled([0, 1].map(() => createStemsPlayer(ctx, { delayFrames: D, generation: GENERATION })));
  for (const s of settled) if (s.status === 'fulfilled') s.value.dispose();
  return { settled, adds };
}

/**
 * One render of the engine's graph in miniature, built as useAudioEngine
 * builds it: source, inputGain, autoLevel, preamp, with abRaw and measureTap
 * off inputGain, preEqTap off preamp when attached, and visualTap off preamp,
 * where the rest of the sound path would be. Every gain is 1 unless named.
 * Each of TAPS lands on its own pair of destination channels.
 *
 * At each 1 s boundary t it suspends, runs at(t, rig), where rig.wire(gains)
 * makes a player at gains, CUT unless named, and wires it in, then pushes the
 * stems for [t, t + 1 s) to every player made so far. rig.nodes and rig.source
 * are the graph's own. CUT, not unity: the input is the stems' sum, so
 * at unity output 0 and output 1 carry the same samples, and no tap could
 * tell which of the two it hears. A player that has been unwired keeps
 * getting its stems and is disposed only after the render, so whatever
 * unwire leaves connected is heard. Each player's input batches are kept in
 * run.batches, in the order the players were made. A suspend that throws
 * still resumes, so the render ends and says why instead of timing out.
 *
 * With macVolume, a gain stands between the source and inputGain for the
 * Mac's volume, which BlackHole applies before the app sees a sample, as
 * rig.blackhole. The three compensation taps start at its compensation,
 * 1 / macVolume, where the engine holds them with the screen closed, and the
 * wiring is told the same. Only the volume runs have one: the capture probe's
 * run unplugs the source from inputGain itself.
 *
 * pushStems false pushes nothing, so with every part at unity output 0 plays
 * the raw input, late, as the player does when stems run late. That is the
 * stem mix at whatever level the player was fed, as the helper's stems
 * would be, where pushed stems are at full level whatever it was fed.
 */
async function renderWired(name, { autoLevelGain = 1, preampGain = 1, attached = false, macVolume = 1, pushStems = true, at }) {
  const ctx = new OfflineAudioContext({ numberOfChannels: TAPS.length * CHANNELS, length: LENGTH, sampleRate: RATE_HZ });
  ctx.destination.channelInterpretation = 'discrete';
  const merger = ctx.createChannelMerger(TAPS.length * CHANNELS);
  merger.connect(ctx.destination);
  const source = new AudioBufferSourceNode(ctx, { buffer: inputBuffer });
  const blackhole = macVolume === 1 ? null : new GainNode(ctx, { gain: macVolume });
  const compensation = 1 / macVolume;
  const nodes = {
    ctx,
    inputGain: new GainNode(ctx),
    autoLevel: new GainNode(ctx, { gain: autoLevelGain }),
    abRaw: new GainNode(ctx),
    measureTap: new GainNode(ctx, { gain: compensation }),
    preEqTap: new GainNode(ctx, { gain: compensation }),
    preamp: new GainNode(ctx, { gain: preampGain }),
    visualTap: new GainNode(ctx, { gain: compensation }),
    preEqAttached: attached,
    captureCompensation: compensation,
  };
  if (blackhole) {
    source.connect(blackhole);
    blackhole.connect(nodes.inputGain);
  } else {
    source.connect(nodes.inputGain);
  }
  nodes.inputGain.connect(nodes.autoLevel);
  nodes.autoLevel.connect(nodes.preamp);
  nodes.inputGain.connect(nodes.abRaw);
  nodes.inputGain.connect(nodes.measureTap);
  if (attached) nodes.preamp.connect(nodes.preEqTap);
  nodes.preamp.connect(nodes.visualTap);
  TAPS.forEach((tap, k) => {
    const split = ctx.createChannelSplitter(CHANNELS);
    nodes[tap].connect(split);
    for (let c = 0; c < CHANNELS; c++) split.connect(merger, c, k * CHANNELS + c);
  });
  source.start(0);

  const players = [];
  const batches = [];
  const rig = {
    ctx,
    nodes,
    source,
    blackhole,
    players,
    // What a case records in its at callback, handed back on the run.
    found: {},
    wiring: null,
    async wire(gains = CUT) {
      const player = await createStemsPlayer(ctx, { delayFrames: D, generation: GENERATION });
      // Its 20 ms ramp ends inside the fill, long before output 0 plays.
      player.setGains(gains, gains.every((g) => g === 1));
      const own = [];
      player.onInput((startFrame, interleaved) => own.push({ startFrame, interleaved }));
      batches.push(own);
      players.push(player);
      rig.wiring = wireStems(nodes, player);
    },
  };
  const errors = [];
  // Registers the processor before rendering, as render() does.
  (await createStemsPlayer(ctx, { delayFrames: D, generation: GENERATION })).dispose();
  for (let t = 0; t < RENDER_S; t++) {
    ctx.suspend(t).then(async () => {
      try {
        await at(t, rig);
        if (pushStems) for (const player of players) player.pushStems(GENERATION, frameAt(t), frameAt(1), planar(frameAt(t), frameAt(1), 1));
      } catch (e) {
        errors.push('the suspend at ' + t + ' s failed: ' + e);
      }
      return ctx.resume();
    }).catch((e) => errors.push('the suspend at ' + t + ' s failed: ' + e));
  }
  const rendered = await ctx.startRendering();
  for (const player of players) player.dispose();
  if (errors.length > 0) throw new Error(name + ': ' + errors.join('; '));
  const run = { name, out: [], batches, found: rig.found };
  for (let ch = 0; ch < TAPS.length * CHANNELS; ch++) run.out.push(rendered.getChannelData(ch));
  return run;
}

window.__run = async () => {
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push({ name, ok: true });
    } catch (e) {
      results.push({ name, ok: false, detail: String((e && e.message) || e) });
    }
  };
  try {
    const soloAndMute = [{ frame: frameAt(4), gains: [0, 0, 0, 1] }, { frame: frameAt(6), gains: [0, 1, 1, 1] }];
    const skipStop = (t) => (t === STOP_S ? null : GENERATION);
    const unity = await render('unity');
    const solo = await render('solo-then-mute', { gainsAt: (t) => soloAndMute.find((g) => g.frame === frameAt(t))?.gains ?? null });
    const lateUnity = await render('late-at-unity', { pushFor: skipStop });
    const lateCut = await render('late-not-at-unity', { pushFor: skipStop, gainsAt: (t) => (t === 0 ? CUT : null) });
    // Generation 2's stems are the true stems negated, so if one ever plays
    // it cannot pass for the late path's silence or for generation 1.
    const stale = await render('stale-generation', { pushFor: (t) => (t === STOP_S ? 2 : GENERATION) });
    const midStart = await render('started-mid-render', { startS: 2 });
    const unplugged = await render('input-disconnected', { disconnectS: 7 });
    // late-at-unity again, with nobody listening to the input until 4 s (93
    // batches in, inside the queue's cap) or to events until 11 s, after
    // stems-started at 3.53 s and both late transitions.
    const lateListener = await render('late-listener', { pushFor: skipStop, inputListenS: 4, eventListenS: 11 });
    // Nobody listening to the input until 10 s: 234 batches, more than the cap.
    const pastCap = await render('listener-past-cap', { inputListenS: 10 });
    // Source [5, 7 s) skipped, then pushed whole at 9 s: a helper that fell
    // behind and caught up. late-chunk-plays-its-tail says when it lands.
    const straddle = await render('late-chunk-straddles', {
      pushFor: (t) => (t === STOP_S || t === RESUME_S ? null : GENERATION),
      latePush: (t) => (t === 9 ? { fromS: STOP_S, seconds: 2 } : null),
    });
    // Late at 0.9999, then from 9 s, still late, at the nearest float32 below 1.
    const nearUnity = await render('late-near-unity', {
      pushFor: skipStop, gainsAt: (t) => (t === 0 ? NEAR_UNITY : t === 9 ? NEAREST_BELOW_UNITY : null),
    });
    // Gains ramping to and from unity inside the late window, at 9 s.
    const toUnity = await render('ramp-to-unity-while-late', { pushFor: skipStop, gainsAt: (t) => (t === 0 ? CUT : t === 9 ? UNITY : null) });
    const fromUnity = await render('ramp-from-unity-while-late', { pushFor: skipStop, gainsAt: (t) => (t === 9 ? CUT : null) });
    const concurrent = await createTwoAtOnce();
    // Stems opens at 1 s with the pre-EQ feed off, and AI Enhance turns it on at 9 s.
    const wired = await renderWired('wired', {
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire();
        if (t === ATTACH_S) rig.wiring.setPreEqAttached(true);
      },
    });
    // Opens at 1 s with the feed on and autoLevel and preamp off unity. The
    // feed goes off at 8 s, and Stems closes at 10 s with it still off.
    const wiredAttached = await renderWired('wired-attached', {
      autoLevelGain: AUTO_LEVEL_GAIN, preampGain: PREAMP_GAIN, attached: true,
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire();
        if (t === DETACH_S) rig.wiring.setPreEqAttached(false);
        if (t === UNWIRE_DETACHED_S) rig.wiring.unwire();
      },
    });
    // Opens at 0 and closes at 4 s, while the stem mix is playing. From the
    // close a constant goes into the old preampCopy: unwire also cuts the
    // copies' input, so without one a link left from preampCopy to preEqTap
    // would carry silence and pass.
    const unwired = await renderWired('unwired', {
      attached: true,
      at: async (t, rig) => {
        if (t === 0) await rig.wire();
        if (t === UNWIRE_S) {
          rig.wiring.unwire();
          const one = new ConstantSourceNode(rig.wiring.preampCopy.context, { offset: 1 });
          one.connect(rig.wiring.preampCopy);
          one.start();
        }
      },
    });
    // The same, then opens again at 5 s with a new player.
    const rewired = await renderWired('rewired', {
      attached: true,
      at: async (t, rig) => {
        if (t === 0 || t === REWIRE_S) await rig.wire();
        if (t === UNWIRE_S) rig.wiring.unwire();
      },
    });
    // Opens at 1 s. The Stems screen's four analysers go onto the player at
    // 6 s as the component puts them there, are read at 8 s, and come off at 9 s.
    const spectrum = await renderWired('spectrum', {
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire();
        if (t === SPECTRUM_ATTACH_S) {
          rig.found.analysers = createSpectrumAnalysers(rig.ctx);
          connectSpectrumTaps(rig.players[0].node, rig.found.analysers);
        }
        if (t === SPECTRUM_READ_S) {
          rig.found.endFrame = Math.round(rig.ctx.currentTime * RATE_HZ);
          rig.found.heard = rig.found.analysers.map((a) => {
            const data = new Float32Array(a.fftSize);
            a.getFloatTimeDomainData(data);
            return data;
          });
        }
        if (t === SPECTRUM_DETACH_S) disconnectSpectrumTaps(rig.players[0].node, rig.found.analysers);
      },
    });
    // The stage's taps, timed as the spectrum's: a mid analyser per stem, and
    // a left and a right through a splitter. Read at 8 s, time and frequency.
    const stage = await renderWired('stage', {
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire();
        if (t === SPECTRUM_ATTACH_S) {
          rig.found.taps = createStageTaps(rig.ctx);
          connectStageTaps(rig.players[0].node, rig.found.taps);
        }
        if (t === SPECTRUM_READ_S) {
          const { mid, left, right } = rig.found.taps;
          rig.found.endFrame = Math.round(rig.ctx.currentTime * RATE_HZ);
          const time = (list) => list.map((a) => {
            const data = new Float32Array(a.fftSize);
            a.getFloatTimeDomainData(data);
            return data;
          });
          const freq = (a) => {
            const data = new Float32Array(a.frequencyBinCount);
            a.getFloatFrequencyData(data);
            return data;
          };
          rig.found.time = { mid: time(mid), left: time(left), right: time(right) };
          // Drums (0) and bass (1): the noise and the sine pair.
          rig.found.freq = [0, 1].map((i) => ({ l: freq(left[i]), r: freq(right[i]), m: freq(mid[i]) }));
        }
        if (t === SPECTRUM_DETACH_S) disconnectStageTaps(rig.players[0].node, rig.found.taps);
      },
    });
    // The capture probe goes on with the graph, as the engine builds it, and
    // Stems opens at 1 s with every part at 0. Read in the fill and with every
    // part at 0, where the sound path is exact zeros. The parts go to unity at
    // 6 s, and at 7 s the capture wedges as the watchdog's device does: still
    // connected, delivering exact zeros. Read again at 8 s, while the sound
    // path still plays the music the player holds.
    const probed = await renderWired('capture-probe', {
      at: async (t, rig) => {
        if (t === 0) rig.found.probe = createCaptureProbe(rig.nodes.inputGain);
        if (t === WIRE_S) await rig.wire(ZERO_GAINS);
        if (t === PROBE_UNITY_S) rig.players[0].setGains(UNITY, true);
        if (t === WEDGE_S) {
          rig.source.disconnect(rig.nodes.inputGain);
          const zeros = new ConstantSourceNode(rig.ctx, { offset: 0 });
          zeros.connect(rig.nodes.inputGain);
          zeros.start();
        }
        if (PROBE_READS_S.includes(t)) {
          const data = new Float32Array(rig.found.probe.fftSize);
          rig.found.probe.getFloatTimeDomainData(data);
          (rig.found.reads ??= []).push({ t, endFrame: Math.round(rig.ctx.currentTime * RATE_HZ), data });
        }
      },
    });
    // The Mac's volume while Stems is open: 50% at the open, 25% from 6 s,
    // 50% again from 8 s, closed at 9 s before that rise is heard. A real
    // slider move lands on BlackHole and, a moment later, on the engine's
    // compensation; here both land in one quantum, so the lift on the way in
    // cancels BlackHole exactly. The pre-EQ feed is on and autoLevel and
    // preamp are at 1, so preEqTap reads like measureTap. Every compensation
    // goes through the engine's own branch.
    const volDown = await renderWired('volume-down', {
      attached: true,
      macVolume: MAC_HALF,
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire();
        if (t === VOLUME_S) {
          rig.found.movedS = rig.ctx.currentTime;
          rig.blackhole.gain.setValueAtTime(MAC_QUARTER, rig.ctx.currentTime);
          applyCaptureCompensation(rig.nodes, rig.wiring, 1 / MAC_QUARTER, COMPENSATION_TAU_S);
        }
        if (t === VOLUME_BACK_S) {
          rig.blackhole.gain.setValueAtTime(MAC_HALF, rig.ctx.currentTime);
          applyCaptureCompensation(rig.nodes, rig.wiring, 1 / MAC_HALF, COMPENSATION_TAU_S);
        }
        if (t === CLOSE_S) {
          rig.found.closedS = rig.ctx.currentTime;
          rig.wiring.unwire();
        }
      },
    });
    // Turned up, 25% to 50%, with the reading late as a real one is:
    // BlackHole steps READING_LATE_S before the compensation arrives, so what
    // was captured in between is the louder capture under the old, larger
    // lift. This run and the next play the raw input as the stem mix, at the
    // level the player was fed: see renderWired.
    const volUp = await renderWired('volume-up', {
      macVolume: MAC_QUARTER,
      pushStems: false,
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire(UNITY);
        if (t === VOLUME_UP_S - 1) {
          rig.found.steppedS = VOLUME_UP_S - READING_LATE_S;
          rig.blackhole.gain.setValueAtTime(MAC_HALF, rig.found.steppedS);
        }
        if (t === VOLUME_UP_S) {
          rig.found.movedS = rig.ctx.currentTime;
          applyCaptureCompensation(rig.nodes, rig.wiring, 1 / MAC_HALF, COMPENSATION_TAU_S);
        }
        if (t === CLOSE_AFTER_RISE_S) {
          rig.found.closedS = rig.ctx.currentTime;
          rig.wiring.unwire();
        }
      },
    });
    // The compensation falls to 1 with BlackHole still at 50%, as it does
    // when the volume watcher stops and the reading goes untracked.
    const lost = await renderWired('tracking-lost', {
      macVolume: MAC_HALF,
      pushStems: false,
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire(UNITY);
        if (t === TRACKING_LOST_S) {
          rig.found.lostS = rig.ctx.currentTime;
          applyCaptureCompensation(rig.nodes, rig.wiring, 1, COMPENSATION_TAU_S);
        }
        if (t === CLOSE_AFTER_RISE_S) {
          rig.found.closedS = rig.ctx.currentTime;
          rig.wiring.unwire();
        }
      },
    });
    // Turned down, 50% to 25%, with the reading early, as it can be when the
    // capture's path is the slower one: the compensation reaches the wiring
    // READING_LATE_S before BlackHole steps, so what is captured in between
    // is the louder capture under the new, larger lift. Closed, the volume
    // goes back to 50% through the engine's other branch, the taps' glide.
    const volEarly = await renderWired('volume-down-early', {
      attached: true,
      macVolume: MAC_HALF,
      pushStems: false,
      at: async (t, rig) => {
        if (t === WIRE_S) await rig.wire(UNITY);
        if (t === VOLUME_S) {
          rig.found.movedS = rig.ctx.currentTime;
          applyCaptureCompensation(rig.nodes, rig.wiring, 1 / MAC_QUARTER, COMPENSATION_TAU_S);
          rig.found.steppedS = VOLUME_S + READING_LATE_S;
          rig.blackhole.gain.setValueAtTime(MAC_QUARTER, rig.found.steppedS);
        }
        if (t === EARLY_CLOSE_S) {
          rig.found.closedS = rig.ctx.currentTime;
          rig.wiring.unwire();
        }
        if (t === CLOSED_MOVE_S) {
          rig.found.closedMoveS = rig.ctx.currentTime;
          rig.blackhole.gain.setValueAtTime(MAC_HALF, rig.ctx.currentTime);
          applyCaptureCompensation(rig.nodes, null, 1 / MAC_HALF, COMPENSATION_TAU_S);
        }
      },
    });
    const runs = [unity, solo, lateUnity, lateCut, stale, midStart, unplugged, lateListener, pastCap, straddle, nearUnity, toUnity, fromUnity];

    check('fill-is-silent', () => {
      for (const run of runs) for (let k = 0; k < OUTPUTS; k++) expectSilent(run, k, 0, run.f0 + D, 'output ' + k + ' in the fill');
    });
    check('delay-exact', () => {
      for (const run of [unity, midStart, unplugged]) {
        expectOutput(run, 0, run.f0 + D, LENGTH, (c, s) => mixOf(UNITY, c, s), 'output 0, the stem mix,');
        expectOutput(run, 1, run.f0 + D, LENGTH, (c, s) => rawOf(run, c, s), 'output 1, the raw input,');
        expectStems(run, run.f0 + D, LENGTH, 'against its stem');
        // Lateness is judged from f0 on: the fill has no stems and is not late.
        expectLateEvents(run, []);
      }
      // Unplugged, the delay line keeps time on silence.
      expectSilent(unplugged, 1, unplugged.inputEnd + D, LENGTH, 'output 1 once the input is unplugged');
    });
    check('unity-reconstructs', () => {
      for (const run of [unity, midStart]) expectOutput(run, 0, run.f0 + D, LENGTH, (c, s) => input[c][s], 'output 0 against the input');
    });
    check('solo-exact', () => {
      expectOutput(solo, 0, D, frameAt(4), (c, s) => mixOf(UNITY, c, s), 'output 0 before the solo');
      expectOutput(solo, 0, frameAt(4), frameAt(4.02), (c, s, n) => mixOf(gainsAtFrame(soloAndMute, n), c, s), 'output 0 in the ramp to the solo');
      expectOutput(solo, 0, frameAt(4.02), frameAt(6), (c, s) => stems[3][c][s], 'output 0 with vocals soloed');
      // Pre-gain: the spectrum still shows every part while one is soloed.
      expectStems(solo, D, LENGTH, 'while soloed or muted');
    });
    check('mute-exact', () => {
      expectOutput(solo, 0, frameAt(6), frameAt(6.02), (c, s, n) => mixOf(gainsAtFrame(soloAndMute, n), c, s), 'output 0 in the ramp to the mute');
      expectOutput(solo, 0, frameAt(6.02), LENGTH, (c, s) => mixOf([0, 1, 1, 1], c, s), 'output 0 with drums muted');
    });
    check('late-unity-plays-raw', () => {
      const lateTrue = lateEvents(lateUnity).filter((late) => late).length;
      if (lateTrue !== 1) throw new Error(lateUnity.name + ': ' + lateTrue + ' late: true events, expected exactly 1');
      // Late begins where the stems stop, not when a later chunk arrives.
      expectStems(lateUnity, D, LATE_FROM, 'before the stems stop');
      for (let i = 0; i < STEMS; i++) expectSilent(lateUnity, 2 + i, LATE_FROM, LATE_TO, 'output ' + (2 + i) + ' while late');
      for (let n = LATE_FROM; n < LENGTH; n++) {
        for (let c = 0; c < CHANNELS; c++) {
          if (outputAt(lateUnity, 0, c, n) === 0 && Math.abs(input[c][n - D]) > TOLERANCE) {
            throw new Error(lateUnity.name + ': a gap: output 0 is 0 at output frame ' + n + ' (source ' + (n - D)
              + ', channel ' + c + ') where the input is ' + input[c][n - D]);
          }
        }
      }
      expectOutput(lateUnity, 0, LATE_FROM, LENGTH, (c, s) => input[c][s], 'output 0 from source 5 s');
      expectOutput(lateUnity, 1, LATE_FROM, LATE_TO, (c, s) => input[c][s], 'output 1 while late');
    });
    check('late-not-unity-silent', () => {
      const lateTrue = lateEvents(lateCut).filter((late) => late).length;
      if (lateTrue !== 1) throw new Error(lateCut.name + ': ' + lateTrue + ' late: true events, expected exactly 1');
      expectOutput(lateCut, 0, D, LATE_FROM, (c, s) => mixOf(CUT, c, s), 'output 0 before the stems stop');
      expectSilent(lateCut, 0, LATE_FROM, LATE_TO, 'output 0 while late');
      expectOutput(lateCut, 1, LATE_FROM, LATE_TO, (c, s) => input[c][s], 'output 1 while late');
    });
    check('late-recovers', () => {
      for (const [run, gains] of [[lateUnity, UNITY], [lateCut, CUT]]) {
        expectLateEvents(run, [true, false]);
        expectOutput(run, 0, LATE_TO, LENGTH, (c, s) => mixOf(gains, c, s), 'output 0 once the stems resume');
        expectStems(run, LATE_TO, LENGTH, 'once the stems resume');
      }
    });
    check('late-chunk-plays-its-tail', () => {
      // A chunk's unplayed tail is the player's way back from a helper that
      // fell behind. Dropped, the stems would stay away until source 7 s's
      // chunk, at 10.53 s. Measured on Electron 33, a port message posted in
      // an offline suspend lands before rendering resumes or at the next
      // suspend, never in between, and with megabytes of stems in flight it
      // was the next one about half the time. So source [5, 7 s) lands at 9 s
      // or 10 s, when the playhead is at 5.47 or 6.47 s: straddling it either
      // way, with the only stems for what is left of it.
      for (let i = 0; i < STEMS; i++) expectSilent(straddle, 2 + i, LATE_FROM, frameAt(9), 'output ' + (2 + i) + ' before the late chunk lands');
      if (outputAt(straddle, 2, 0, frameAt(9)) !== 0) expectStems(straddle, frameAt(9), frameAt(10), 'once the late chunk landed at 9 s');
      else for (let i = 0; i < STEMS; i++) expectSilent(straddle, 2 + i, frameAt(9), frameAt(10), 'output ' + (2 + i) + ' until the late chunk lands at 10 s');
      expectStems(straddle, frameAt(10), LENGTH, 'once the late chunk has landed');
      expectLateEvents(straddle, [true, false]);
    });
    check('near-unity-is-a-cut', () => {
      // At a cut the late path is silent, and a gain short of 1 by any amount is a cut.
      expectSilent(nearUnity, 0, LATE_FROM, LATE_TO, 'output 0 while late a hair below unity');
    });
    check('unity-switches-on-the-ramp-frame', () => {
      // The ramp from CUT reaches exactly 1 on its last frame, RAMP_FRAMES after 9 s.
      const reached = frameAt(9) + RAMP_FRAMES;
      expectSilent(toUnity, 0, LATE_FROM, reached, 'output 0 while late, before the ramp reaches 1');
      expectOutput(toUnity, 0, reached, LATE_TO, (c, s) => input[c][s], 'output 0 while late, once every gain is exactly 1');
      // The ramp to CUT leaves 1 on the frame after 9 s.
      const left = frameAt(9) + 1;
      expectOutput(fromUnity, 0, LATE_FROM, left, (c, s) => input[c][s], 'output 0 while late at unity');
      expectSilent(fromUnity, 0, left, LATE_TO, 'output 0 while late, once a gain has left 1');
    });
    check('stems-started-once', () => {
      for (const run of runs) {
        const started = run.events.filter((e) => e.kind === 'stems-started').length;
        if (started !== 1) throw new Error(run.name + ': ' + started + ' stems-started events, expected exactly 1');
      }
    });
    check('input-batches', () => {
      // From f0, the frame the render was at when the player was connected.
      // Unplugged, the batches stay contiguous and carry silence.
      for (const run of [unity, midStart, unplugged]) expectBatches(run, run.f0);
    });
    check('stale-generation-ignored', () => {
      for (let i = 0; i < STEMS; i++) expectSilent(stale, 2 + i, LATE_FROM, LATE_TO, 'output ' + (2 + i) + ' where only generation 2 was pushed');
      expectStems(stale, D, LATE_FROM, 'before the generation-2 chunk');
      expectStems(stale, LATE_TO, LENGTH, 'after the generation-2 chunk');
      expectOutput(stale, 0, LATE_FROM, LATE_TO, (c, s) => input[c][s], 'output 0 on the late path at unity');
      expectLateEvents(stale, [true, false]);
    });
    check('envelope', () => {
      const pointsPerEvent = ENVELOPE_FLOATS / STEMS;
      // Soloed and muted, too: the points are pre-gain, so they cannot change.
      const notLate = (s) => s < frameAt(STOP_S) || s >= frameAt(RESUME_S);
      for (const [run, played] of [[unity, () => true], [solo, () => true], [lateUnity, notLate], [midStart, () => true]]) {
        const posts = run.events.filter((e) => e.kind === 'envelope');
        const bad = posts.find((e) => !(e.points instanceof Float32Array) || e.points.length !== ENVELOPE_FLOATS);
        if (bad) throw new Error(run.name + ': an envelope event carried ' + (bad.points && bad.points.length) + ' floats, expected ' + ENVELOPE_FLOATS);
        // Intervals of output from f0, the player's first frame.
        const intervals = (LENGTH - run.f0) / ENVELOPE_FRAMES;
        if (posts.length * pointsPerEvent !== intervals) {
          throw new Error(run.name + ': ' + posts.length + ' envelope events, expected ' + intervals / pointsPerEvent);
        }
        for (let j = 0; j < intervals; j++) {
          const points = posts[Math.floor(j / pointsPerEvent)].points;
          const from = run.f0 + j * ENVELOPE_FRAMES;
          for (let i = 0; i < STEMS; i++) {
            let want = 0;
            for (let n = from; n < from + ENVELOPE_FRAMES; n++) {
              const s = n - D;
              if (s < run.f0 || !played(s)) continue;
              for (let c = 0; c < CHANNELS; c++) want = Math.max(want, Math.abs(stems[i][c][s]));
            }
            const got = points[(j % pointsPerEvent) * STEMS + i];
            // Fill and late intervals are exactly 0, not merely small.
            if (want === 0 ? got !== 0 : !(Math.abs(got - want) <= TOLERANCE)) {
              throw new Error(run.name + ': envelope point ' + j + ' (output frames ' + from + ' to '
                + (from + ENVELOPE_FRAMES - 1) + '), stem ' + i + ' is ' + got + ', expected ' + want);
            }
          }
        }
      }
    });
    check('late-listener-loses-nothing', () => {
      // A batch lost before the listener came would start the helper's
      // timeline after f0, and the player would announce late at every start.
      expectBatches(lateListener, lateListener.f0);
      const handed = lateListener.events.slice(0, lateListener.eventsFlushed);
      const started = handed.filter((e) => e.kind === 'stems-started').length;
      const late = handed.filter((e) => e.kind === 'late').map((e) => e.late);
      if (started !== 1 || late.join() !== 'true,false') {
        throw new Error(lateListener.name + ': onEvent, registered at 11 s, was handed ' + started
          + ' stems-started and late events [' + late.join(', ') + '], expected 1 and [true, false]');
      }
      expectSameEvents(lateListener, lateUnity);
    });
    check('input-queue-capped', () => {
      if (pastCap.flushed !== INPUT_QUEUE_BATCHES) {
        throw new Error(pastCap.name + ': onInput, registered at 10 s, was handed ' + pastCap.flushed
          + ' batches, expected the cap of ' + INPUT_QUEUE_BATCHES);
      }
      const first = pastCap.batches[0].startFrame;
      if (first <= pastCap.f0) throw new Error(pastCap.name + ': the first batch starts at frame ' + first + ', so nothing was dropped');
      // Dropped from the front only. The helper takes the first batch as its
      // timeline's origin and refuses a gap, so the rest must run unbroken.
      expectBatches(pastCap, first);
    });
    check('concurrent-create-ok', () => {
      const rejected = concurrent.settled.filter((s) => s.status === 'rejected');
      if (rejected.length > 0) {
        throw new Error(rejected.length + ' of 2 players created at once on one context rejected: ' + rejected[0].reason);
      }
      if (concurrent.adds !== 1) {
        throw new Error('2 players created at once on one context added the module ' + concurrent.adds + ' times, expected once');
      }
    });

    const tap = (name) => TAPS.indexOf(name);
    const live = (c, s, n) => input[c][n];
    const raw = (c, s) => input[c][s];
    // The wiring runs' players play at CUT: see renderWired.
    const stemMix = (c, s) => mixOf(CUT, c, s);
    const times = (gain, want) => (c, s, n) => gain * want(c, s, n);
    check('routes-stem-mix-to-sound-path', () => {
      const opened = frameAt(WIRE_S);
      for (const name of ['preamp', 'abRaw', 'measureTap']) {
        expectOutput(wired, tap(name), 0, opened, live, name + ' before Stems opens');
        // Exact silence: the live capture no longer reaches it.
        expectSilent(wired, tap(name), opened, opened + D, name + ' in the fill');
      }
      // abRaw as well, so a solo survives an A/B toggle.
      for (const name of ['preamp', 'abRaw']) expectOutput(wired, tap(name), opened + D, LENGTH, stemMix, name + ', the stem mix D late,');
      expectOutput(wired, tap('measureTap'), opened + D, LENGTH, raw, 'measureTap, the raw input D late,');
    });
    check('pre-eq-sees-raw-through-copies', () => {
      const opened = frameAt(WIRE_S);
      const behind = AUTO_LEVEL_GAIN * PREAMP_GAIN;
      const pre = tap('preEqTap');
      expectOutput(wiredAttached, pre, 0, opened, times(behind, live), 'preEqTap before Stems opens');
      expectSilent(wiredAttached, pre, opened, opened + D, 'preEqTap in the fill');
      // Copies started at 1 instead of the live gains read 2.5 times too loud here.
      expectOutput(wiredAttached, pre, opened + D, frameAt(DETACH_S), times(behind, raw), 'preEqTap, the raw input D late through the copies,');
      expectSilent(wiredAttached, pre, frameAt(DETACH_S), frameAt(UNWIRE_DETACHED_S), 'preEqTap once detached');
      // The stem mix goes in at autoLevel, so the sound path keeps both real gains.
      expectOutput(wiredAttached, tap('preamp'), opened + D, frameAt(UNWIRE_DETACHED_S), times(behind, stemMix), 'preamp, the stem mix through autoLevel and preamp,');
      // Detached when Stems opened, the copies feed nothing until attached.
      expectSilent(wired, pre, 0, frameAt(ATTACH_S), 'preEqTap while detached');
      expectOutput(wired, pre, frameAt(ATTACH_S), LENGTH, raw, 'preEqTap once attached while wired');
    });
    check('unwire-restores-live', () => {
      // No delay left anywhere (anti-goal 1). The player is still running and
      // still getting stems, so anything unwire left connected adds to these.
      for (const name of TAPS) expectOutput(unwired, tap(name), frameAt(UNWIRE_S), LENGTH, live, name + ' once Stems closed');
      // And the capture no longer reaches it: everything it records from the
      // close on is silence. It records at all only because, measured on
      // Electron 33, a worklet with no output connected is still pulled,
      // while one with an output left on a dead end, as the copies are once
      // unwired, is not.
      const after = unwired.batches[0].filter((b) => b.startFrame >= frameAt(UNWIRE_S));
      if (after.length === 0) {
        throw new Error(unwired.name + ': the player posted no batches after the close, so it stopped running: '
          + 'with every output disconnected it would not, so one is still connected');
      }
      for (const b of after) {
        const k = b.interleaved.findIndex((v) => v !== 0);
        if (k >= 0) {
          throw new Error(unwired.name + ': the player still records the capture after the close: '
            + b.interleaved[k] + ' at frame ' + (b.startFrame + Math.floor(k / CHANNELS)));
        }
      }
      // Closed with the feed off, nothing goes back on preEqTap: unwire puts
      // the feed back as it stands at the close, not as it stood at the open.
      expectSilent(wiredAttached, tap('preEqTap'), frameAt(UNWIRE_DETACHED_S), LENGTH, 'preEqTap once Stems closed with the feed off');
    });
    check('rewire-not-doubled', () => {
      const reopened = frameAt(REWIRE_S);
      for (const name of TAPS) {
        expectOutput(rewired, tap(name), frameAt(UNWIRE_S), reopened, live, name + ' between the two players');
        // Exact silence: no live capture, and nothing from the first player.
        expectSilent(rewired, tap(name), reopened, reopened + D, name + ' in the second fill');
      }
      // One stem mix, not two: the first player is still running beside the second.
      for (const name of ['preamp', 'abRaw']) expectOutput(rewired, tap(name), reopened + D, LENGTH, stemMix, name + ', the second stem mix,');
      for (const name of ['measureTap', 'preEqTap']) expectOutput(rewired, tap(name), reopened + D, LENGTH, raw, name + ', the second raw input,');
    });
    check('spectrum-taps-leave-sound-path', () => {
      // The analysers are leaves on outputs 2 to 5, and must leave the sound
      // path as the plain wired run has it, over the whole render, attached
      // or not. An output parked on a dead end did not stop the player here,
      // measured on Electron 33.4.11, because output 0 is pulled: it is the
      // analyser that hears silence, so the per-stem check below is the one
      // that catches it (see stemSpectrumTaps).
      const opened = frameAt(WIRE_S);
      expectOutput(spectrum, tap('preamp'), 0, opened, live, 'preamp before Stems opens');
      expectOutput(spectrum, tap('preamp'), opened + D, LENGTH, stemMix, 'preamp, the stem mix D late, with the analysers attached,');
      expectOutput(spectrum, tap('measureTap'), opened + D, LENGTH, raw, 'measureTap with the analysers attached');
      // Each analyser hears its own stem: not the mix, not silence. It
      // downmixes to mono, and the stems are pre-gain, so this is the plain
      // stem and not the CUT the player plays at.
      const { endFrame, heard } = spectrum.found;
      if (!heard || heard.length !== STEMS) throw new Error('spectrum: the probe read no analysers at ' + SPECTRUM_READ_S + ' s');
      if (!(endFrame - SPECTRUM_FFT > opened + D)) throw new Error('spectrum: the read at ' + endFrame + ' is inside the fill');
      heard.forEach((data, i) => {
        let worst = 0;
        let energy = 0;
        for (let j = 0; j < data.length; j++) {
          const s = endFrame - data.length + j - D;
          const want = (stems[i][0][s] + stems[i][1][s]) / 2;
          worst = Math.max(worst, Math.abs(data[j] - want));
          energy += data[j] * data[j];
        }
        if (!(energy > 0)) throw new Error('spectrum: analyser ' + i + ' heard silence at ' + SPECTRUM_READ_S + ' s');
        if (!(worst <= TOLERANCE)) throw new Error('spectrum: analyser ' + i + ' is off its own stem by ' + worst + '; limit ' + TOLERANCE);
      });
    });
    check('stage-taps-leave-sound-path', () => {
      // The same leaves-on-outputs-2-to-5 rule as the spectrum's, for the
      // stage's mid analyser and its splitter. The splitter is the new part:
      // a splitter in front of leaf analysers must hear each channel exactly.
      // A silent side sends every dot to the opposite edge, two silent sides
      // draw nothing, and the downmix on both puts every dot dead centre.
      const opened = frameAt(WIRE_S);
      expectOutput(stage, tap('preamp'), 0, opened, live, 'preamp before Stems opens');
      expectOutput(stage, tap('preamp'), opened + D, LENGTH, stemMix, 'preamp, the stem mix D late, with the stage taps attached,');
      expectOutput(stage, tap('measureTap'), opened + D, LENGTH, raw, 'measureTap with the stage taps attached');
      const { endFrame, time } = stage.found;
      if (!time) throw new Error('stage: the probe read no analysers at ' + SPECTRUM_READ_S + ' s');
      if (!(endFrame - STAGE_FFT_SIZE > opened + D)) throw new Error('stage: the read at ' + endFrame + ' is inside the fill');
      const wants = {
        left: (i, s) => stems[i][0][s],
        right: (i, s) => stems[i][1][s],
        mid: (i, s) => (stems[i][0][s] + stems[i][1][s]) / 2,
      };
      for (const side of ['left', 'right', 'mid']) {
        if (time[side].length !== STEMS) throw new Error('stage: ' + side + ' has ' + time[side].length + ' analysers');
        time[side].forEach((data, i) => {
          let worst = 0;
          let energy = 0;
          for (let j = 0; j < data.length; j++) {
            const s = endFrame - data.length + j - D;
            worst = Math.max(worst, Math.abs(data[j] - wants[side](i, s)));
            energy += data[j] * data[j];
          }
          if (!(energy > 0)) throw new Error('stage: ' + side + ' analyser ' + i + ' heard silence at ' + SPECTRUM_READ_S + ' s');
          if (!(worst <= TOLERANCE)) throw new Error('stage: ' + side + ' analyser ' + i + ' is off its own stem by ' + worst + '; limit ' + TOLERANCE);
        });
      }
    });
    check('stage-reads-pan-and-width', () => {
      const { freq } = stage.found;
      if (!freq) throw new Error('stage: the probe read no frequency data at ' + SPECTRUM_READ_S + ' s');
      const edges = stageBandEdges(RATE_HZ, STAGE_FFT_SIZE, STAGE_LO_HZ, STAGE_HI_HZ, STAGE_BANDS_PER_OCTAVE);
      const centres = stageBandCentresHz(edges, RATE_HZ, STAGE_FFT_SIZE);
      const measure = ({ l, r, m }) => {
        const out = createStageBands(edges.length - 1);
        measureStageBands(l, r, m, edges, out);
        return out;
      };
      const bandOf = (hz) => {
        const bin = Math.round(hz * STAGE_FFT_SIZE / RATE_HZ);
        for (let b = 0; b < edges.length - 1; b++) if (edges[b] <= bin && bin < edges[b + 1]) return b;
        throw new Error('stage: no band holds ' + hz + ' Hz');
      };
      // Bass: equal-level sines, pi/3 apart at 55 Hz (spread 0.25) and 2pi/3 at 110 Hz (0.75).
      const bass = measure(freq[1]);
      const line = [];
      for (const [hz, spread] of [[55, 0.25], [110, 0.75]]) {
        const b = bandOf(hz);
        line.push(hz + ' Hz pan ' + bass.pan[b].toFixed(4) + ' spread ' + bass.spread[b].toFixed(4));
        if (!(Math.abs(bass.pan[b]) <= 0.05)) throw new Error('stage: bass ' + hz + ' Hz pan ' + bass.pan[b] + ', want 0 +- 0.05');
        if (!(Math.abs(bass.spread[b] - spread) <= 0.05)) throw new Error('stage: bass ' + hz + ' Hz spread ' + bass.spread[b] + ', want ' + spread + ' +- 0.05');
      }
      // Drums: independent noise per channel, so wide and centred on average.
      const drums = measure(freq[0]);
      let n = 0, spreadSum = 0, panSum = 0;
      // Signed, not |pan|: for independent noise in a K-bin band, pan is 2B - 1 with
      // B ~ Beta(K, K), so |pan| averages about 0.8 / sqrt(2K + 1), 0.22 to 0.25 at
      // K near 6. That is scatter, not position; the signed mean says where the
      // noise is centred.
      for (let b = 0; b < centres.length; b++) {
        if (centres[b] < 1000 || centres[b] > 10000) continue;
        n++;
        spreadSum += drums.spread[b];
        panSum += drums.pan[b];
      }
      if (!(n > 0)) throw new Error('stage: no bands between 1 and 10 kHz');
      line.push('drums 1-10 kHz over ' + n + ' bands: mean spread ' + (spreadSum / n).toFixed(4) + ' mean signed pan ' + (panSum / n).toFixed(4));
      console.log('stage measured: ' + line.join('; '));
      if (!(spreadSum / n >= 0.35 && spreadSum / n <= 0.65)) throw new Error(line.join('; ') + ' | stage: drums mean spread ' + spreadSum / n + ', want 0.35 to 0.65');
      if (!(Math.abs(panSum / n) <= 0.15)) throw new Error(line.join('; ') + ' | stage: drums mean signed pan ' + panSum / n + ', want within 0.15 of 0');
    });
    check('capture-probe-hears-the-capture', () => {
      // The stall watchdog reads this while Stems is open, for exact zeros.
      // It must hear the input at the same frames, not D later and not under
      // the part gains. Each read below sits where a probe on the sound path,
      // as the engine's analyser is, gives the opposite answer, and the case
      // asserts that too, so it cannot pass on a read the two would agree on.
      const reads = probed.found.reads ?? [];
      if (reads.map((r) => r.t).join() !== PROBE_READS_S.join()) {
        throw new Error('capture-probe: read at [' + reads.map((r) => r.t).join(', ') + '] s, expected [' + PROBE_READS_S.join(', ') + ']');
      }
      for (const { t, endFrame, data } of reads) {
        const from = endFrame - data.length;
        if (t === PROBE_WEDGED_S) {
          // A capture wedged into zeros reads as zeros at once, while the
          // sound path plays music for D more.
          const k = data.findIndex((v) => v !== 0);
          if (k >= 0) {
            throw new Error('capture-probe: ' + data[k] + ' at frame ' + (from + k) + ', ' + (t - WEDGE_S)
              + ' s after the capture wedged into zeros, so the watchdog would give up');
          }
          expectOutput(probed, tap('preamp'), from, endFrame, (c, s) => mixOf(UNITY, c, s), 'preamp after the capture wedged');
          continue;
        }
        // A healthy capture reads as sound where the sound path is exact zeros.
        expectSilent(probed, tap('preamp'), from, endFrame, 'preamp at ' + t + ' s');
        let worst = 0;
        let energy = 0;
        for (let j = 0; j < data.length; j++) {
          // The analyser downmixes to mono.
          const want = (input[0][from + j] + input[1][from + j]) / 2;
          worst = Math.max(worst, Math.abs(data[j] - want));
          energy += data[j] * data[j];
        }
        if (!(energy > 0)) throw new Error('capture-probe: heard silence at ' + t + ' s from a healthy capture, so the watchdog would rebuild');
        if (!(worst <= TOLERANCE)) throw new Error('capture-probe: off the input at the same frames by ' + worst + ' at ' + t + ' s; limit ' + TOLERANCE);
      }
    });
    check('stems-hears-full-level', () => {
      // What the helper separates, so what every Stems visual and the lyric
      // line read: the capture lifted back to full level, on both sides of
      // the change. Without the lift it is the music turned down by the Mac's
      // volume, and everything drawn from it moves when the volume does.
      const closed = frameAt(volDown.found.closedS);
      const open = volDown.batches[0].filter((b) => b.startFrame + BATCH_FRAMES <= closed);
      if (open.length === 0) throw new Error(volDown.name + ': the player posted no batches while Stems was open');
      for (const b of open) {
        for (let f = 0; f < BATCH_FRAMES; f++) {
          for (let c = 0; c < CHANNELS; c++) {
            const got = b.interleaved[f * CHANNELS + c];
            const want = input[c][b.startFrame + f];
            if (!(Math.abs(got - want) <= TOLERANCE)) {
              throw new Error(volDown.name + ': the player was fed ' + got + ' for frame ' + (b.startFrame + f) + ', channel ' + c
                + ', where the music at full level is ' + want);
            }
          }
        }
      }
    });
    check('volume-down-heard-at-once', () => {
      // The stem mix under the Mac's volume as it is NOW: at 50% from the end
      // of the fill, and at 25% from the frame the change arrived, not D after
      // it, as it was when the capture carried the volume through the player.
      // The turn back up waits, so 25% holds to the close.
      const opened = frameAt(WIRE_S);
      const moved = frameAt(volDown.found.movedS);
      const closed = frameAt(volDown.found.closedS);
      for (const name of ['preamp', 'abRaw']) {
        expectOutput(volDown, tap(name), opened + D, moved, times(MAC_HALF, stemMix), name + ', the stem mix at 50%,');
        expectOutput(volDown, tap(name), moved, closed, times(MAC_QUARTER, stemMix), name + ', the stem mix once the volume went to 25%,');
        // Closed: the live capture, which BlackHole turns down itself.
        expectOutput(volDown, tap(name), closed, LENGTH, times(MAC_HALF, live), name + ' once Stems closed');
      }
    });
    check('volume-up-heard-d-later', () => {
      // Never louder than the volume allows. What BlackHole stepped up before
      // the reading arrived is over full level by the whole move; it plays D
      // later under the old volume, so at the new level and no higher. The
      // volume goes up once the last of the old lift has played, D and
      // RISE_GUARD_S after the reading. Raised at once, it would play that
      // audio at twice the new level.
      if (!(RISE_GUARD_S >= RISE_GUARD_FLOOR_S)) {
        throw new Error('RISE_GUARD_S is ' + RISE_GUARD_S + ' s, under the ' + RISE_GUARD_FLOOR_S
          + ' s the separator smear and the render skew were measured to need');
      }
      const opened = frameAt(WIRE_S);
      const stepped = frameAt(volUp.found.steppedS);
      const moved = frameAt(volUp.found.movedS);
      // Where the rise lands, give or take the frame a float time rounds to.
      const rose = moved + D + frameAt(RISE_GUARD_S);
      const closed = frameAt(volUp.found.closedS);
      for (const name of ['preamp', 'abRaw']) {
        expectOutput(volUp, tap(name), opened + D, stepped + D, times(MAC_QUARTER, raw), name + ', the music at 25%,');
        expectOutput(volUp, tap(name), stepped + D, moved + D, times(MAC_HALF, raw), name + ', what BlackHole stepped up before the reading came,');
        expectOutput(volUp, tap(name), moved + D, rose - 1, times(MAC_QUARTER, raw), name + ', the music at 25% until the old lift has played,');
        expectOutput(volUp, tap(name), rose + 1, closed, times(MAC_HALF, raw), name + ', the music once the volume went to 50%,');
        expectOutput(volUp, tap(name), closed, LENGTH, times(MAC_HALF, live), name + ' once Stems closed');
      }
    });
    check('lost-tracking-never-louder', () => {
      // The compensation falls with no volume move, as when the watcher
      // stops. D of audio lifted for 50% is still in the player, and raising
      // the volume at once would play it at full level. It plays out at 50%,
      // and then the capture at the Mac's volume, unlifted, at unity. Between
      // them the guard is a dip, never a peak.
      const opened = frameAt(WIRE_S);
      const lostAt = frameAt(lost.found.lostS);
      const rose = lostAt + D + frameAt(RISE_GUARD_S);
      const closed = frameAt(lost.found.closedS);
      for (const name of ['preamp', 'abRaw']) {
        expectOutput(lost, tap(name), opened + D, lostAt + D, times(MAC_HALF, raw), name + ', the music at 50%,');
        expectOutput(lost, tap(name), lostAt + D, rose - 1, times(MAC_HALF * MAC_HALF, raw), name + ', the guard after the lift fell,');
        expectOutput(lost, tap(name), rose + 1, closed, times(MAC_HALF, raw), name + ', the capture with nothing lifted,');
        expectOutput(lost, tap(name), closed, LENGTH, times(MAC_HALF, live), name + ' once Stems closed');
      }
    });
    check('early-reading-never-louder', () => {
      // The reading ahead of the capture, the other order from volume-up. A
      // turn-down is still heard at once. What BlackHole had not yet turned
      // down is over full level by the whole move under the new lift, and it
      // plays D later at the old volume: a blip back up to what the delayed
      // capture itself was, and no higher.
      const opened = frameAt(WIRE_S);
      const moved = frameAt(volEarly.found.movedS);
      const stepped = frameAt(volEarly.found.steppedS);
      const closed = frameAt(volEarly.found.closedS);
      const closedMove = frameAt(volEarly.found.closedMoveS);
      for (const name of ['preamp', 'abRaw']) {
        expectOutput(volEarly, tap(name), opened + D, moved, times(MAC_HALF, raw), name + ', the music at 50%,');
        expectOutput(volEarly, tap(name), moved, moved + D, times(MAC_QUARTER, raw), name + ', the music once the volume went to 25%,');
        expectOutput(volEarly, tap(name), moved + D, stepped + D, times(MAC_HALF, raw), name + ', what BlackHole had not yet turned down,');
        expectOutput(volEarly, tap(name), stepped + D, closed, times(MAC_QUARTER, raw), name + ', the music at 25%,');
        // Closed: the live capture, which BlackHole turns down itself.
        expectOutput(volEarly, tap(name), closed, closedMove, times(MAC_QUARTER, live), name + ' once Stems closed');
        expectOutput(volEarly, tap(name), closedMove, LENGTH, times(MAC_HALF, live), name + ' closed, once the volume went back to 50%,');
      }
    });
    check('visual-tap-holds-still', () => {
      // The visualizer sees the music at full level on both sides of a volume
      // move, and through the wait for a turned-up one: visualTap is
      // macVolume inverted, step for step. Closed, it carries the
      // compensation in force at the close at once, not after a rise that
      // was still waiting. What BlackHole stepped up before the reading came
      // is skipped: it is louder than full level, and the visuals show what
      // plays.
      const opened = frameAt(WIRE_S);
      const k = tap('visualTap');
      const downClosed = frameAt(volDown.found.closedS);
      expectOutput(volDown, k, 0, opened, live, 'visualTap before Stems opens');
      expectSilent(volDown, k, opened, opened + D, 'visualTap in the fill');
      expectOutput(volDown, k, opened + D, downClosed, stemMix, 'visualTap, the stem mix through a volume turned down,');
      expectOutput(volDown, k, downClosed, LENGTH, live, 'visualTap once Stems closed with a rise waiting');
      const stepped = frameAt(volUp.found.steppedS);
      const moved = frameAt(volUp.found.movedS);
      const upClosed = frameAt(volUp.found.closedS);
      expectOutput(volUp, k, opened + D, stepped + D, raw, 'visualTap, the music before a volume turned up,');
      expectOutput(volUp, k, moved + D, upClosed, raw, 'visualTap, the music through the wait and the rise,');
      expectOutput(volUp, k, upClosed, LENGTH, live, 'visualTap once Stems closed at 50%');
      // The reading early: what BlackHole had not yet turned down is skipped
      // the same way. Closed, the volume moves through the engine's other
      // branch, and visualTap glides to it.
      const earlyMoved = frameAt(volEarly.found.movedS);
      const earlyStepped = frameAt(volEarly.found.steppedS);
      const earlyClosed = frameAt(volEarly.found.closedS);
      const closedMove = frameAt(volEarly.found.closedMoveS);
      expectOutput(volEarly, k, opened + D, earlyMoved + D, raw, 'visualTap, the music through a volume turned down with the reading early,');
      expectOutput(volEarly, k, earlyStepped + D, earlyClosed, raw, 'visualTap, the music once BlackHole turned down,');
      expectOutput(volEarly, k, earlyClosed, closedMove, live, 'visualTap once Stems closed at 25%');
      expectOutput(volEarly, k, closedMove + frameAt(GLIDE_SETTLED_S), LENGTH, live, 'visualTap closed, once the volume went back to 50%,');
    });
    check('measure-taps-hear-full-level', () => {
      // The loudness, onset and AI Enhance taps read the music at full level
      // throughout: through the compensation before the open, from the
      // lifted raw output while open, with nothing added on top, and through
      // the compensation in force at the close from its first frame, not the
      // one in force at the open. volume-down opens and closes at 50%, so it
      // cannot tell those two apart; volume-up opens at 25% and closes at
      // 50%, and tracking-lost closes with nothing to add back. What
      // BlackHole stepped before the reading came is skipped, as on visualTap.
      const opened = frameAt(WIRE_S);
      const closed = frameAt(volDown.found.closedS);
      for (const name of ['measureTap', 'preEqTap']) {
        expectOutput(volDown, tap(name), 0, opened, live, name + ' before Stems opens');
        expectSilent(volDown, tap(name), opened, opened + D, name + ' in the fill');
        expectOutput(volDown, tap(name), opened + D, closed, raw, name + ', the raw input D late,');
        expectOutput(volDown, tap(name), closed, LENGTH, live, name + ' once Stems closed');
      }
      const upStepped = frameAt(volUp.found.steppedS);
      const upMoved = frameAt(volUp.found.movedS);
      const upClosed = frameAt(volUp.found.closedS);
      const m = tap('measureTap');
      expectOutput(volUp, m, 0, opened, live, 'measureTap before Stems opens at 25%');
      expectSilent(volUp, m, opened, opened + D, 'measureTap in the fill');
      expectOutput(volUp, m, opened + D, upStepped + D, raw, 'measureTap, the raw input D late,');
      expectOutput(volUp, m, upMoved + D, upClosed, raw, 'measureTap, the raw input D late once the reading came,');
      expectOutput(volUp, m, upClosed, LENGTH, live, 'measureTap once Stems closed at 50%');
      expectOutput(lost, m, frameAt(lost.found.closedS), LENGTH, times(MAC_HALF, live), 'measureTap once Stems closed untracked');
      // The reading early, and the closed glide back to 50%.
      const earlyMoved = frameAt(volEarly.found.movedS);
      const earlyStepped = frameAt(volEarly.found.steppedS);
      const earlyClosed = frameAt(volEarly.found.closedS);
      const closedMove = frameAt(volEarly.found.closedMoveS);
      for (const name of ['measureTap', 'preEqTap']) {
        expectOutput(volEarly, tap(name), 0, opened, live, name + ' before Stems opens');
        expectSilent(volEarly, tap(name), opened, opened + D, name + ' in the fill');
        expectOutput(volEarly, tap(name), opened + D, earlyMoved + D, raw, name + ', the raw input D late,');
        expectOutput(volEarly, tap(name), earlyStepped + D, earlyClosed, raw, name + ', the raw input D late once BlackHole turned down,');
        expectOutput(volEarly, tap(name), earlyClosed, closedMove, live, name + ' once Stems closed at 25%');
        expectOutput(volEarly, tap(name), closedMove + frameAt(GLIDE_SETTLED_S), LENGTH, live, name + ' closed, once the volume went back to 50%,');
      }
    });
  } catch (e) {
    results.push({ name: 'probe', ok: false, detail: String((e && e.stack) || e) });
  }
  return results;
};
`;

/** Every case the probe must report. A probe that died early, or a case
 *  renamed by mistake, would otherwise pass by reporting nothing. */
const PLAYER_TESTS = [
  'fill-is-silent', 'delay-exact', 'unity-reconstructs', 'solo-exact', 'mute-exact', 'late-unity-plays-raw',
  'late-not-unity-silent', 'late-recovers', 'late-chunk-plays-its-tail', 'near-unity-is-a-cut',
  'unity-switches-on-the-ramp-frame', 'stems-started-once', 'input-batches', 'stale-generation-ignored', 'envelope',
  'late-listener-loses-nothing', 'input-queue-capped', 'concurrent-create-ok',
  'routes-stem-mix-to-sound-path', 'pre-eq-sees-raw-through-copies', 'unwire-restores-live', 'rewire-not-doubled',
  'spectrum-taps-leave-sound-path', 'stage-taps-leave-sound-path', 'stage-reads-pan-and-width', 'capture-probe-hears-the-capture',
  'stems-hears-full-level', 'volume-down-heard-at-once', 'volume-up-heard-d-later', 'lost-tracking-never-louder',
  'early-reading-never-louder', 'visual-tap-holds-still', 'measure-taps-hear-full-level',
];

/** Electron main for part D: one hidden window, the probe, the results. */
const PLAYER_HARNESS = `
const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  let results;
  try {
    await win.loadFile(process.env.STEMS_PROBE_PAGE);
    results = await win.webContents.executeJavaScript('window.__run()');
  } catch (e) {
    results = [{ name: 'probe page', ok: false, detail: String((e && e.stack) || e) }];
  }
  console.log('__RESULTS__' + JSON.stringify(results));
  app.exit(0);
});
`;

async function partD() {
  current = 'setup';
  const work = mkdtempSync(join(tmpdir(), 'stems-check-d-'));
  try {
    writeFileSync(
      join(work, 'entry.ts'),
      `export { createStemsPlayer } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemsPlayer'))};\n`
        + `export { delayFrames } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemsTiming'))};\n`
        + `export { wireStems, createCaptureProbe, applyCaptureCompensation, RISE_GUARD_S } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemsWiring'))};\n`
        + `export { createSpectrumAnalysers, connectSpectrumTaps, disconnectSpectrumTaps } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemSpectrumTaps'))};\n`
        + `export { createStageTaps, connectStageTaps, disconnectStageTaps } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemStageTaps'))};\n`
        + `export { STAGE_FFT_SIZE, STAGE_LO_HZ, STAGE_HI_HZ, STAGE_BANDS_PER_OCTAVE, stageBandEdges, stageBandCentresHz, createStageBands, measureStageBands } from ${JSON.stringify(join(REPO_ROOT, 'src/audio/stemStage'))};\n`,
    );
    execFileSync(ESBUILD, [join(work, 'entry.ts'), '--bundle', '--format=esm', '--platform=browser', `--outfile=${join(work, 'player.js')}`], { stdio: 'pipe' });
    // Read from the app's page, not restated here, so a policy change that
    // refuses the worklet fails this part instead of shipping.
    const csp = readFileSync(join(REPO_ROOT, 'index.html'), 'utf8').match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1];
    if (!csp) fail('index.html has no Content-Security-Policy meta tag to run under');
    // The script is a file, not inline: the app's policy refuses inline scripts.
    writeFileSync(
      join(work, 'probe.html'),
      `<!doctype html><meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n<body><script type="module" src="./probe.js"></script></body>`,
    );
    writeFileSync(join(work, 'probe.js'), PLAYER_PROBE);

    // runElectron (part E) strips ELECTRON_RUN_AS_NODE, gives Electron its own
    // --user-data-dir, and stops it with SIGTERM then SIGKILL if it hangs.
    const run = await runElectron(work, PLAYER_HARNESS, { STEMS_PROBE_PAGE: join(work, 'probe.html') }, ELECTRON_TIMEOUT_MS);
    const marker = run.stdout.lastIndexOf('__RESULTS__');
    current = 'electron harness';
    if (run.stuck) fail(`Electron did not finish within ${ELECTRON_TIMEOUT_MS} ms and was stopped`);
    if (marker < 0) fail(`Electron printed no results (exit ${run.child.exitCode}, signal ${run.child.signalCode}): ${(run.stdout + run.stderr).slice(-400)}`);
    const results = JSON.parse(run.stdout.slice(marker + '__RESULTS__'.length).split('\n')[0]);
    for (const r of results) {
      current = r.name;
      if (!r.ok) fail(r.detail);
    }
    current = 'electron harness';
    const names = results.map((r) => r.name);
    if (names.join() !== PLAYER_TESTS.join()) fail(`the probe reported [${names.join(', ')}], expected [${PLAYER_TESTS.join(', ')}]`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ── Part E: model download, and the helper supervisor ─────────────────────
//
// The download runs under node against a local server: it needs no Electron.
// The supervisor needs real WebContents (destroyed, render-process-gone,
// did-start-navigation), so it runs in Electron main against
// `avstems run --passthrough`. Nothing here opens an audio device.

const ELECTRON_BIN = join(REPO_ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const ELECTRON_TIMEOUT_MS = 90000;

/** A server for the model zip. `mode` is read per request, so one server can
 *  be normal, then stall, then drop. */
function startModelServer(zip) {
  const server = http.createServer((req, res) => {
    server.requests++;
    res.writeHead(200, { 'Content-Length': server.mode === 'garbage' ? 1000 : zip.length });
    if (server.mode === 'stall') {
      res.write(zip.subarray(0, 64 * 1024)); // then nothing: the connection hangs open
    } else if (server.mode === 'garbage') {
      res.end(Buffer.alloc(1000, 0x78));
    } else if (server.mode === 'drop') {
      res.write(zip.subarray(0, zip.length >> 1));
      setTimeout(() => res.socket.destroy(), 50);
    } else {
      res.end(zip);
    }
  });
  server.requests = 0;
  server.mode = 'normal';
  return new Promise((resolveListen) => {
    server.listen(0, '127.0.0.1', () => resolveListen(server));
  });
}

async function partEDownload(work) {
  const { ensureStemsModel } = await importBundle(work, 'electron/stemsModel.ts');

  // Zip the .mlpackage directory itself with --keepParent, so the archive's
  // top level is htdemucs.mlpackage/, the layout of the real model zip.
  const src = join(work, 'src');
  mkdirSync(join(src, 'htdemucs.mlpackage'), { recursive: true });
  writeFileSync(join(src, 'htdemucs.mlpackage/Manifest.json'), '{"fileFormatVersion":"1.0.0"}');
  // Incompressible and well over the 64 KB the stalling server sends: a
  // 653-byte zip went out whole, so the abort case never interrupted anything.
  writeFileSync(join(src, 'htdemucs.mlpackage/weights.bin'), randomBytes(1024 * 1024));
  const zipPath = join(work, 'htdemucs.mlpackage.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(src, 'htdemucs.mlpackage'), zipPath]);
  const zip = readFileSync(zipPath);
  const sha256 = createHash('sha256').update(zip).digest('hex');

  const server = await startModelServer(zip);
  const url = `http://127.0.0.1:${server.address().port}/htdemucs.mlpackage.zip`;
  const base = { url, sha256, bytes: zip.length, fetchImpl: fetch };
  const never = () => {};
  const leftovers = (dir) => ({ dir: existsSync(dir), part: existsSync(`${dir}.zip.part`), partial: existsSync(`${dir}.partial`) });
  try {
    const dir = join(work, 'models/ok');
    await test('download-installs', async () => {
      const calls = [];
      await ensureStemsModel({ ...base, dir, signal: new AbortController().signal, onProgress: (r, t) => calls.push([r, t]) });
      if (!existsSync(join(dir, 'htdemucs.mlpackage/Manifest.json'))) fail('the model was not unpacked');
      eq(readFileSync(join(dir, 'htdemucs.sha256'), 'utf8').trim(), sha256);
      eq(existsSync(`${dir}.zip.part`), false);
      eq(calls[calls.length - 1], [zip.length, zip.length]);
    });
    await test('download-is-cached', async () => {
      const before = server.requests;
      await ensureStemsModel({ ...base, dir, signal: new AbortController().signal, onProgress: never });
      eq(server.requests, before);
    });
    await test('download-mismatch-discarded', async () => {
      const bad = join(work, 'models/bad');
      let rejected = false;
      await ensureStemsModel({ ...base, sha256: '0'.repeat(64), dir: bad, signal: new AbortController().signal, onProgress: never }).catch(() => {
        rejected = true;
      });
      eq(rejected, true);
      eq(leftovers(bad), { dir: false, part: false, partial: false });
    });
    await test('download-mismatch-is-never-unpacked', async () => {
      // Not a zip, and a wrong sha256. If the code unpacked before checking,
      // ditto would be the one to reject, with its own error.
      const dirG = join(work, 'models/garbage');
      server.mode = 'garbage';
      let error = null;
      await ensureStemsModel({ ...base, bytes: 1000, sha256: '0'.repeat(64), dir: dirG, signal: new AbortController().signal, onProgress: never }).catch((e) => {
        error = e;
      });
      server.mode = 'normal';
      if (!/checksum/.test(error?.message ?? '')) fail(`expected the checksum error, got ${error?.message ?? 'a resolved promise'}`);
      eq(leftovers(dirG), { dir: false, part: false, partial: false });
    });
    await test('download-abort-leaves-nothing', async () => {
      const dirA = join(work, 'models/abort');
      server.mode = 'stall';
      const controller = new AbortController();
      let error = null;
      // Raced against a timeout, so a download that ignores the signal fails
      // here instead of hanging on the stalled connection.
      const stalled = Symbol('stalled');
      const outcome = await Promise.race([
        ensureStemsModel({ ...base, dir: dirA, signal: controller.signal, onProgress: () => controller.abort() }).catch((e) => {
          error = e;
        }),
        sleep(5000).then(() => stalled),
      ]);
      server.closeAllConnections();
      if (outcome === stalled) fail('the download was still running 5 s after abort');
      if (error?.name !== 'AbortError') fail(`expected an AbortError, got ${error?.name ?? 'a resolved promise'}`);
      eq(leftovers(dirA), { dir: false, part: false, partial: false });
      server.mode = 'normal';
      await ensureStemsModel({ ...base, dir: dirA, signal: new AbortController().signal, onProgress: never });
      eq(existsSync(join(dirA, 'htdemucs.mlpackage/Manifest.json')), true);
    });
    await test('download-dropped-leaves-nothing', async () => {
      const dirD = join(work, 'models/drop');
      server.mode = 'drop';
      let rejected = false;
      await ensureStemsModel({ ...base, dir: dirD, signal: new AbortController().signal, onProgress: never }).catch(() => {
        rejected = true;
      });
      eq(rejected, true);
      eq(leftovers(dirD), { dir: false, part: false, partial: false });
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Runs in Electron main. Each test makes its own owner window, and every
 *  helper pid it sees goes to PIDS_FILE so the parent can SIGTERM leftovers. */
const SUPERVISOR_HARNESS = `
const { app, BrowserWindow, ipcMain } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { createStemsSupervisor } = require(process.env.STEMS_BUNDLE);
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const pgrepCount = () => {
  try { return execFileSync('pgrep', ['-f', 'avstems run --passthrough'], { encoding: 'utf8' }).trim().split('\\n').filter(Boolean).length; }
  catch { return 0; }
};
async function until(cond, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return; await sleep(20); }
  throw new Error('timed out after ' + ms + ' ms waiting for ' + what);
}
const deps = { helperPath: process.env.STEMS_HELPER, helperArgs: ['run', '--passthrough'], ensureModel: async () => {} };
const supervisors = [];
async function scene(name, body) {
  const sup = createStemsSupervisor(deps);
  supervisors.push(sup);
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    await win.loadURL('about:blank');
    await body(sup, win);
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, detail: String(e && e.message || e) });
  } finally {
    sup.stopAll();
    if (!win.isDestroyed()) win.destroy();
  }
}
async function openReady(sup, win) {
  sup.open(win.webContents);
  await until(() => sup.getState().kind === 'ready', 10000, 'ready, state ' + JSON.stringify(sup.getState()));
  const pid = sup.helperPid();
  fs.appendFileSync(process.env.STEMS_PIDS, pid + '\\n');
  return pid;
}
const exits = (pid) => until(() => !alive(pid), 2000, 'pid ' + pid + ' to exit');

// Electron quits when the last window is destroyed, and a window created
// after that starts fails its load with ERR_FAILED. Every scene destroys its
// owner, so without this the second scene never loads.
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  await scene('close-stops-helper', async (sup, win) => {
    const pid = await openReady(sup, win);
    sup.close(win.webContents);
    await exits(pid);
    if (sup.getState().kind !== 'idle') throw new Error('state ' + JSON.stringify(sup.getState()));
  });
  await scene('open-twice-one-helper', async (sup, win) => {
    const pid = await openReady(sup, win);
    sup.open(win.webContents);
    if (sup.helperPid() !== pid) throw new Error('the pid changed from ' + pid + ' to ' + sup.helperPid());
    await sleep(300);
    if (pgrepCount() !== 1) throw new Error('pgrep found ' + pgrepCount() + ' helpers');
  });
  await scene('reload-stops-helper', async (sup, win) => {
    const pid = await openReady(sup, win);
    win.webContents.reload();
    await exits(pid);
  });
  await scene('destroy-stops-helper', async (sup, win) => {
    const pid = await openReady(sup, win);
    win.destroy();
    await exits(pid);
  });
  await scene('unexpected-exit-reports-failed', async (sup, win) => {
    const pid = await openReady(sup, win);
    process.kill(pid, 'SIGTERM');
    await until(() => sup.getState().kind === 'failed', 2000, 'failed');
    const s = sup.getState();
    if (s.message !== 'Separation stopped unexpectedly') throw new Error('message ' + s.message);
    if (sup.helperPid() !== null) throw new Error('helperPid ' + sup.helperPid());
    await sleep(1000);
    if (pgrepCount() !== 0) throw new Error('a helper was restarted');
  });
  // The real preload, with the main window's webPreferences: whether audio
  // survives structured clone as a Float32Array decides if every block is
  // dropped by main's type check, silently.
  await (async () => {
    const name = 'audio-ipc-keeps-float32';
    let got = null;
    ipcMain.on('app:version', (e) => { e.returnValue = 'check'; });
    ipcMain.on('stems:audio', (_e, startFrame, data) => {
      got = { startFrame, isFloat32: data instanceof Float32Array, values: ArrayBuffer.isView(data) ? Array.from(data) : String(data) };
    });
    const win = new BrowserWindow({
      show: false,
      webPreferences: { preload: process.env.STEMS_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: false, offscreen: true },
    });
    try {
      await win.loadURL('about:blank');
      const supported = await win.webContents.executeJavaScript('window.api.stems.supported');
      if (supported !== true) throw new Error('window.api.stems.supported was ' + supported);
      await win.webContents.executeJavaScript('window.api.stems.audio(1234567, new Float32Array([0.5, -0.5, 0.25]))');
      await until(() => got !== null, 3000, 'stems:audio to arrive');
      if (got.startFrame !== 1234567) throw new Error('startFrame ' + got.startFrame);
      if (!got.isFloat32) throw new Error('data arrived as ' + JSON.stringify(got.values) + ', not a Float32Array');
      if (JSON.stringify(got.values) !== '[0.5,-0.5,0.25]') throw new Error('values ' + JSON.stringify(got.values));
      results.push({ name, ok: true });

      // The other direction: stems arriving in the page through onStems.
      const stemsName = 'stems-ipc-keeps-float32';
      try {
        await win.webContents.executeJavaScript(
          'window.__got = []; window.__unsub = window.api.stems.onStems((g, s, f, p) => window.__got.push({ g, s, f, isFloat32: p instanceof Float32Array, values: Array.from(p) })); 0',
        );
        const known = Array.from({ length: 16 }, (_, i) => i * 0.25 - 1);
        win.webContents.send('stems:stems', 7, 96000, 2, new Float32Array(known));
        await sleep(300);
        const first = await win.webContents.executeJavaScript('window.__got');
        if (first.length !== 1) throw new Error('expected one delivery, got ' + first.length);
        const r = first[0];
        if (r.g !== 7 || r.s !== 96000 || r.f !== 2) throw new Error('arguments ' + JSON.stringify([r.g, r.s, r.f]));
        if (!r.isFloat32) throw new Error('planar arrived as ' + JSON.stringify(r.values) + ', not a Float32Array');
        if (JSON.stringify(r.values) !== JSON.stringify(known)) throw new Error('values ' + JSON.stringify(r.values));
        await win.webContents.executeJavaScript('window.__unsub(); 0');
        win.webContents.send('stems:stems', 8, 0, 2, new Float32Array(16));
        await sleep(300);
        const after = await win.webContents.executeJavaScript('window.__got.length');
        if (after !== 1) throw new Error('delivery continued after unsubscribe: ' + after);
        results.push({ name: stemsName, ok: true });
      } catch (e) {
        results.push({ name: stemsName, ok: false, detail: String(e && e.message || e) });
      }
    } catch (e) {
      results.push({ name, ok: false, detail: String(e && e.message || e) });
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  })();
  for (const sup of supervisors) sup.stopAll();
  console.log('__RESULTS__' + JSON.stringify(results));
  app.exit(0);
}).catch((e) => {
  console.log('__RESULTS__' + JSON.stringify([{ name: 'harness', ok: false, detail: String(e && e.stack || e) }]));
  app.exit(1);
});
`;

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

/** SIGTERM, then SIGKILL after this. SIGKILL is for the Electron test
 *  process only: its avstems children get stdin EOF and exit. Helpers and
 *  taps stay SIGTERM/EOF-only everywhere else. */
const ELECTRON_KILL_GRACE_MS = 5000;

/** Runs a generated Electron main and returns what it printed. A process that
 *  outlives `timeoutMs` is stopped, and the part fails with a message saying so. */
async function runElectron(work, mainSource, env, timeoutMs) {
  const app = join(work, 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'main.js'), mainSource);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'stems-check', main: 'main.js' }));
  const childEnv = { ...process.env, ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON_BIN, [app, `--user-data-dir=${join(work, 'udd')}`], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const closed = new Promise((r) => child.on('close', r));
  let stuck = false;
  const timer = setTimeout(() => {
    stuck = true;
    child.kill('SIGTERM');
    // A hung Electron main was seen to ignore SIGTERM.
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, ELECTRON_KILL_GRACE_MS);
  }, timeoutMs);
  try {
    await closed;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
  return { stdout, stderr, stuck, child };
}

/** After Electron is gone, none of its helpers may be left: part E's
 *  harness started them, and nothing else should be running one. */
async function expectNoHelpers() {
  const end = Date.now() + EXIT_WITHIN_MS;
  for (;;) {
    let found = '';
    try {
      found = execFileSync('pgrep', ['-fl', 'avstems run --passthrough'], { encoding: 'utf8' }).trim();
    } catch {
      return; // pgrep exits 1 when nothing matches
    }
    if (Date.now() >= end) fail(`avstems was still running after Electron ended: ${found}`);
    await sleep(100);
  }
}

async function partESupervisor(work) {
  const helper = resolve(AVSTEMS);
  const bundle = join(work, 'stemsHelper.cjs');
  execFileSync(ESBUILD, [join(REPO_ROOT, 'electron/stemsHelper.ts'), '--bundle', '--platform=node', '--format=cjs', '--external:electron', `--outfile=${bundle}`], { stdio: 'pipe' });
  const preload = join(work, 'preload.cjs');
  execFileSync(ESBUILD, [join(REPO_ROOT, 'electron/preload.ts'), '--bundle', '--platform=node', '--format=cjs', '--external:electron', `--outfile=${preload}`], { stdio: 'pipe' });
  const pidsFile = join(work, 'pids.txt');
  writeFileSync(pidsFile, '');

  const run = await runElectron(
    work,
    SUPERVISOR_HARNESS,
    { STEMS_BUNDLE: bundle, STEMS_HELPER: helper, STEMS_PIDS: pidsFile, STEMS_PRELOAD: preload },
    ELECTRON_TIMEOUT_MS,
  );
  // A failed scene can leave a helper behind, and so can an Electron that
  // died before its own cleanup ran. SIGTERM, as everywhere for helpers.
  for (const line of readFileSync(pidsFile, 'utf8').split('\n')) {
    const pid = Number(line);
    if (pid > 0 && pidAlive(pid)) process.kill(pid, 'SIGTERM');
  }
  const marker = run.stdout.lastIndexOf('__RESULTS__');
  current = 'electron harness';
  if (run.stuck) fail(`Electron did not finish within ${ELECTRON_TIMEOUT_MS} ms and was stopped`);
  if (marker < 0) fail(`Electron printed no results (exit ${run.child.exitCode}, signal ${run.child.signalCode}): ${(run.stdout + run.stderr).slice(-400)}`);
  for (const r of JSON.parse(run.stdout.slice(marker + '__RESULTS__'.length))) {
    current = r.name;
    if (!r.ok) fail(r.detail);
  }
}

/** The last resort itself: a main that never finishes, holding an avstems on
 *  a pipe. It spins its main thread instead of trapping SIGTERM, because
 *  Electron's own handler runs on that thread and a trapped signal is not
 *  what a hung main looks like: this is. */
const HUNG_MAIN = `
const { app } = require('electron');
const { spawn } = require('child_process');
app.whenReady().then(() => {
  spawn(process.env.STEMS_HELPER, ['run', '--passthrough'], { stdio: ['pipe', 'ignore', 'ignore'] });
  console.log('hung');
  for (;;) {}
});
`;

async function partEKillLadder(work) {
  current = 'hung-electron-is-stopped';
  const startMs = performance.now();
  const run = await runElectron(join(work, 'hung'), HUNG_MAIN, { STEMS_HELPER: resolve(AVSTEMS) }, 3000);
  const tookMs = performance.now() - startMs;
  if (!run.stuck) fail('the hung main finished by itself, so the kill ladder was not exercised');
  if (run.child.signalCode !== 'SIGKILL') fail(`expected SIGKILL after SIGTERM was ignored, got signal ${run.child.signalCode}`);
  await expectNoHelpers();
  console.log(`hung-electron-is-stopped: SIGTERM ignored, SIGKILL after ${ELECTRON_KILL_GRACE_MS} ms (${tookMs.toFixed(0)} ms total), no avstems left`);
}

async function partE() {
  current = 'setup';
  if (!existsSync(AVSTEMS)) fail(`${AVSTEMS} is missing; run: bash scripts/build-helper.sh`);
  const work = mkdtempSync(join(tmpdir(), 'stems-check-e-'));
  try {
    await partEDownload(work);
    await partESupervisor(work);
    await expectNoHelpers();
    await partEKillLadder(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ── Runner ────────────────────────────────────────────────────────────────

const PARTS = { A: partA, B: partB, C: partC, D: partD, E: partE };

const selected = options.only ?? ALL_PARTS;
const unknown = selected.filter((p) => !ALL_PARTS.includes(p));
if (unknown.length > 0) {
  console.error(`unknown part: ${unknown.join(', ')} (parts are ${ALL_PARTS.join(', ')})`);
  process.exit(1);
}
// A part that does not exist yet must fail, not pass silently.
const missing = selected.filter((p) => !PARTS[p]);
if (missing.length > 0) {
  console.error(`part ${missing.join(', ')} FAILED: not implemented yet`);
  process.exit(1);
}

let failed = false;
for (const part of ALL_PARTS.filter((p) => selected.includes(p))) {
  try {
    await PARTS[part]();
    console.log(`part ${part} ok`);
  } catch (err) {
    failed = true;
    if (err instanceof CheckFailure) console.log(`part ${part} FAILED: ${err.message}`);
    else console.log(`part ${part} FAILED: ${current || 'setup'}: ${(err.stdout?.toString() || err.stderr?.toString() || err.message || err).toString().trim()}`);
    break;
  }
}
process.exit(failed ? 1 : 0);

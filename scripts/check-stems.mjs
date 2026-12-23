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
 *
 *   npm run check:stems -- [--only A,C] [--model-dir <dir>] [--fetch-model]
 *
 * The whole check is silent: no part opens an audio device.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ── Arguments ─────────────────────────────────────────────────────────────

const ALL_PARTS = ['A', 'B', 'C', 'D', 'E'];

const args = process.argv.slice(2);
const options = { only: null, modelDir: null, fetchModel: false };
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--only') options.only = (args[++i] ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  else if (arg === '--model-dir') options.modelDir = args[++i] ?? null;
  else if (arg === '--fetch-model') options.fetchModel = true;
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
function test(name, fn) {
  current = name;
  fn();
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
    const { entryAt, pruneBefore, progressAt, nextChangeMs, seekPending } = await load('src/state/heardPlayback.js');
    const { createEnvelopeRing, pushEnvelope, laneValue } = await load('src/audio/stemEnvelopes.js');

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
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// ── Runner ────────────────────────────────────────────────────────────────

const PARTS = { A: partA };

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

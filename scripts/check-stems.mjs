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
 *
 *   npm run check:stems -- [--only A,C] [--model-dir <dir>] [--fetch-model]
 *
 * The whole check is silent: no part opens an audio device.
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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
  } else if (arg === '--model-dir') options.modelDir = args[++i] ?? null;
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

/** Every helper part B starts, so a failed assertion cannot leave one running. */
const helpers = new Set();

function startHelper() {
  const child = spawn(AVSTEMS, ['run', '--passthrough'], { stdio: ['pipe', 'pipe', 'pipe'] });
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
  const read = frameReader((type, body) => h.frames.push(decodeFrame(type, body)));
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
    const idleMs = performance.now() - Math.max(h.lastOutputMs, since);
    if (idleMs >= QUIET_MS || h.closed) return;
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

async function partB() {
  current = 'setup';
  if (!existsSync(AVSTEMS)) fail(`${AVSTEMS} is missing; run: bash scripts/build-helper.sh`);
  try {
    for (const rate of [44100, 48000, 96000]) await passthroughAt(rate);
    await resetStartsNewTimeline();
    await refused('audio-before-reset-is-refused', [audioFrame(0, new Float32Array(BLOCK_FRAMES * 2))]);
    const block = new Float32Array(BLOCK_FRAMES * 2);
    await refused('gap-is-refused', [resetFrame(48000, 1), audioFrame(0, block), audioFrame(BLOCK_FRAMES + 128, block)]);
    await exitsOn('exits-on-eof', (h) => h.child.stdin.end(), 0);
    await exitsOn('exits-on-sigterm', (h) => h.child.kill('SIGTERM'));
  } finally {
    // A failed assertion leaves its helper running. SIGTERM only: CLAUDE.md
    // forbids SIGKILL on helpers, and this one needs nothing more.
    const left = [...helpers].filter((h) => !h.closed);
    for (const h of left) h.child.kill('SIGTERM');
    await Promise.race([Promise.all(left.map((h) => h.done)), sleep(EXIT_WITHIN_MS)]);
  }
}

// ── Runner ────────────────────────────────────────────────────────────────

const PARTS = { A: partA, B: partB };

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

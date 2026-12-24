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
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
    const { entryAt, pruneBefore, progressAt, nextChangeMs, seekPending } = await load('src/state/heardPlayback.js');
    const { createEnvelopeRing, pushEnvelope, laneValue } = await load('src/audio/stemEnvelopes.js');
    const { encodeAudio, encodeReset, FrameReader, FRAME_STEMS, FRAME_STATUS } = await load('electron/stemsFrames.js');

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

// ── Part E: model download, and the helper supervisor ─────────────────────
//
// The download runs under node against a local server: it needs no Electron.
// The supervisor needs real WebContents (destroyed, render-process-gone,
// did-start-navigation), so it runs in Electron main against
// `avstems run --passthrough`. Nothing here opens an audio device.

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const ESBUILD = join(REPO_ROOT, 'node_modules/.bin/esbuild');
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
  const bundle = join(work, 'stemsModel.mjs');
  execFileSync(ESBUILD, [join(REPO_ROOT, 'electron/stemsModel.ts'), '--bundle', '--platform=node', '--format=esm', `--outfile=${bundle}`], { stdio: 'pipe' });
  const { ensureStemsModel } = await import(pathToFileURL(bundle).href);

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

const PARTS = { A: partA, B: partB, E: partE };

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

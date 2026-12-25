#!/usr/bin/env node
/**
 * Regression check for the VJ stage's data layer: the model, its four
 * built-in stages, the cleaning that guards what comes back from storage, and
 * the palettes.
 *
 * There is no test suite in this repo and `npm run typecheck` can't tell you
 * that a built-in stage has drifted outside its own slider ranges, or that
 * a stored stage with a `javascript:` colour reaches the renderer. The
 * failures this guards are silent by construction: a clamped value just looks
 * like a stage that behaves differently, and a bad store would otherwise
 * brick the Stage window at launch.
 *
 * `types.ts`, `model.ts` and `palette.ts` have no imports (bar `import type`,
 * which tsc erases), so they compile standalone and run under plain node.
 * A value import in either would fail here, which is the point: that is how
 * a module drops out of the only coverage this repo has.
 *
 *   npm run check:stage
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

let failures = 0;
let bedKicks = null;

function check(label, ok, detail) {
  if (ok) {
    console.log(`  ok    ${label}${detail ? `  (${detail})` : ''}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? `  (${detail})` : ''}`);
  }
}

/** Compile the dependency-free modules and import them. */
async function loadModules() {
  const out = mkdtempSync(join(tmpdir(), 'stage-check-'));
  execFileSync(
    'npx',
    [
      'tsc',
      'src/stage/types.ts',
      'src/stage/model.ts',
      'src/stage/palette.ts',
      'src/stage/features.ts',
      'src/stage/beatClock.ts',
      '--outDir', out,
      // Pinned so the output tree is predictable; see check-enhancer.mjs.
      '--rootDir', 'src',
      '--module', 'esnext',
      '--target', 'es2022',
      '--moduleResolution', 'bundler',
    ],
    { stdio: 'pipe' },
  );
  const model = await import(pathToFileURL(join(out, 'stage/model.js')).href);
  const palette = await import(pathToFileURL(join(out, 'stage/palette.js')).href);
  const features = await import(pathToFileURL(join(out, 'stage/features.js')).href);
  const beatClock = await import(pathToFileURL(join(out, 'stage/beatClock.js')).href);
  return { model, palette, features, beatClock, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

let mods;
try {
  mods = await loadModules();
} catch (e) {
  console.log(`  FAIL  compile src/stage/*.ts\n${e.stderr ? e.stderr.toString() : e}`);
  process.exit(1);
}
const { model, palette, features, beatClock, cleanup } = mods;
const { BUILT_IN, BUILT_IN_INFO, FIELDS, DEF, sanitizeStage, sanitizeStore, fixtureCount, mirrorItem, newItem, duplicateItem, ROOM_LIMITS } = model;

// ── Built-in stages ─────────
console.log('Built-in stages');
check('four built-ins, in the mockup order',
  BUILT_IN.map((s) => s.id).join() === 'festival,club,round,hall', BUILT_IN.map((s) => s.id).join());

for (const s of BUILT_IN) {
  const again = sanitizeStage(JSON.parse(JSON.stringify(s)));
  check(`${s.id}: passes sanitizeStage unchanged`, isDeepStrictEqual(again, s));
  const ids = s.items.map((i) => i.id);
  check(`${s.id}: item ids are unique`, new Set(ids).size === ids.length);

  const outside = [];
  for (const it of s.items) {
    for (const f of FIELDS[it.kind]) {
      if (f.type !== 'range') continue;
      const v = it[f.key];
      if (typeof v !== 'number' || v < f.min || v > f.max) outside.push(`${it.id}.${f.key}=${v}`);
    }
  }
  check(`${s.id}: every numeric field sits inside its slider range`, outside.length === 0, outside.join(' '));
}

const festival = BUILT_IN.find((s) => s.id === 'festival');
// The card copy at mockup L703 names these counts; a preset that stops
// matching its own description is a lie the user can read.
for (const [kind, n] of [['laser', 8], ['heads', 18], ['strobe', 8], ['co2', 6]]) {
  const got = fixtureCount(festival, kind);
  check(`festival has ${n} ${kind}`, got === n, `got ${got}`);
}

// The card copy is what a user reads before picking a stage. Only counts the
// copy states as numbers are checked ("22 m wide" is not a fixture).
const NOUNS = { lasers: 'laser', 'moving heads': 'heads', tubes: 'tubes', strobes: 'strobe', blinders: 'blinder', 'CO2 jets': 'co2', 'flame heads': 'flame', 'spark fountains': 'spark' };
for (const s of BUILT_IN) {
  for (const line of BUILT_IN_INFO[s.id].list) {
    for (const m of line.matchAll(/\b(\d+|Two) (lasers|moving heads|tubes|strobes|blinders|CO2 jets|flame heads|spark fountains)\b/g)) {
      const want = m[1] === 'Two' ? 2 : +m[1], kind = NOUNS[m[2]], got = fixtureCount(s, kind);
      check(`${s.id}: copy says ${want} ${m[2]}`, got === want, `got ${got}`);
    }
  }
}

// Every item carries a position and a heading, whatever its kind: kinds that
// sit on the floor or face nobody used to leave y and yaw off, which made the
// StageItem type promise numbers the data did not hold.
const finite4 = (it) => ['x', 'y', 'z', 'yaw'].every((k) => Number.isFinite(it[k]));
check('every built-in item has finite x, y, z and yaw', BUILT_IN.every((s) => s.items.every(finite4)));
const kinds = Object.keys(DEF);
check('newItem gives finite x, y, z and yaw for every kind', kinds.every((k) => finite4(newItem(k, new Set()))));

// ── Edit helpers ─────────
console.log('\nEdit helpers');
const taken = new Set(['laser-1', 'laser-2']);
const fresh = newItem('laser', taken);
check('newItem takes its name from DEF and an id nobody holds', fresh.name === DEF.laser.name && !taken.has(fresh.id), fresh.id);

const room = { w: 20, d: 30, h: 10, z0: -10 };
const base = newItem('deck', new Set());
const dup = duplicateItem({ ...base, x: 3 }, room, new Set([base.id]));
check('duplicateItem appends " copy", moves x by 1 and issues a fresh id',
  dup.name === base.name + ' copy' && dup.x === 4 && dup.id !== base.id, `${dup.name} x=${dup.x} ${dup.id}`);
check('duplicateItem clamps x to the room edge', duplicateItem({ ...base, x: 9.8 }, room, new Set()).x === 10);

const off = newItem('laser', new Set());
const flipped = mirrorItem(off, new Set([off.id]));
check('mirrorItem toggles flip both ways', flipped.flip === true && mirrorItem(flipped, new Set([off.id, flipped.id])).flip === false);
check('mirrorItem appends " mirror" to a name with no side', flipped.name === off.name + ' mirror', flipped.name);

// ── Cleaning ─────────
console.log('\nCleaning what comes back from storage');
for (const [label, v] of [['undefined', undefined], ['null', null], ["'x'", 'x'], ['42', 42], ['[]', []], ['{v:2}', { v: 2 }], ["{v:1,user:'x'}", { v: 1, user: 'x' }]]) {
  const st = sanitizeStore(v);
  check(`sanitizeStore(${label}) falls back to festival with no user stages`,
    st.v === 1 && st.currentId === 'festival' && Array.isArray(st.user) && st.user.length === 0);
}

const dirty = sanitizeStage({
  id: 'mine', name: 'x'.repeat(200),
  room: { w: 1e9, d: 'wide', h: -4, z0: 5 },
  items: [
    { kind: 'heads', count: -5 },
    { kind: 'laser', color: 'javascript:' },
    { kind: 'nope', count: 3 },
  ],
});
check('a hostile user stage still parses', dirty !== null);
check('room.w 1e9 is clamped to the limit', dirty.room.w === ROOM_LIMITS.w[1], `w=${dirty.room.w}`);
check('room.d "wide" and h -4 fall to limits', dirty.room.d === 58 && dirty.room.h === ROOM_LIMITS.h[0], `d=${dirty.room.d} h=${dirty.room.h}`);
check('room.z0 above 0 is clamped to 0', dirty.room.z0 === 0);
check('the unknown item kind is dropped', dirty.items.length === 2 && dirty.items.every((i) => DEF[i.kind]));
check('count -5 is clamped to its minimum', dirty.items[0].count === 1, `count=${dirty.items[0].count}`);
check('a non-hex colour is reset to the default', dirty.items[1].color === DEF.laser.color, dirty.items[1].color);
check('names are cut to 40 (stage) characters', dirty.name.length === 40);
const odd = sanitizeStage({ id: 'o', items: [{ kind: 'laser', pattern: 'nope', driver: 42 }, { kind: 'screen', text: 'x'.repeat(50) }] });
check('an invalid select value falls back to the default', odd.items[0].pattern === DEF.laser.pattern && odd.items[0].driver === DEF.laser.driver);
check('screen text is cut to 24 characters', odd.items[1].text.length === 24);
check('a missing palette defaults to neon', dirty.pal === 'neon');

const dupes = sanitizeStage({ id: 's', items: [{ kind: 'deck', id: 'a' }, { kind: 'booth', id: 'a' }] });
check('duplicate item ids are re-issued', dupes.items[0].id !== dupes.items[1].id);

const kept = sanitizeStore({ v: 1, currentId: 'mine', user: [{ id: 'mine', name: 'M', items: [] }, { id: 'festival', name: 'Clash', items: [] }] });
check('a stored stage keeps its id and is selectable', kept.currentId === 'mine' && kept.user[0].id === 'mine');
check('a stored stage cannot take a built-in id', kept.user.every((s) => !['festival', 'club', 'round', 'hall'].includes(s.id)));

// ── Mirror ─────────
console.log('\nMirror');
const m = mirrorItem({ ...DEF.laser, id: 'laser-1', kind: 'laser', x: -12, yaw: -8, name: 'Truss laser outer L' }, new Set(['laser-1']));
check('mirror negates x and yaw and swaps L for R', m.x === 12 && m.yaw === 8 && m.name === 'Truss laser outer R', `${m.x} ${m.yaw} ${m.name}`);
check('mirror issues a fresh id and toggles flip', m.id !== 'laser-1' && m.flip === true);

// ── Palettes ─────────
console.log('\nPalettes');
const HEX = /^#[0-9a-f]{6}$/;
const a8 = palette.keyPalette('8A');
check("keyPalette('8A') is three #rrggbb strings", Array.isArray(a8) && a8.length === 3 && a8.every((c) => HEX.test(c)), String(a8));
for (const k of ['13A', '', '8C']) check(`keyPalette('${k}') is null`, palette.keyPalette(k) === null);

function hueOf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h / 6) % 1 + 1) % 1;
}
const step = ((hueOf(palette.keyPalette('9A')[0]) - hueOf(a8[0])) % 1 + 1) % 1;
check('9A sits a twelfth of the circle from 8A', Math.abs(step - 1 / 12) < 0.01, step.toFixed(4));

const one = palette.pickPalette({ key: null, album: ['#112233'], stagePal: 'neon' });
check('a one-colour album pads by repeating', isDeepStrictEqual(one, ['#112233', '#112233', '#112233']));
check('no key and no album uses the stage palette',
  isDeepStrictEqual(palette.pickPalette({ key: null, album: null, stagePal: 'ice' }), palette.PALS.ice.c));
check('a key wins over the album',
  isDeepStrictEqual(palette.pickPalette({ key: '8A', album: ['#112233'], stagePal: 'neon' }), a8));

// ── Features ─────────
console.log('\nFeatures');
const SR = 48000, FFT = 4096, NB = FFT / 2, BIN_HZ = SR / FFT, FPS = 60;
const bins = (fn) => Float32Array.from({ length: NB }, (_, k) => fn(k * BIN_HZ));
// Pink-ish: -20 dBFS at 100 Hz falling 3 dB per octave, never below -90.
const pink = (peakDb) => bins((f) => Math.max(-90, peakDb - 3 * Math.log2(Math.max(f, 20) / 100)));
const flat = (db) => bins(() => db);
function run(fn, seconds, st = features.createFeatureState(), t0 = 0) {
  let r, t = t0;
  for (let i = 0; i < seconds * FPS; i++, t += 1 / FPS) r = features.computeFeatures(st, fn(i, t), SR, FFT, t);
  return { r, st, t };
}

const loud = run(() => pink(-20), 10);
check('pink full-band bins at -20 dBFS give level > 0.6', loud.r.features.level > 0.6, loud.r.features.level.toFixed(3));
const quiet = run(() => pink(-50), 20, loud.st, loud.t);
check('the same bins 30 dB quieter, after 20 s, read within 0.1 of the loud case (AGC)',
  Math.abs(quiet.r.features.level - loud.r.features.level) < 0.1,
  `${quiet.r.features.level.toFixed(3)} vs ${loud.r.features.level.toFixed(3)}`);
check('the spectrum is 32 values from 0 to 1',
  loud.r.spectrum.length === features.SPECTRUM_BANDS && features.SPECTRUM_BANDS === 32
  && loud.r.spectrum.every((v) => v >= 0 && v <= 1));
const hushed = run(() => flat(-90), 10);
const worst = Math.max(...Object.values(hushed.r.features));
check('bins at -90 dBFS for 10 s leave every feature under 0.02 (the gate)', worst < 0.02, worst.toFixed(4));
check('the gated spectrum is 0', hushed.r.spectrum.every((v) => v < 0.02));

// A 60 Hz burst: bins from 47 to 82 Hz at -10 dBFS for one frame every 0.5 s.
const burst = (i) => bins((f) => (i % 30 === 0 && f > 45 && f < 85 ? -10 : -60));
const kst = features.createFeatureState();
let kickOn = [], kickAfter = [];
{
  let t = 0;
  for (let i = 0; i < 6 * FPS; i++, t += 1 / FPS) {
    const r = features.computeFeatures(kst, burst(i), SR, FFT, t);
    if (i >= 30 && i % 30 === 0) kickOn.push(r.features.kick);
    if (i >= 30 && i % 30 === 2) kickAfter.push(r.features.kick);
  }
}
check('a 60 Hz burst gives kick > 0.5 on burst frames', Math.min(...kickOn) > 0.5, Math.min(...kickOn).toFixed(3));
check('and kick < 0.2 two frames later', Math.max(...kickAfter) < 0.2, Math.max(...kickAfter).toFixed(3));

// A kick over a held bassline, the normal case in house and techno: a steady
// bed at -18 dBFS and a 124 BPM kick that lifts the 40-120 Hz bins by 9 dB
// for two frames. The flux a kick adds is smaller than the bed itself, so a
// normaliser that floors at the band's own level can leave it under the
// onset threshold, and the beat clock then never hears it.
const KICK_FRAMES = (60 / 124) * FPS;
const kickIdx = (n) => Math.round(n * KICK_FRAMES);
function bedFrames(bedHz, seconds) {
  const kickStarts = new Set(), nk = Math.ceil(seconds / (60 / 124));
  for (let n = 0; n < nk; n++) kickStarts.add(kickIdx(n));
  const frame = (i) => {
    const hit = kickStarts.has(i) || kickStarts.has(i - 1);
    return bins((f) => {
      const inBed = bedHz ? f > 45 && f < 85 : f >= 40 && f <= 120;
      const db = inBed ? -18 : -60;
      return f >= 40 && f <= 120 && hit ? db + 9 : db;
    });
  };
  return { frame, kickStarts };
}
for (const [label, bedHz] of [['bed across 40-120 Hz', false], ['bed at 60 Hz only', true]]) {
  const { frame, kickStarts } = bedFrames(bedHz, 12);
  const st = features.createFeatureState();
  const on = [], after = [], ks = [];
  for (let i = 0; i < 12 * FPS; i++) {
    const r = features.computeFeatures(st, frame(i), SR, FFT, i / FPS);
    if (i >= 4 * FPS) {
      if (kickStarts.has(i)) on.push(r.features.kick);
      if (kickStarts.has(i - 3)) after.push(r.features.kick);
    }
    ks.push(r.features.kick);
  }
  const hit = on.filter((v) => v > 0.5).length / on.length;
  check(`kick over a ${label}: at least 90% of kick frames read > 0.5`, hit >= 0.9, `${(hit * 100).toFixed(0)}%, min ${Math.min(...on).toFixed(3)}`);
  check(`and the frames 3 later read < 0.2`, Math.max(...after) < 0.2, `max ${Math.max(...after).toFixed(3)}`);
  if (!bedHz) bedKicks = ks;
}

// Seeded jitter, so a failure reproduces.
function rng(seed) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function noiseRun(lo, hi, label) {
  const rand = rng(7), st = features.createFeatureState();
  run((i) => burst(i), 10, st);
  let t = 10, kicks = [], hats = [];
  for (let i = 0; i < 20 * FPS; i++, t += 1 / FPS) {
    const b = bins((f) => (f >= lo && f <= hi ? -60 + (rand() * 2 - 1) * 3 : -90));
    const r = features.computeFeatures(st, b, SR, FFT, t);
    if (i >= 8 * FPS) { kicks.push(r.features.kick); hats.push(r.features.hats); }
  }
  return { kick: Math.max(...kicks), hats: Math.max(...hats) };
}
const nz = noiseRun(40, 120);
check('jittering noise at -60 dBFS after loud kicks keeps kick under 0.3 for the last 12 s', nz.kick < 0.3, nz.kick.toFixed(3));
const nzFull = noiseRun(40, 16000);
check('and full-band noise keeps kick and hats under 0.3', nzFull.kick < 0.3 && nzFull.hats < 0.3, `${nzFull.kick.toFixed(3)} ${nzFull.hats.toFixed(3)}`);

// ── Beat clock ─────────
console.log('\nBeat clock');
const { createBeatClock, stepBeatClock } = beatClock;
const wrap = (x) => x - Math.round(x);
/** Click train at `bpm`, first click `lateBeats` after t=0, stepped at 60 fps. */
function drive(seconds, bpm, givenBpm, lateBeats = 0, clicks = true, st = createBeatClock(), t0 = 0) {
  const period = 60 / bpm, trace = [];
  let t = t0, out;
  for (let i = 0; i < seconds * FPS; i++, t += 1 / FPS) {
    const k = (t - lateBeats * period) / period, prev = (t - 1 / FPS - lateBeats * period) / period;
    const click = clicks && k >= 0 && Math.floor(k) !== Math.floor(prev);
    out = stepBeatClock(st, t, click ? 1 : 0, givenBpm);
    trace.push({ t, ...out, err: wrap(out.beat - k) });
  }
  return { st, out, trace, t };
}
const BEAT_S = 60 / 124;
const onTime = drive(8 * BEAT_S + 0.1, 124, 124);
check('124 BPM click train: phase error under 0.05 beat after 8 beats',
  Math.abs(onTime.trace.at(-1).err) < 0.05, onTime.trace.at(-1).err.toFixed(4));
check('and it reports locked', onTime.out.locked === true);
const late = drive(16 * BEAT_S + 0.1, 124, 124, 0.3);
check('the same train started 0.3 beat late converges under 0.05 within 16 beats',
  Math.abs(late.trace.at(-1).err) < 0.05, late.trace.at(-1).err.toFixed(4));
const before = onTime.out.beat;
const gap = drive(2, 124, 124, 0, false, onTime.st, onTime.t);
check('a 2 s gap with no kicks advances beat by 124/60 x 2 within 1%',
  Math.abs((gap.out.beat - before) / (124 / 30) - 1) < 0.01, (gap.out.beat - before).toFixed(4));
const sw1 = drive(6, 124, 124);
const sw2 = drive(6, 124, 128, 0, true, sw1.st, sw1.t);
const beats = [...sw1.trace, ...sw2.trace].map((x) => x.beat);
check('beat never decreases over a 124 to 128 BPM switch', beats.every((b, i) => i === 0 || b >= beats[i - 1]));
check('and the reported bpm follows the switch', sw2.out.bpm === 128);
const none = drive(5, 124, null);
check('with bpm null throughout the reported bpm is 120', none.out.bpm === 120, String(none.out.bpm));

// Off-grid onsets. `kickAt` feeds a kick on the frame nearest a beat position.
function feedAt(st, kickBeats, seconds, bpm = 124) {
  const spb = 60 / bpm, trace = [];
  let t = st.tS ?? 0;
  const end = t + seconds;
  const todo = [...kickBeats].sort((a, b) => a - b);
  for (; t < end; t += 1 / FPS) {
    const trueBeat = t / spb;
    const click = todo.length && trueBeat >= todo[0];
    if (click) todo.shift();
    const o = stepBeatClock(st, t, click ? 1 : 0, bpm);
    trace.push({ t, ...o, free: trueBeat });
  }
  return trace;
}
const lockedRun = drive(12 * BEAT_S + 0.1, 124, 124);
// Continue the same clock; `free` is where an unmoved clock would be.
const lockedBeat = Math.ceil(lockedRun.out.beat) + 2;
const strayRun = feedAt(lockedRun.st, [lockedBeat + 0.4], 4 * BEAT_S + 0.1);
const lockedDrift = strayRun.at(-1).beat - strayRun.at(-1).free - (lockedRun.out.beat - lockedRun.trace.at(-1).t * 124 / 60);
check('a LOCKED clock ignores a lone off-beat onset at +0.4 beat, phase moves < 0.01',
  lockedRun.out.locked && strayRun.some((x) => x.onset) && Math.abs(lockedDrift) < 0.01, `moved ${lockedDrift.toFixed(4)}`);

const fresh1 = createBeatClock();
const t1 = feedAt(fresh1, [3.4], 3.9 * BEAT_S);
check('an UNLOCKED clock ignores one stray off-grid onset',
  t1.some((x) => x.onset) && fresh1.matched.length === 0 && Math.abs(t1.at(-1).beat - t1.at(-1).free) < 0.01,
  `offset ${(t1.at(-1).beat - t1.at(-1).free).toFixed(4)}`);
const t2 = feedAt(fresh1, [4.4], 3 * BEAT_S);
check('then re-phases by the full error after a second onset that agrees',
  Math.abs((t2.at(-1).beat - t2.at(-1).free) - -0.4) < 0.05, `offset ${(t2.at(-1).beat - t2.at(-1).free).toFixed(4)}`);

const fresh2 = createBeatClock();
feedAt(fresh2, [3.4], 3.9 * BEAT_S);
const t3 = feedAt(fresh2, [12.4], 10 * BEAT_S);
check('two strays 9 beats apart do not re-phase',
  Math.abs(t3.at(-1).beat - t3.at(-1).free) < 0.01, `offset ${(t3.at(-1).beat - t3.at(-1).free).toFixed(4)}`);

// Kicks on every beat plus an extra at 3.75 of every second bar.
const sync = [];
for (let b = 0; b < 24; b++) { sync.push(b); if (b % 8 === 3) sync.push(b + 0.75); }
const synClock = createBeatClock();
const syn = feedAt(synClock, sync, 20 * BEAT_S, 124);
const lastSyn = syn.at(-1);
check('a syncopated 124 BPM pattern locks within 16 beats with phase error < 0.05',
  syn.find((x) => x.free >= 16 && x.locked) !== undefined && Math.abs(wrap(lastSyn.beat - lastSyn.free)) < 0.05,
  `err ${wrap(lastSyn.beat - lastSyn.free).toFixed(4)} locked ${lastSyn.locked}`);
// The beat clock on the bed signal: features' kick feeds the clock at 60 fps.
{
  const clock = createBeatClock();
  let lockedAt = null, out;
  for (let i = 0; i < bedKicks.length; i++) {
    out = stepBeatClock(clock, i / FPS, bedKicks[i], 124);
    if (out.locked && lockedAt === null) lockedAt = out.beat;
  }
  const errEnd = wrap(out.beat - (bedKicks.length - 1) / FPS * 124 / 60);
  check('the beat clock locks within 16 beats on the held-bassline signal, error < 0.05',
    lockedAt !== null && lockedAt <= 16 && Math.abs(errEnd) < 0.05, `locked at beat ${lockedAt?.toFixed(1)}, error ${errEnd.toFixed(3)}`);
}
const quietClock = stepBeatClock(createBeatClock(), 0, 0, 124);
check('a fresh clock is not locked and reports no onset', quietClock.locked === false && quietClock.onset === false);

cleanup();

console.log(
  failures === 0
    ? '\nAll stage checks passed.\n'
    : `\n${failures} stage check(s) FAILED.\n`,
);
process.exit(failures === 0 ? 0 : 1);

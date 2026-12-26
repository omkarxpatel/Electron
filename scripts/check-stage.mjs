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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

/** A case whose setup can throw (a lane or export that is not there yet): the throw is that case's FAIL, not the end of the run. */
function checkTry(label, fn) {
  let r;
  try {
    r = fn();
  } catch (e) {
    check(label, false, `threw: ${e && e.message}`);
    return;
  }
  check(label, r.ok === true, r.detail);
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
      'src/stage/sections.ts',
      'src/stage/director.ts',
      'src/stage/fixtures.ts',
      'src/stage/mixer.ts',
      'src/stage/perform.ts',
      'src/stage/trackClock.ts',
      'src/stage/songs.ts',
      'src/stage/replay.ts',
      'src/stage/takeEdit.ts',
      'src/stage/songMap.ts',
      'src/stage/acoustics.ts',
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
  const sections = await import(pathToFileURL(join(out, 'stage/sections.js')).href);
  const director = await import(pathToFileURL(join(out, 'stage/director.js')).href);
  const fixtures = await import(pathToFileURL(join(out, 'stage/fixtures.js')).href);
  const mixer = await import(pathToFileURL(join(out, 'stage/mixer.js')).href);
  const perform = await import(pathToFileURL(join(out, 'stage/perform.js')).href);
  const trackClock = await import(pathToFileURL(join(out, 'stage/trackClock.js')).href);
  const songs = await import(pathToFileURL(join(out, 'stage/songs.js')).href);
  const replay = await import(pathToFileURL(join(out, 'stage/replay.js')).href);
  const takeEdit = await import(pathToFileURL(join(out, 'stage/takeEdit.js')).href);
  const songMap = await import(pathToFileURL(join(out, 'stage/songMap.js')).href);
  const acoustics = await import(pathToFileURL(join(out, 'stage/acoustics.js')).href);
  return { model, palette, features, beatClock, sections, director, fixtures, mixer, perform, trackClock, songs, replay, takeEdit, songMap, acoustics, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

let mods;
try {
  mods = await loadModules();
} catch (e) {
  console.log(`  FAIL  compile src/stage/*.ts\n${e.stderr ? e.stderr.toString() : e}`);
  process.exit(1);
}
const { model, palette, features, beatClock, sections, director, fixtures, mixer, perform, trackClock, songs, replay, takeEdit, songMap, acoustics, cleanup } = mods;
const { BUILT_IN, BUILT_IN_INFO, FIELDS, DEF, sanitizeStage, sanitizeStore, fixtureCount, mirrorItem, newItem, duplicateItem, ROOM_LIMITS } = model;
// The mockup's eight lanes, and the six fixture kinds added after it with their lanes, in LANES order.
const PHASE1_LANES = ['screens', 'lasers', 'beams', 'tubes', 'strobes', 'co2', 'flame', 'spark'];
const NEW_KINDS = ['mirrorball', 'pixelbar', 'par', 'followspot', 'confetti', 'lowfog'];
const NEW_LANES = ['mirrorball', 'pixels', 'wash', 'follow', 'confetti', 'fog'];
// Structure added with the builder's item list: nothing to light, so no lane.
const STRUCTURE_KINDS = ['riser', 'catwalk', 'tower'];
// What the acoustic model hears. Front fills and delay towers emit no light either.
const SOUND_KINDS = ['speaker', 'sub', 'frontfill', 'delaytower'];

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

// ── Live sections and the director ─────────
console.log('Sections and director');
const { createSectionState, stepSections } = sections;
const { LANES, sectionCues, resolveLanes, strobeIntervalBeats, createDirector, stepDirector, resetDirector } = director;
const { resetSections } = sections;
const SEC_BPM = 124;
const SEC_SPB = 60 / SEC_BPM;
const mkF = (kick, bass, hats, level) => ({ kick, bass, hats, vocals: 0.2, level });
const kickPulse = (beat) => Math.exp(-5 * (beat - Math.floor(beat)));

/**
 * Drives stepSections over a script of [bars, frame(beat, barInBlock)]. Beats
 * come from a fixed 124 BPM grid, not the clock, so only the section rules are
 * under test.
 */
function runSections(blocks, st = createSectionState(), t0 = 0) {
  const trace = [];
  let t = t0;
  for (const [bars, frame] of blocks) {
    const endT = t + bars * 4 * SEC_SPB;
    const startBeat = t / SEC_SPB;
    for (; t < endT - 1e-9; t += 1 / FPS) {
      const beat = t / SEC_SPB;
      const r = stepSections(st, t, beat, frame(beat, (beat - startBeat) / 4, bars));
      trace.push({ t, beat, section: r.section, startBeat: r.startBeat, dropIndex: r.dropIndex });
    }
  }
  return { st, trace, t };
}
const groove = (beat) => mkF(kickPulse(beat), 0.6, 0.4, 0.6);
const breakF = () => mkF(0, 0.2, 0.2, 0.3);
const buildF = (beat, bar, bars) => mkF(kickPulse(beat), 0.2, 0.4 + 0.4 * bar / bars, 0.3 + 0.4 * bar / bars);
const dropF = (beat) => mkF(kickPulse(beat), 0.9, 0.4, 0.85);
const firstAt = (trace, name, from = 0) => trace.find((x) => x.beat >= from && x.section === name);

const introRun = runSections([[8, groove]]);
check('bars 0 to 7 are intro', introRun.trace.every((x) => x.section === 'intro'));
const grooveRun = runSections([[40, groove]]);
check('steady groove for 32 bars after the intro never reports drop, break or build',
  grooveRun.trace.every((x) => x.section === 'intro' || x.section === 'groove'),
  [...new Set(grooveRun.trace.map((x) => x.section))].join(','));
check('and settles on groove once the intro is over', grooveRun.trace.at(-1).section === 'groove');

const breakRun = runSections([[24, groove], [8, breakF]]);
const brk = firstAt(breakRun.trace, 'break');
check('kick 0 and low level for 8 bars after a groove reports break', brk !== undefined);
check('and it lands on a bar boundary within one frame', brk && brk.beat % 4 < 1 / FPS / SEC_SPB + 1e-9,
  brk && (brk.beat % 4).toFixed(4));

const buildRun = runSections([[24, groove], [8, buildF]]);
const bld = firstAt(buildRun.trace, 'build', 96);
check('rising level with hats up and bass down reports build', bld !== undefined);
check('and not before the build began', bld && bld.beat >= 96);

const dropRun = runSections([[24, groove], [8, breakF], [2, dropF]]);
const dr = firstAt(dropRun.trace, 'drop', 128);
check('kick and bass returning after a break reports drop within 1 bar', dr !== undefined && dr.beat - 128 <= 4 + 0.1,
  dr && (dr.beat - 128).toFixed(2));
check('the first drop is dropIndex 0', dr && dr.dropIndex === 0);
const drop2Run = runSections([[24, groove], [8, breakF], [8, dropF], [6, breakF], [4, dropF]]);
const dr2 = drop2Run.trace.filter((x) => x.section === 'drop').at(-1);
check('a second drop reports dropIndex 1', dr2 && dr2.dropIndex === 1, dr2 && String(dr2.dropIndex));

// A hard cut into the drop, at every distance before a bar line. The detector
// judges only at bar lines against a 2 s average, so a cut shortly before one
// is judged before the energy has risen; it used to hand the break to groove
// there, and groove never enters drop.
for (const off of [0, 0.25, 0.5, 0.75, 0.95]) {
  const cut = 132 - 4 * off;
  const run = runSections([[24, groove], [(cut - 96) / 4, breakF], [3, dropF]]);
  const d = firstAt(run.trace, 'drop', cut);
  check(`a hard-cut drop ${off} of a bar before a bar line reads drop within 2 bars, dropIndex 0`,
    d !== undefined && d.beat - cut <= 8 + 0.1 && d.dropIndex === 0,
    d && `${(d.beat - cut).toFixed(2)} beats after the cut, dropIndex ${d.dropIndex}`);
}
// The other side of that rule: a kick returning at the SAME energy is groove, not a drop.
const softBreak = () => mkF(0, 0.5, 0.2, 0.5);
const softGroove = (beat) => mkF(kickPulse(beat), 0.52, 0.4, 0.52);
const softRun = runSections([[24, groove], [8, softBreak], [8, softGroove]]);
check('the soft break is seen as a break', firstAt(softRun.trace, 'break', 96) !== undefined);
check('a groove that does not exceed 1.15x the long average after a break never reads drop',
  !softRun.trace.some((x) => x.section === 'drop') && softRun.trace.at(-1).section === 'groove',
  [...new Set(softRun.trace.map((x) => x.section))].join(','));

// Every change of section lands on a bar line, within one frame, on a full song.
const songRun = runSections([[24, groove], [8, breakF], [8, dropF], [8, groove], [8, buildF], [8, dropF], [6, breakF], [4, dropF]]);
const frameBeats = 1 / FPS / SEC_SPB;
let offBar = 0, shortRuns = [];
{
  let runStart = 0;
  songRun.trace.forEach((x, i) => {
    if (i === 0) return;
    const p = songRun.trace[i - 1];
    if (x.section !== p.section || x.startBeat !== p.startBeat) {
      const into = x.beat % 4;
      if (!(into < frameBeats + 1e-9)) offBar++;
      const len = (x.startBeat - songRun.trace[runStart].startBeat) / 4;
      if (len < 4 && x.section !== 'drop') shortRuns.push(`${p.section} ${len} bars`);
      runStart = i;
    }
  });
}
check('every change of section lands on beat % 4 === 0, within one frame', offBar === 0, `${offBar} off-bar changes`);
check('no section that is not cut short by a drop lasts under 4 bars', shortRuns.length === 0, shortRuns.join('; '));
check('the whole song reports intro, groove, break, build and drop',
  ['intro', 'groove', 'break', 'build', 'drop'].every((n) => songRun.trace.some((x) => x.section === n)),
  [...new Set(songRun.trace.map((x) => x.section))].join(','));

// Strobe cap
const capErrors = [];
for (let bpm = 60; bpm <= 200; bpm += 2) {
  for (const rate of ['16th', '8th', 'beat', 'ramp']) {
    const sec = strobeIntervalBeats(rate, rate === 'ramp' ? 14.4 : 0, 16, bpm, false) * 60 / bpm;
    if (!(sec >= 1 / 3 - 1e-9)) capErrors.push(`${rate}@${bpm}=${sec.toFixed(3)}`);
  }
}
check('strobe interval is never under 1/3 s at 60 to 200 BPM, all rates, fullStrobe off', capErrors.length === 0, capErrors.slice(0, 4).join(' '));
check('with fullStrobe on, 16th is 0.25 beat', strobeIntervalBeats('16th', 0, 16, 174, true) === 0.25);

// Resolved over time at 174 BPM: measure the gap between flashes (flashAge resets).
function flashGaps(cues, fromBeat, seconds, bpm, fullStrobe = false) {
  const spb = 60 / bpm;
  let prev = null, lastFlashT = null, minGap = Infinity, flashes = 0;
  for (let t = 0; t < seconds; t += 1 / FPS) {
    const lanes = resolveLanes(cues, fromBeat + t / spb, bpm, fullStrobe);
    const fa = lanes.strobes.flashAge;
    if (lanes.strobes.on && prev !== null && fa < prev) {
      flashes++;
      if (lastFlashT !== null) minGap = Math.min(minGap, t - lastFlashT);
      lastFlashT = t;
    }
    prev = lanes.strobes.on ? fa : null;
  }
  return { flashes, minGap };
}
const dropCues174 = sectionCues('drop', 0, 128, 0, false).filter((c) => c.lane === 'strobes');
const g1 = flashGaps(dropCues174, 0, 4, 174);
check('a drop strobe at 174 BPM over 4 s never flashes twice within 1/3 s', g1.minGap >= 1 / 3 - 1 / FPS, `min gap ${g1.minGap}`);
const rampCues174 = sectionCues('build', 0, Infinity, 0, false).filter((c) => c.lane === 'strobes');
const g2 = flashGaps(rampCues174, 16, 8, 174);
check('a build ramp at 174 BPM flashes, and never twice within 1/3 s', g2.flashes > 2 && g2.minGap >= 1 / 3 - 1 / FPS, `${g2.flashes} flashes, min gap ${g2.minGap}`);
const g3 = flashGaps(sectionCues('drop', 0, 128, 0, true).filter((c) => c.lane === 'strobes'), 120, 1, 174);
// The last drop's 16th strobes are skipped in live mode, so its only strobe is
// the 4-beat `hit`. This proves the 16ths are gone and the hit is there; it
// does not prove the hit flashes (no flash is counted on a lane's first frame).
check('the last drop of a track has no 16th strobes: its only strobe cue is the hit, with no flash late in the drop and no second one in its first second', g3.flashes === 0 && flashGaps(sectionCues('drop', 0, 128, 0, true).filter((c) => c.lane === 'strobes'), 0, 1, 174).minGap === Infinity && sectionCues('drop', 0, 128, 0, true).some((c) => c.lane === 'strobes' && c.rate === 'hit'));

// Idle
const idleLanes = stepDirector(createDirector(), { tS: 10 * 60 / 124, beat: 10, bpm: 124, section: 'idle', startBeat: 0, dropIndex: 0, fullStrobe: false });
check('idle: strobes, co2, flame and spark are off', ['strobes', 'co2', 'flame', 'spark'].every((k) => idleLanes[k].on === false));
check('idle: beams sweep at 0.15 and the rest of the lanes are off',
  idleLanes.beams.on && idleLanes.beams.pat === 'sweep' && idleLanes.beams.lvl === 0.15 &&
  ['screens', 'lasers', 'tubes'].every((k) => idleLanes[k].on === false));
// Silence is not a show: a mirror ball or a followspot left on between tracks lights an empty room.
check('director: idle leaves the six new lanes off', NEW_LANES.every((k) => idleLanes[k]?.on === false),
  NEW_LANES.map((k) => `${k} ${idleLanes[k]?.on}`).join(', '));

// CO2 cooldown and effects
function runDirector(script, bpm = 124) {
  const d = createDirector();
  const starts = { co2: new Set(), flame: new Set(), spark: new Set() };
  let sparkOn = false, flameOn = false, last;
  for (const [from, to, section, startBeat, dropIndex] of script) {
    for (let beat = from; beat < to; beat += 1 / 16) {
      last = stepDirector(d, { tS: beat * 60 / bpm, beat, bpm, section, startBeat, dropIndex, fullStrobe: false });
      for (const k of ['co2', 'flame', 'spark']) for (const age of last[k].fires) starts[k].add(Math.round((beat - age * bpm / 60) * 4) / 4);
      sparkOn ||= last.spark.on; flameOn ||= last.flame.on;
    }
  }
  return { starts, sparkOn, flameOn };
}
const c16 = runDirector([[0, 16, 'drop', 0, 0], [16, 30, 'drop', 16, 1]]);
check('two drop entries 16 beats apart produce one CO2 fire', c16.starts.co2.size === 1, `${c16.starts.co2.size}`);
const c40 = runDirector([[0, 40, 'drop', 0, 0], [40, 50, 'drop', 40, 1]]);
check('two drop entries 40 beats apart produce two CO2 fires', c40.starts.co2.size === 2, `${c40.starts.co2.size}`);
const first = runDirector([[0, 40, 'drop', 0, 0]]);
check('first drop: flame fires on bars 0 to 7, 8 fires over 32 beats, and no spark',
  first.starts.flame.size === 8 && !first.sparkOn, `${first.starts.flame.size} fires, spark ${first.sparkOn}`);
const second = runDirector([[0, 40, 'drop', 0, 1]]);
check('second drop: spark on and no flame', second.sparkOn && !second.flameOn);

// Track changes
{
  // The wall clock runs on while the beats go back: these are track changes, not time travel.
  let wallS = 0;
  const stepAt = (d, beat, section, startBeat, dropIndex) => stepDirector(d, { tS: wallS += 1 / FPS, beat, bpm: 124, section, startBeat, dropIndex, fullStrobe: false });
  const d = createDirector();
  for (let b = 400; b < 420; b += 1 / 16) stepAt(d, b, 'drop', 400, 0);
  resetDirector(d);
  let sawCo2 = false, stale = false;
  for (let b = 410; b < 414; b += 1 / 16) {
    const l = stepAt(d, b, 'drop', 410, 0);
    sawCo2 ||= l.co2.fires.length > 0;
    stale ||= d.cues.some((c) => c.s < 410);
  }
  check('after resetDirector a drop 10 beats later still fires CO2, and no pre-reset cue remains', sawCo2 && !stale);

  const d2 = createDirector();
  for (let b = 400; b < 420; b += 1 / 16) stepAt(d2, b, 'drop', 400, 0);
  let co2Back = false, staleBack = false;
  for (let b = 100; b < 104; b += 1 / 16) {
    const l = stepAt(d2, b, 'drop', 100, 0);
    co2Back ||= l.co2.fires.length > 0;
    staleBack ||= d2.cues.some((c) => c.s >= 400);
  }
  check('a startBeat that goes backwards behaves like a reset', co2Back && !staleBack);

  const st = createSectionState();
  runSections([[24, groove], [8, breakF], [2, dropF]], st);
  resetSections(st);
  const after = stepSections(st, 0, 0, groove(0));
  check('resetSections then stepSections gives intro and dropIndex 0', after.section === 'intro' && after.dropIndex === 0);
}

// sectionCues against the mockup's autoCues for a 32-bar first drop. The
// mockup has the eight Phase 1 lanes only, so it stays the oracle for those;
// the six lanes added after it are pinned against the plan further down.
const dropList = sectionCues('drop', 0, 128, 0, false).filter((c) => PHASE1_LANES.includes(c.lane)).map(({ id, ...c }) => c);
const dropBase = { lvl: 1, pat: 'fixture', pal: 'song', content: 'fixture', rate: 'beat', fire: 'once' };
const expectDrop = [
  { lane: 'screens', s: 0, e: 128, content: 'spectrum' },
  { lane: 'lasers', s: 0, e: 32, pat: 'fixture' },
  { lane: 'lasers', s: 32, e: 128, pat: 'chaos' },
  { lane: 'beams', s: 0, e: 128, pat: 'ballyhoo' },
  { lane: 'tubes', s: 0, e: 128, pat: 'chase' },
  { lane: 'strobes', s: 0, e: 4, rate: 'hit' },
  { lane: 'co2', s: 0, e: 2, fire: 'once' },
  { lane: 'flame', s: 0, e: 32, fire: 'bar' },
].map((o) => ({ ...dropBase, ...o }));
check("sectionCues('drop', 0, 128, 0, false) matches the mockup's cue list", isDeepStrictEqual(dropList, expectDrop), JSON.stringify(dropList.map((c) => c.lane + c.s)));
const openDrop = sectionCues('build', 8, Infinity, 0, false).find((c) => c.lane === 'strobes');
check('open-ended build: strobes run from s+16 as a ramp', openDrop && openDrop.s === 24 && openDrop.e === Infinity && openDrop.rate === 'ramp');
check('LANES lists the mockup\'s eight lanes in mockup order, then the six new ones each on its kind; co2, flame and confetti are hit lanes',
  LANES.map((l) => l.id).join() === [...PHASE1_LANES, ...NEW_LANES].join() &&
  LANES.filter((l) => l.hit).map((l) => l.id).join() === 'co2,flame,confetti' &&
  NEW_LANES.every((id, k) => isDeepStrictEqual(LANES.find((l) => l.id === id)?.kinds, [NEW_KINDS[k]])) &&
  NEW_LANES.map((id) => LANES.find((l) => l.id === id)?.name).join() === 'Mirror ball,Pixel bars,PAR wash,Followspot,Confetti,Low fog',
  LANES.map((l) => l.id).join());

// The six new lanes, cue by cue, as the plan gives them. A drop past the
// second runs the drop's swapped palette, and only the second fires confetti.
{
  const fmt = (c) => `${c.lane}@${c.s}-${c.e}:${c.lvl}${c.pat !== 'fixture' ? ' ' + c.pat : ''}${c.pal !== 'song' ? ' ' + c.pal : ''}${c.lane === 'confetti' ? ' ' + c.fire : ''}`;
  const got = (type, dropIndex) => sectionCues(type, 0, 64, dropIndex, false).filter((c) => NEW_LANES.includes(c.lane)).map(fmt).sort().join('; ');
  const want = {
    intro: ['wash@0-64:0.4', 'fog@0-64:0.6', 'follow@0-64:0.7'],
    groove: ['pixels@0-64:0.6 chase', 'wash@0-64:0.5'],
    build: ['pixels@0-64:0.8 chase', 'wash@0-64:0.7', 'fog@0-64:0.8', 'follow@0-64:0.8'],
    drop0: ['pixels@0-64:1 chase', 'wash@0-64:1', 'follow@0-64:1'],
    drop1: ['pixels@0-64:1 chase songAlt', 'wash@0-64:1 songAlt', 'follow@0-64:1', 'confetti@0-2:1 once'],
    drop2: ['pixels@0-64:1 chase songAlt', 'wash@0-64:1 songAlt', 'follow@0-64:1'],
    break: ['mirrorball@0-64:0.8 fixture', 'wash@0-64:0.25 fixture', 'follow@0-64:0.9', 'fog@0-64:0.5', 'pixels@0-64:0.3 still'],
  };
  const bad = Object.entries(want).filter(([k, w]) => {
    const [type, di] = k.startsWith('drop') ? ['drop', +k.slice(4)] : [k, 0];
    return got(type, di) !== [...w].sort().join('; ');
  }).map(([k]) => `${k}: ${got(k.startsWith('drop') ? 'drop' : k, k.startsWith('drop') ? +k.slice(4) : 0)}`);
  check('director: sectionCues gives the six new lanes the plan\'s cues and levels in every section', bad.length === 0, bad.join(' | '));
}
checkTry('director: only the break lights the mirror ball', () => {
  const lit = [];
  for (const [section, dropIndex] of [['intro', 0], ['groove', 0], ['build', 0], ['drop', 0], ['drop', 1], ['break', 0]]) {
    const l = stepDirector(createDirector(), { tS: 6 * 60 / 124, beat: 6, bpm: 124, section, startBeat: 4, dropIndex, fullStrobe: false });
    if (l.mirrorball.on) lit.push(`${section}@${l.mirrorball.lvl}`);
  }
  const cued = ['intro', 'groove', 'build', 'drop', 'break'].filter((t) => [0, 1, 2].some((di) => sectionCues(t, 0, 64, di, false).some((c) => c.lane === 'mirrorball')));
  return { ok: lit.join() === 'break@0.8' && cued.join() === 'break', detail: `lit ${lit.join() || 'none'}, cued ${cued.join() || 'none'}` };
});
// R72: the mirror ball's Pin spot color is a control, so the AI's break must
// use it. With the song's palette there, the field did nothing under the AI.
{
  const ball = sectionCues('break', 0, 64, 0, false).find((c) => c.lane === 'mirrorball');
  check('director: the break\'s mirror ball cue plays the fixture\'s own colors (R72)', ball?.pal === 'fixture', ball?.pal);
}
checkTry('director: confetti fires once at the second drop and never at the first', () => {
  const d = createDirector(), bpm = 124, fires = new Set();
  const script = [[0, 40, 'drop', 0, 0], [40, 56, 'break', 40, 1], [56, 96, 'drop', 56, 1], [96, 112, 'break', 96, 2], [112, 150, 'drop', 112, 2]];
  for (const [from, to, section, startBeat, dropIndex] of script) {
    for (let beat = from; beat < to; beat += 1 / 16) {
      const l = stepDirector(d, { tS: beat * 60 / bpm, beat, bpm, section, startBeat, dropIndex, fullStrobe: false });
      for (const age of l.confetti.fires) fires.add(Math.round((beat - age * bpm / 60) * 4) / 4);
    }
  }
  return { ok: fires.size === 1 && fires.has(56), detail: `fired at ${[...fires].join() || 'none'}` };
});
{
  // A lane no section ever cues is a lane the AI never plays: its fixtures sit dark until someone presses a pad.
  const cued = new Set();
  for (const t of ['intro', 'groove', 'build', 'drop', 'break']) for (const di of [0, 1, 2]) for (const c of sectionCues(t, 0, 64, di, false)) cued.add(c.lane);
  check('director: every lane appears in some section\'s cues', LANES.length === 14 && LANES.every((l) => cued.has(l.id)),
    `${LANES.length} lanes, never cued: ${LANES.filter((l) => !cued.has(l.id)).map((l) => l.id).join() || 'none'}`);
}

// ── Fixture frame ─────────
// The frame is what hardware would receive (spec D10), so the strobe cap, the
// blackout and the pyro requests are asserted on it, not only on the lanes.
// Every frame here comes from the real director's lanes.
console.log('Fixture frame');
const { computeFixtures, beamWorld, rayLength, beamInZone, audienceZones, PIXELS_PER_TUBE } = fixtures;
const { CUE_DEFAULTS } = director;
const NEON = palette.PALS.neon.c;
const TOGGLES = { freeze: false, blinder: false, blackout: false, safety: false, fullStrobe: false };
const FEAT = { kick: 0.8, bass: 0.6, hats: 0.4, vocals: 0.3, level: 0.7 };
const FIXTURE_KINDS = new Set(['laser', 'heads', 'tubes', 'strobe', 'blinder', 'screen', 'co2', 'flame', 'spark', ...NEW_KINDS]);

/** A frame from a fresh (or the given) director, `section` entered at `startBeat` and seen at `beat`. */
function frameAt(stage, { beat, bpm = 124, section = 'drop', startBeat = 0, dropIndex = 0, toggles = TOGGLES, features = FEAT, d = createDirector(), reuse, edit } = {}) {
  const lanes = stepDirector(d, { tS: beat * 60 / bpm, beat, bpm, section, startBeat, dropIndex, fullStrobe: toggles.fullStrobe });
  if (edit) edit(lanes);
  return computeFixtures(stage, { tS: beat * 60 / bpm, beat, bpm, features, lanes, palette: NEON, toggles }, reuse);
}
function levels(f) {
  const dimmers = [], firing = [], pixels = [];
  for (const s of f.fixtures) {
    if (s.kind === 'laser') s.beams.forEach((b) => dimmers.push(b.dimmer));
    else if (s.kind === 'heads') s.heads.forEach((h) => dimmers.push(h.dimmer));
    else if (s.kind === 'tubes') s.tubes.forEach((t) => t.forEach((p) => pixels.push(p.r, p.g, p.b)));
    else if (s.kind === 'strobe' || s.kind === 'blinder') s.units.forEach((u) => dimmers.push(u.dimmer));
    else if (s.kind === 'screen') { dimmers.push(s.dimmer); if (s.edge) pixels.push(s.edge.r, s.edge.g, s.edge.b); }
    else s.units.forEach((u) => firing.push(u.firing));
  }
  return { dimmers, firing, pixels };
}
const unitsOf = (f, kind) => f.fixtures.filter((s) => s.kind === kind).flatMap((s) => s.units ?? s.heads ?? s.beams ?? s.tubes);

// Determinism and refilling in place.
const fA = frameAt(festival, { beat: 37.3 });
check('the same inputs give deep-equal frames', isDeepStrictEqual(fA, frameAt(festival, { beat: 37.3 })));
check('fixtures follow stage.items order, with the structure left out',
  fA.fixtures.map((s) => s.id).join() === festival.items.filter((i) => FIXTURE_KINDS.has(i.kind)).map((i) => i.id).join());
{
  const reused = frameAt(festival, { beat: 10 });
  const color0 = reused.fixtures.find((s) => s.kind === 'laser').beams[0].color;
  const again = frameAt(festival, { beat: 37.3, reuse: reused });
  check('refilling a frame gives one deep-equal to a fresh frame', again === reused && isDeepStrictEqual(again, fA));
  check('and refills it in place, down to the colour objects', again.fixtures.find((s) => s.kind === 'laser').beams[0].color === color0);
  const club = BUILT_IN.find((s) => s.id === 'club');
  const swapped = frameAt(club, { beat: 37.3, reuse: frameAt(festival, { beat: 10 }) });
  check('refilling a frame built for another stage gives that stage\'s fresh frame',
    isDeepStrictEqual(swapped, frameAt(club, { beat: 37.3 })));
}

// Blackout. Beat 0.5 of a drop has the hit strobe, CO2 and flames all going,
// so the lit case proves there was something to black out.
{
  const lit = levels(frameAt(festival, { beat: 0.5 }));
  const dark = levels(frameAt(festival, { beat: 0.5, toggles: { ...TOGGLES, blackout: true, blinder: true } }));
  check('at the top of a drop something is lit and something is firing',
    lit.dimmers.some((x) => x > 0.1) && lit.firing.some(Boolean) && lit.pixels.some((x) => x > 0.01));
  check('blackout (even with Blinder held): every dimmer is 0', dark.dimmers.length > 0 && dark.dimmers.every((x) => x === 0));
  check('and every firing is false', dark.firing.length > 0 && dark.firing.every((x) => x === false));
  check('and every tube pixel and screen edge is black', dark.pixels.length > 0 && dark.pixels.every((x) => x === 0));
}

// Blinder: strobes and blinders at full while it is held, whatever the lane says.
{
  const off = frameAt(festival, { beat: 10 });
  const held = frameAt(festival, { beat: 10, toggles: { ...TOGGLES, blinder: true } });
  const flashers = (f) => [...unitsOf(f, 'strobe'), ...unitsOf(f, 'blinder')].map((u) => u.dimmer);
  check('Blinder held puts every strobe and blinder unit at full', flashers(off).every((x) => x === 0) && flashers(held).length === 12 && flashers(held).every((x) => x === 1));
  // The Blinder's white wash over the screens is part of the show, so it is
  // in the frame (D10): an LED wall output reads it from there, as the preview does.
  const blasts = (f) => f.fixtures.filter((x) => x.kind === 'screen').map((x) => x.blast);
  const dark = frameAt(festival, { beat: 10, toggles: { ...TOGGLES, blinder: true, blackout: true } });
  check('Blinder held sets every screen\'s blast to 1, none otherwise, and Blackout wins',
    blasts(held).length > 0 && blasts(held).every((x) => x === 1) && blasts(off).every((x) => x === 0) && blasts(dark).every((x) => x === 0),
    `held ${blasts(held)}, off ${blasts(off)}, blackout ${blasts(dark)}`);
}

// Freeze holds movement at the beat of the frame being refilled (mockup frozenMb).
{
  const pans = (f) => JSON.stringify(f.fixtures.filter((s) => s.kind === 'heads').flatMap((s) => s.heads.map((h) => [h.pan, h.tilt])));
  const held = frameAt(festival, { beat: 10 });
  const at10 = pans(held);
  const frozen = frameAt(festival, { beat: 14.5, toggles: { ...TOGGLES, freeze: true }, reuse: held });
  check('Freeze holds every head where it was', frozen.beat === 10 && pans(frozen) === at10);
  const thawed = frameAt(festival, { beat: 14.5, reuse: frozen });
  check('and letting go moves them on', thawed.beat === 14.5 && pans(thawed) !== at10);
}

// The strobe cap, on the frame (spec D8). A live drop never knows it is the
// last, so the mockup's last-drop 16th strobes (autoCues L626) go in by hand.

/** Every strobe and blinder unit's dimmer, appended to its own series. */
function recordFlashers(series, f, kinds) {
  for (const s of f.fixtures) {
    if (!kinds.includes(s.kind)) continue;
    s.units.forEach((u, k) => {
      const key = `${s.id}:${k}`;
      if (!series.has(key)) series.set(key, []);
      series.get(key).push(u.dimmer);
    });
  }
}

/** Rising edges through 0.5 per unit: the most in any 1 s, and the fewest any unit had. */
function edgeStats(series, HZ) {
  let worst = 0, fewest = Infinity;
  for (const xs of series.values()) {
    const edges = [];
    for (let n = 1; n < xs.length; n++) if (xs[n - 1] < 0.5 && xs[n] >= 0.5) edges.push(n / HZ);
    fewest = Math.min(fewest, edges.length);
    for (let a = 0; a < edges.length; a++) {
      let b = a;
      while (b < edges.length && edges[b] - edges[a] < 1 - 1e-9) b++;
      worst = Math.max(worst, b - a);
    }
  }
  return { worst, fewest, units: series.size };
}

function strobeEdges(fullStrobe) {
  const bpm = 174, HZ = 240, d = createDirector(), toggles = { ...TOGGLES, fullStrobe };
  const step = (beat) => stepDirector(d, { tS: beat * 60 / bpm, beat, bpm, section: 'drop', startBeat: 0, dropIndex: 0, fullStrobe });
  step(0);
  d.cues.push({ ...CUE_DEFAULTS, id: 'strobes:16th', lane: 'strobes', s: 4, e: Infinity, lvl: 0.8, rate: '16th' });
  const series = new Map();
  let f, rate = '16th';
  for (let n = 0; n < 4 * HZ; n++) {
    const beat = 4 + (n / HZ) * bpm / 60, lanes = step(beat);
    // Capped, 16ths at 174 BPM flash once a beat, exactly as a 'beat' cue
    // does, so the edge count alone cannot tell which cue the lane is
    // running. The lane's age can: only the cue that starts at beat 4 gives
    // this one, so it is the cue that won the lane on every sample.
    const c16 = d.cues.find((c) => c.id === 'strobes:16th');
    if (!(c16 && c16.rate === '16th' && lanes.strobes.on && Math.abs(lanes.strobes.age - (beat - c16.s) * 60 / bpm) < 1e-9)) {
      rate = `not 16th at beat ${beat.toFixed(3)}`;
    }
    f = computeFixtures(festival, { tS: n / HZ, beat, bpm, features: FEAT, lanes, palette: NEON, toggles }, f);
    recordFlashers(series, f, ['strobe']);
  }
  return { ...edgeStats(series, HZ), rate };
}
const capped = strobeEdges(false);
check('16th strobes at 174 BPM: at most 3 rising edges through 0.5 in any 1 s, on every strobe unit',
  capped.units === 8 && capped.rate === '16th' && capped.worst <= 3 && capped.fewest >= 8,
  `${capped.units} units, lane ${capped.rate}, worst ${capped.worst}/s, fewest ${capped.fewest} edges in 4 s`);
const full = strobeEdges(true);
check('with Full-speed strobes on they exceed 3 a second', full.worst > 3, `worst ${full.worst}/s`);

// The cap above holds in beats, and beats are not seconds: the live clock
// moves in jumps. An acquisition re-phase applies up to half a beat in one
// frame and a locked correction up to 0.0375 (GAIN x WINDOW_BEATS in
// beatClock.ts), and every jump that crosses a flash's grid point is that
// flash, early. At 87 BPM, where estimateTempo folds drum and bass, capped
// 16ths sit 0.345 s apart, so a jump lands a flash about 0.07 s after the
// last. These drive the director with a scripted clock that jumps, and count
// what the frame does on every strobe AND blinder unit, at 240 Hz.
function liveEdges({ seconds, bpmAt, nudge }) {
  const HZ = 240, d = createDirector(), toggles = TOGGLES;
  const step = (tS, beat, bpm) => stepDirector(d, { tS, beat, bpm, section: 'drop', startBeat: 0, dropIndex: 0, fullStrobe: false });
  step(-10, 0, bpmAt(0));
  d.cues.push({ ...CUE_DEFAULTS, id: 'strobes:16th', lane: 'strobes', s: 4, e: Infinity, lvl: 1, rate: '16th' });
  const series = new Map();
  let f, beat = 4;
  for (let n = 0; n < seconds * HZ; n++) {
    const tS = n / HZ, bpm = bpmAt(tS);
    if (n > 0) {
      const prev = beat;
      beat += bpm / 60 / HZ;
      beat += nudge(prev, beat);
    }
    const lanes = step(tS, beat, bpm);
    f = computeFixtures(festival, { tS, beat, bpm, features: FEAT, lanes, palette: NEON, toggles }, f);
    recordFlashers(series, f, ['strobe', 'blinder']);
  }
  return edgeStats(series, HZ);
}
/** +`beats` on the sample after any sample that crossed a grid point `iv` apart from beat 4: right after every flash. */
function jumpAfterEveryFlash(iv, beats) {
  let armed = false;
  return (prev, cur) => {
    const j = armed ? beats : 0;
    armed = Math.floor((cur + j - 4) / iv + 1e-9) > Math.floor((prev - 4) / iv + 1e-9);
    return j;
  };
}
const jumped = liveEdges({ seconds: 4, bpmAt: () => 87, nudge: jumpAfterEveryFlash(0.5, 0.4) });
check('a +0.4-beat clock jump right after every flash at 87 BPM: at most 3 rising edges in any 1 s, on every strobe and blinder unit',
  jumped.units === 12 && jumped.worst <= 3 && jumped.fewest >= 8,
  `${jumped.units} units, worst ${jumped.worst}/s, fewest ${jumped.fewest} edges in 4 s`);
// A kick heard early is corrected just before the beat it belongs to, which
// is where the next capped flash sits. Between 86 and 90 BPM capped 16ths are
// 0.333 to 0.349 s apart, so shaving 0.0375 beat off one gap in two is enough.
const sweepS = 20;
const swept = liveEdges({
  seconds: sweepS,
  bpmAt: (tS) => 85 + 10 * tS / sweepS,
  nudge: (prev, cur) => (Math.floor(cur - 0.9) > Math.floor(prev - 0.9) ? 0.0375 : 0),
});
check('a BPM sweep from 85 to 95 with a locked correction every beat: at most 3 rising edges in any 1 s, on every strobe and blinder unit',
  swept.units === 12 && swept.worst <= 3 && swept.fewest >= sweepS,
  `${swept.units} units, worst ${swept.worst}/s, fewest ${swept.fewest} edges in ${sweepS} s`);

// Pyro.
{
  const idle = stepDirector(createDirector(), { tS: 10 * 60 / 124, beat: 10, bpm: 124, section: 'idle', startBeat: 0, dropIndex: 0, fullStrobe: false });
  const quiet = levels(computeFixtures(festival, { tS: 5, beat: 10, bpm: 124, features: FEAT, lanes: idle, palette: NEON, toggles: TOGGLES }));
  check('idle lanes: no effect is firing', quiet.firing.length === 20 && quiet.firing.every((x) => x === false));
  const d = createDirector(), bpm = 124;
  const at = (tS) => frameAt(festival, { beat: tS * bpm / 60, bpm, d });
  const c0 = unitsOf(at(0), 'co2'), c15 = unitsOf(at(1.5), 'co2'), c26 = unitsOf(at(2.6), 'co2');
  check('a drop\'s first beat has all 6 CO2 units firing', c0.length === 6 && c0.every((u) => u.firing && u.ageS === 0));
  check('and none 1.5 s later, though the shot is still in the air', c15.every((u) => !u.firing && Math.abs(u.ageS - 1.5) < 1e-9),
    c15.map((u) => u.ageS).join());
  check('ageS is null once more than 2.5 s have passed', c26.every((u) => u.ageS === null));
  const sparks = unitsOf(frameAt(festival, { beat: 10, dropIndex: 1 }), 'spark');
  check('a later drop\'s sparks fire for as long as their lane is on, aged from its start',
    sparks.length === 8 && sparks.every((u) => u.firing && Math.abs(u.ageS - 10 * 60 / 124) < 1e-9) &&
    unitsOf(frameAt(festival, { beat: 10, dropIndex: 0 }), 'spark').every((u) => !u.firing && u.ageS === null));
}

// Shape.
check('festival yields 8 laser states', fA.fixtures.filter((s) => s.kind === 'laser').length === 8);
check('its heads and strobe units match fixtureCount',
  unitsOf(fA, 'heads').length === fixtureCount(festival, 'heads') && unitsOf(fA, 'strobe').length === fixtureCount(festival, 'strobe'),
  `${unitsOf(fA, 'heads').length} heads, ${unitsOf(fA, 'strobe').length} strobes`);
check('every tube has PIXELS_PER_TUBE (16) pixels',
  PIXELS_PER_TUBE === 16 && BUILT_IN.every((s) => frameAt(s, { beat: 3 }).fixtures.every((x) => x.kind !== 'tubes' || (x.tubes.length > 0 && x.tubes.every((t) => t.length === PIXELS_PER_TUBE)))));
{
  const d = createDirector();
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], f, pat = '';
  for (let t = 0; t < 10; t += 1 / FPS) {
    const lanes = stepDirector(d, { tS: t, beat: t * 124 / 60, bpm: 124, section: 'drop', startBeat: 0, dropIndex: 0, fullStrobe: false });
    pat = lanes.beams.pat;
    f = computeFixtures(festival, { tS: t, beat: t * 124 / 60, bpm: 124, features: FEAT, lanes, palette: NEON, toggles: TOGGLES }, f);
    for (const h of unitsOf(f, 'heads')) {
      lo = [Math.min(lo[0], h.pan), Math.min(lo[1], h.tilt)];
      hi = [Math.max(hi[0], h.pan), Math.max(hi[1], h.tilt)];
    }
  }
  check('over 10 s of ballyhoo, heads pan stays in [-270, 270] and tilt in [-135, 135], and they do move',
    pat === 'ballyhoo' && lo[0] >= -270 && hi[0] <= 270 && lo[1] >= -135 && hi[1] <= 135 && hi[0] - lo[0] > 30,
    `pan ${lo[0].toFixed(1)}..${hi[0].toFixed(1)}, tilt ${lo[1].toFixed(1)}..${hi[1].toFixed(1)}`);
}

// Geometry.
{
  const near = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) < eps);
  const beam = (pan, tilt) => ({ pan, tilt, color: { r: 1, g: 1, b: 1 }, dimmer: 1 });
  const L0 = { ...DEF.laser, id: 'laser-t', kind: 'laser', x: 0, y: 10, z: -15, yaw: 0 };
  const w0 = beamWorld(L0, 0, beam(0, 0));
  check('beamWorld: an unrotated laser at (0, 10, -15), pan 0 tilt 0, points along +z from its own origin',
    near(w0.dir, [0, 0, 1]) && near(w0.origin, [0, 10, -15]), JSON.stringify(w0));
  const turned = { ...L0, yaw: 90 };
  const w90 = beamWorld(turned, 0, beam(0, 0));
  const wm = beamWorld(mirrorItem(turned, new Set([L0.id])), 0, beam(0, 0));
  check('with yaw 90 it points along +x, and its mirror along -x', near(w90.dir, [1, 0, 0]) && near(wm.dir, [-1, 0, 0]),
    `${w90.dir.map((v) => v.toFixed(3))} / ${wm.dir.map((v) => v.toFixed(3))}`);
  check('positive pan turns toward the item\'s own +x, positive tilt up',
    beamWorld(L0, 0, beam(30, 0)).dir[0] > 0.4 && beamWorld(L0, 0, beam(0, 30)).dir[1] > 0.4);
  const H = { ...DEF.heads, id: 'heads-t', kind: 'heads', x: -5, y: 8, z: -12, yaw: 20, count: 4, gap: 2 };
  const Hm = mirrorItem(H, new Set([H.id]));
  check('a mirrored row\'s unit i hangs at the reflection of the original\'s unit n-1-i',
    [0, 1, 2, 3].every((i) => { const a = beamWorld(Hm, i, beam(0, 0)).origin, b = beamWorld(H, 3 - i, beam(0, 0)).origin; return near(a, [-b[0], b[1], b[2]]); }));
  const out = { origin: [0, 0, 0], dir: [0, 0, 0] };
  check('beamWorld fills a given result in place', beamWorld(H, 1, beam(10, -20), out) === out && near(out.dir, beamWorld(H, 1, beam(10, -20)).dir));

  check('audienceZones: festival\'s crowd is x -26..26, z -12..32',
    isDeepStrictEqual(audienceZones(festival), [{ x0: -26, x1: 26, z0: -12, z1: 32 }]), JSON.stringify(audienceZones(festival)));
  const lip = { ...DEF.laser, id: 'laser-z', kind: 'laser', x: 0, y: 2, z: -15, yaw: 0 };
  const zoneHit = (tilt) => { const w = beamWorld(lip, 0, beam(0, tilt)); return beamInZone(festival, w.origin, w.dir, rayLength(festival.room, w.origin, w.dir)); };
  check('a laser at y = 2 tilted -20 deg toward the crowd is beamInZone', zoneHit(-20) === true);
  check('the same laser tilted +20 deg is not', zoneHit(20) === false);
  // From 10 m up the beam only counts once it has come down through 3 m.
  const high = { ...lip, y: 10 };
  const highHit = (tilt) => { const w = beamWorld(high, 0, beam(0, tilt)); return beamInZone(festival, w.origin, w.dir, rayLength(festival.room, w.origin, w.dir)); };
  check('from 10 m up, a beam that comes down into the crowd is in the zone; one that stays above 3 m to the far wall is not',
    highHit(-20) === true && highHit(-2) === false);
  const up = beamWorld(L0, 0, beam(0, 90));
  check('rayLength ends a beam at the ceiling, and never past 90 m',
    Math.abs(rayLength(festival.room, up.origin, up.dir) - 30) < 1e-6 && rayLength({ w: 400, d: 400, h: 400, z0: -200 }, w0.origin, w0.dir) === 90);
}

// The frame against the mockup's own maths. The mockup computes each beam's
// world direction and colour inline; these are its lines, copied as written
// (clamp L424, rgb/hsl L551-L552, rand01/hashStr L558-L559, colorFor L562,
// drive/dirOf L943-L944, rowPos L961, doLaser/doHeads/doTubes L1003-L1055),
// with only the three.js writes left out. beamWorld of the frame's pan and
// tilt must land on the same ray, or the preview and a laser output would
// disagree with the approved look.
const MOCK = (() => {
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function rgb(hex) { const n = parseInt(String(hex).slice(1), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
  function hsl(h, s, l) { h = ((h % 1) + 1) % 1; const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + h * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; }
  function rand01(n) { let x = (n | 0) ^ 0x9e3779b9; x = Math.imul(x ^ x >>> 16, 0x85ebca6b); x = Math.imul(x ^ x >>> 13, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; }
  function hashStr(s) { let h = 7; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h; }
  function dirOf(az, el, yaw) { const ce = Math.cos(el), x = Math.sin(az) * ce, y = Math.sin(el), z = Math.cos(az) * ce, cy = Math.cos(yaw), sy = Math.sin(yaw); return [x * cy + z * sy, y, -x * sy + z * cy]; }
  function rowPos(it, i, n) { const o = (i - (n - 1) / 2) * (it.gap || 1), y = (it.yaw || 0) * DEG; return [it.x + Math.cos(y) * o, it.z - Math.sin(y) * o]; }
  let F, clock, framePal;
  function colorFor(it, i, p, pal) {
    const P = pal || framePal;
    switch (it.colorMode) {
      case 'two': return pal ? rgb(P[((i % 2) + 2) % 2]) : rgb(i % 2 ? it.color2 : it.color);
      case 'rainbow': return hsl(p * .8 + clock.mb * .004, 1, .55);
      case 'palette': return rgb(P[((i % 3) + 3) % 3]);
      case 'beat': return rgb(P[Math.floor(Math.max(0, clock.T) / 4) % 3]);
      default: return pal ? rgb(P[0]) : rgb(it.color);
    }
  }
  const drive = (it) => .12 + .88 * Math.min(1, it.driver === 'always' ? 1 : (F[it.driver] || 0));
  const patOf = (st, it) => st.cue && st.cue.pat && st.cue.pat !== 'fixture' ? st.cue.pat : it.pattern;
  function doLaser(it, st) {
    const out = [];
    const I0 = st.on ? st.lvl * drive(it) : 0;
    const n = Math.max(1, it.beams | 0), sp = Math.min(60, it.spread) * DEG, h = sp / 2, base = it.tilt * DEG, b = clock.mb * it.speed, yaw = (it.yaw || 0) * DEG, seed = hashStr(it.id), pat = patOf(st, it), pal = st.pal;
    const I = pat === 'sheet' ? I0 * .45 : I0;
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) - .5 : 0; let az = 0, el = base;
      switch (pat) {
        case 'fan': { const open = .55 + .45 * Math.min(1, F.kick * 1.2 + .3); az = u * sp * open; el = base + .12 * Math.sin(b * Math.PI / 4); break; }
        case 'cone': { const a = i / n * 2 * Math.PI + b * Math.PI / 4; az = Math.cos(a) * h; el = base + Math.sin(a) * h; break; }
        case 'tunnel': { const r = h * (.45 + .55 * (.5 + .5 * Math.sin(b * Math.PI / 2))), a = i / n * 2 * Math.PI - b * Math.PI / 8; az = Math.cos(a) * r; el = base + Math.sin(a) * r; break; }
        case 'scan': { az = u * sp * .25 + Math.sin(b * Math.PI / 2 + i * .6) * h * .75; el = base + .08 * Math.sin(b * Math.PI + i); break; }
        case 'zigzag': { az = u * sp; el = base + (i % 2 ? 1 : -1) * sp * .18 * Math.sin(b * Math.PI / 2); break; }
        case 'sheet': { az = u * sp; el = base + .22 * Math.sin(b * Math.PI / 8); break; }
        case 'chaos': { const k = Math.floor(b), f = b - k, s = Math.min(1, f * 5), e = s * s * (3 - 2 * s);
          const ta = (rand01(seed + i * 131 + (k - 1) * 7919) - .5) * sp, tb = (rand01(seed + i * 131 + k * 7919) - .5) * sp;
          const ea = (rand01(seed + i * 733 + (k - 1) * 3571) - .5) * sp * .6, eb = (rand01(seed + i * 733 + k * 3571) - .5) * sp * .6;
          az = ta + (tb - ta) * e; el = base + ea + (eb - ea) * e; break; }
        default: az = u * sp;
      }
      az = clamp(az, -h, h); el = clamp(el, base - h, base + h);
      const d = dirOf(az, el, yaw), c = colorFor(it, i, it.flip ? .5 - u : u + .5, pal);
      out.push({ origin: [it.x, it.y, it.z], dir: d, color: c, dimmer: I0 < .004 ? 0 : I });
    }
    return out;
  }
  function doHeads(it, st) {
    const out = [];
    const I0 = st.on ? st.lvl * drive(it) : 0;
    const n = Math.max(1, it.count | 0), base = it.tilt * DEG, yaw = (it.yaw || 0) * DEG, b = clock.mb * it.speed, pat = patOf(st, it);
    for (let i = 0; i < n; i++) {
      const [x, z] = rowPos(it, i, n), u = n > 1 ? i / (n - 1) - .5 : 0, k = it.flip ? n - 1 - i : i; let pan = 0, tl = base;
      switch (pat) {
        case 'sweep': pan = Math.sin(b * Math.PI / 4 + k * .35) * .5; tl = base + .15 * Math.cos(b * Math.PI / 4 + k * .35); break;
        case 'fan': pan = u * 1.4 * (.6 + .4 * Math.sin(b * Math.PI / 8)); break;
        case 'ballyhoo': pan = Math.sin(b * .9 + k * 1.7) * .7 + Math.sin(b * .37 + k) * .3; tl = base + Math.sin(b * .53 + k * 2.1) * .35; break;
      }
      const d = dirOf(pan, tl, yaw), c = colorFor(it, k, k / Math.max(1, n - 1), st.pal);
      out.push({ origin: [x, it.y, z], dir: d, color: c, dimmer: I0 < .004 ? 0 : I0, zoom: it.spread });
    }
    return out;
  }
  // The mockup draws each tube as 3 segments; the frame has 16 pixels on the
  // same lo-to-hi gradient, so this samples it at each pixel's centre.
  function doTubes(it, st, px) {
    const out = [];
    const n = Math.max(1, it.count | 0), dv = drive(it), pat = patOf(st, it);
    for (let i = 0; i < n; i++) {
      const k = it.flip ? n - 1 - i : i; let I = st.on ? st.lvl : 0;
      if (pat === 'chase') { const ph = ((Math.max(0, clock.mb) / 2 - k / n) % 1 + 1) % 1; I *= dv * (.2 + .8 * Math.exp(-ph * 4)); }
      else if (pat === 'pulse') I *= .25 + .75 * F.kick;
      else I *= .8;
      const p = k / n, two = it.colorMode === 'two' && !st.pal, lo = two ? rgb(it.color) : colorFor(it, k, p, st.pal), hi = two ? rgb(it.color2) : it.colorMode === 'solid' ? lo : colorFor(it, k + 1, p + .2, st.pal);
      const tube = [];
      for (let s = 0; s < px; s++) { const t = (s + .5) / px, J = I < .003 ? 0 : I; tube.push([0, 1, 2].map((c) => (lo[c] + (hi[c] - lo[c]) * t) * J)); }
      out.push(tube);
    }
    return out;
  }
  // The mockup's lane state carries `cue` and a resolved palette; build it from a LaneLook.
  function st(look, songPal) {
    const pal = !look.on || look.pal === 'fixture' ? null : look.pal === 'songAlt' ? [songPal[1], songPal[0], songPal[2]] : songPal;
    return { on: look.on, lvl: look.lvl, cue: look.on ? { pat: look.pat } : null, pal };
  }
  return {
    run(stage, lanes, features, mb, T, songPal) {
      F = features; clock = { mb, T }; framePal = songPal;
      return stage.items.map((it) =>
        it.kind === 'laser' ? doLaser(it, st(lanes.lasers, songPal))
          : it.kind === 'heads' ? doHeads(it, st(lanes.beams, songPal))
            : it.kind === 'tubes' ? doTubes(it, st(lanes.tubes, songPal), PIXELS_PER_TUBE) : null);
    },
  };
})();
{
  const SITUATIONS = [
    { section: 'intro', beat: 3.3 },
    { section: 'groove', beat: 5.7 },
    { section: 'build', beat: 7.3 },
    { section: 'break', beat: 5.1 },
    { section: 'drop', beat: 10.2 },
    { section: 'drop', beat: 41.7, dropIndex: 1 },
    { section: 'drop', beat: 12.9, lasers: 'cone' },
    { section: 'drop', beat: 13.4, lasers: 'tunnel' },
    { section: 'drop', beat: 19.6, beams: 'sweep', tubes: 'pulse', features: { kick: 0.1, bass: 1, hats: 0.9, vocals: 0, level: 0.2 } },
    // Freeze holds the movement beat (mockup clock.mb) while 'beat' colours keep the live one (clock.T).
    { section: 'drop', beat: 22.4, frozenAt: 13.1 },
  ];
  // No built-in uses 'beat' colours, solid tubes or flipped heads, so festival variants do.
  const recolour = (mode) => ({ ...festival, items: festival.items.map((it) => (it.colorMode ? { ...it, colorMode: mode } : it)) });
  const flipAll = { ...festival, items: festival.items.map((it) => ('flip' in DEF[it.kind] ? { ...it, flip: !it.flip } : it)) };
  const bad = [];
  let beams = 0, pixels = 0;
  const pats = new Set();
  for (const s of [...BUILT_IN, recolour('beat'), recolour('solid'), flipAll]) {
    for (const sit of SITUATIONS) {
      const features = sit.features ?? FEAT;
      let lanes;
      const held = sit.frozenAt === undefined ? undefined : frameAt(s, { beat: sit.frozenAt, features });
      const toggles = held ? { ...TOGGLES, freeze: true } : TOGGLES;
      const f = frameAt(s, { beat: sit.beat, section: sit.section, dropIndex: sit.dropIndex ?? 0, features, toggles, reuse: held, edit: (l) => {
        if (sit.lasers) l.lasers.pat = sit.lasers;
        if (sit.beams) l.beams.pat = sit.beams;
        if (sit.tubes) l.tubes.pat = sit.tubes;
        lanes = l;
      } });
      const want = MOCK.run(s, lanes, features, sit.frozenAt ?? sit.beat, sit.beat, NEON);
      const states = new Map(f.fixtures.map((x) => [x.id, x]));
      s.items.forEach((it, idx) => {
        const exp = want[idx];
        if (!exp) return;
        const got = states.get(it.id);
        if (it.kind === 'tubes') {
          got.tubes.forEach((tube, i) => tube.forEach((p, k) => {
            pixels++;
            const e = exp[i][k];
            if (![p.r, p.g, p.b].every((v, c) => Math.abs(v - e[c]) < 1e-12)) bad.push(`${s.id}/${sit.section}@${sit.beat} ${it.id}[${i}][${k}] ${[p.r, p.g, p.b]} vs ${e}`);
          }));
          return;
        }
        const list = it.kind === 'laser' ? got.beams : got.heads;
        pats.add(it.kind === 'laser' ? (lanes.lasers.on && lanes.lasers.pat !== 'fixture' ? lanes.lasers.pat : it.pattern) : null);
        list.forEach((b, i) => {
          beams++;
          const w = beamWorld(it, i, b), e = exp[i];
          const ok = w.origin.every((v, c) => Math.abs(v - e.origin[c]) < 1e-9) && w.dir.every((v, c) => Math.abs(v - e.dir[c]) < 1e-9) &&
            [b.color.r, b.color.g, b.color.b].every((v, c) => Math.abs(v - e.color[c]) < 1e-12) && Math.abs(b.dimmer - e.dimmer) < 1e-12 &&
            (it.kind === 'laser' || b.zoom === e.zoom);
          if (!ok) bad.push(`${s.id}/${sit.section}@${sit.beat} ${it.id}[${i}] dir ${w.dir.map((v) => v.toFixed(4))} vs ${e.dir.map((v) => v.toFixed(4))}; rgb ${[b.color.r, b.color.g, b.color.b].map((v) => v.toFixed(3))} vs ${e.color.map((v) => v.toFixed(3))}; dimmer ${b.dimmer} vs ${e.dimmer}`);
        });
      });
    }
  }
  pats.delete(null);
  check('every laser beam and head, through beamWorld, lands on the mockup\'s own ray, colour and intensity',
    bad.length === 0 && beams > 2000 && ['fan', 'cone', 'tunnel', 'scan', 'zigzag', 'sheet', 'chaos'].every((p) => pats.has(p)),
    bad.length ? bad.slice(0, 3).join(' | ') : `${beams} beams, patterns ${[...pats].sort().join(',')}`);
  check('every tube pixel matches the mockup\'s gradient and intensity', bad.length === 0 && pixels > 1000, `${pixels} pixels`);
}

// Screens, against doScreen's decisions (mockup L1114-L1146).
{
  const f = frameAt(festival, { beat: 10.2, dropIndex: 1 });
  const wall = f.fixtures.find((s) => s.kind === 'screen');
  const P = [NEON[1], NEON[0], NEON[2]].map((h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; });
  const near = (a, b) => Math.abs(a - b) < 1e-12;
  const edgeI = 1 * (0.4 + 0.6 * FEAT.kick);
  check('a later drop\'s LED wall shows particles in the swapped song palette, lit by its driver, edges on the kick',
    wall.content === 'particles' && near(wall.dimmer, 1 * (0.35 + 0.65 * FEAT.level)) &&
    wall.palette.every((c, k) => near(c.r, P[k][0]) && near(c.g, P[k][1]) && near(c.b, P[k][2])) &&
    wall.edge && near(wall.edge.r, P[0][0] * edgeI) && near(wall.edge.g, P[0][1] * edgeI) && near(wall.edge.b, P[0][2] * edgeI),
    JSON.stringify([wall.content, wall.dimmer, wall.edge]));
  const side = f.fixtures.filter((s) => s.kind === 'screen')[1];
  check('a screen without lit edges has edge null', side.edge === null);
  const intro = frameAt(festival, { beat: 2, section: 'intro' }).fixtures.find((s) => s.kind === 'screen');
  const off = frameAt(festival, { beat: 2, section: 'break', edit: (l) => { l.screens.on = false; } }).fixtures.find((s) => s.kind === 'screen');
  check('the intro shows the song title; a screen whose lane is off shows nothing', intro.content === 'title' && off.content === 'off' && off.dimmer === 0 && off.edge.r === 0);
}

// ── The six new kinds in the frame ─────────
// Mirror ball, pixel bar, PAR wash, followspot, confetti and low fog are plain
// data in the frame (D19) like everything else, so a DMX output gets exactly
// what the preview draws. None is in a built-in stage, so each rides on
// festival as its own default.
{
  const { PIXELS_PER_BAR, MIRROR_DEG_PER_BEAT, mirrorSpotWorld, followTarget } = fixtures;
  const six = NEW_KINDS.map((k) => newItem(k, new Set()));
  const withSix = { ...festival, items: [...festival.items, ...six] };
  const stateOf = (f, kind) => f.fixtures.find((s) => s.kind === kind);
  const rgbOf = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
  const nearRgb = (c, rgb, k = 1) => near(c.r, rgb[0] * k) && near(c.g, rgb[1] * k) && near(c.b, rgb[2] * k);

  checkTry('fixtures: the six new kinds fill', () => {
    const bad = [];
    for (const it of six) {
      const f = frameAt({ ...festival, items: [it] }, { beat: 10, section: 'break' });
      const s = f.fixtures[0];
      if (f.fixtures.length !== 1 || s.kind !== it.kind || s.id !== it.id) { bad.push(`${it.kind}: frame holds ${f.fixtures.map((x) => x.kind).join() || 'nothing'}`); continue; }
      if (s.kind === 'pixelbar' && s.pixels.length !== 24) bad.push(`pixels ${s.pixels.length}`);
      if (s.kind === 'mirrorball' && s.spots.length !== it.count) bad.push(`spots ${s.spots.length}`);
      if (s.kind === 'confetti' && s.units.length !== it.count) bad.push(`confetti ${s.units.length}`);
      if (s.kind === 'followspot' && s.beam.iris !== it.spread) bad.push(`iris ${s.beam.iris}`);
      if (s.kind === 'par' && !(Number.isFinite(s.dimmer) && Number.isFinite(s.color.r))) bad.push('par');
      if (s.kind === 'lowfog' && !Number.isFinite(s.output)) bad.push('lowfog');
    }
    // The allowlist still leaves the structure out: deck, booth, barrier, truss, crowd, speaker and sub.
    const ids = frameAt(withSix, { beat: 10 }).fixtures.map((s) => s.id).join();
    const order = ids === withSix.items.filter((i) => FIXTURE_KINDS.has(i.kind)).map((i) => i.id).join();
    return { ok: bad.length === 0 && order && PIXELS_PER_BAR === 24 && MIRROR_DEG_PER_BEAT === 11.25, detail: bad.join('; ') || (order ? '' : 'out of item order') };
  });

  checkTry('fixtures: PAR is lvl x drive, pixel bars run the tube chase over 24 pixels, pin spots, followspot and fog read the lane level', () => {
    const drop = frameAt(withSix, { beat: 10.3 }), brk = frameAt(withSix, { beat: 10.3, section: 'break' });
    const par = stateOf(drop, 'par'), px = stateOf(drop, 'pixelbar'), fs = stateOf(drop, 'followspot');
    const parOk = near(par.dimmer, 1 * (0.12 + 0.88 * FEAT.level)) && nearRgb(par.color, rgbOf(NEON[0]));
    // doTubes' chase (mockup L1044), unit k of n: here a pixel of the bar's 24.
    const dv = 0.12 + 0.88 * FEAT.kick, b = 10.3;
    const pxOk = px.pixels.every((c, k) => {
      const ph = (((b / 2 - k / 24) % 1) + 1) % 1;
      return nearRgb(c, rgbOf(NEON[k % 3]), dv * (0.2 + 0.8 * Math.exp(-ph * 4)));
    });
    const still = stateOf(brk, 'pixelbar').pixels.every((c, k) => nearRgb(c, rgbOf(NEON[k % 3]), 0.3 * 0.8));
    const ball = stateOf(brk, 'mirrorball');
    // The break cues the ball in its own colors (R72), so the spots are the item's Pin spot color.
    const spotsOk = ball.spots.every((s) => s.dimmer === 0.8 && nearRgb(s.color, rgbOf(DEF.mirrorball.color)));
    const followOk = fs.beam.dimmer === 1 && stateOf(brk, 'followspot').beam.dimmer === 0.9 && nearRgb(fs.beam.color, rgbOf(DEF.followspot.color));
    const fogOk = stateOf(brk, 'lowfog').output === 0.5 && stateOf(drop, 'lowfog').output === 0;
    return { ok: parOk && pxOk && still && spotsOk && followOk && fogOk, detail: `par ${parOk} chase ${pxOk} still ${still} spots ${spotsOk} follow ${followOk} fog ${fogOk}` };
  });

  checkTry('fixtures: blackout zeroes the new lights and keeps fog (Blackout is lights only: low fog and the haze run through it, as real fog machines do, an explicit exemption to Phase 1\'s "Blackout overrides everything" for non-light effects)', () => {
    const BO = { ...TOGGLES, blackout: true };
    const lights = (f) => [
      ...stateOf(f, 'mirrorball').spots.map((s) => s.dimmer), stateOf(f, 'par').dimmer, stateOf(f, 'followspot').beam.dimmer,
      ...stateOf(f, 'pixelbar').pixels.flatMap((c) => [c.r, c.g, c.b]),
    ];
    const firing = (f) => stateOf(f, 'confetti').units.map((u) => u.firing);
    const brk = frameAt(withSix, { beat: 10, section: 'break' }), brkDark = frameAt(withSix, { beat: 10, section: 'break', toggles: BO });
    const drop2 = frameAt(withSix, { beat: 0.5, dropIndex: 1 }), drop2Dark = frameAt(withSix, { beat: 0.5, dropIndex: 1, toggles: BO });
    const fog = stateOf(brk, 'lowfog').output, fogDark = stateOf(brkDark, 'lowfog').output;
    const ok = lights(brk).filter((x) => x > 0).length >= 4 && lights(brkDark).every((x) => x === 0) && lights(drop2Dark).every((x) => x === 0) &&
      firing(drop2).every(Boolean) && firing(drop2Dark).every((x) => x === false) &&
      fog > 0 && fogDark === fog && brkDark.haze === withSix.haze && withSix.haze > 0;
    return { ok, detail: `lit ${lights(brk).filter((x) => x > 0).length}, dark max ${Math.max(...lights(brkDark), ...lights(drop2Dark))}, confetti ${firing(drop2)} / ${firing(drop2Dark)}, fog ${fog} / ${fogDark}` };
  });

  checkTry('fixtures: the followspot points at the DJ', () => {
    const club = BUILT_IN.find((s) => s.id === 'club'), round = BUILT_IN.find((s) => s.id === 'round');
    const deckOnly = { ...festival, items: festival.items.filter((i) => i.kind !== 'booth') };
    const bare = { ...festival, items: [] };
    const spots = [six.find((i) => i.kind === 'followspot'), { ...six.find((i) => i.kind === 'followspot'), x: -12, y: 9, z: 6, yaw: 37 }, { ...six.find((i) => i.kind === 'followspot'), x: 8, y: 4, z: -30, yaw: -120 }];
    const worst = [];
    for (const st of [festival, club, round, deckOnly, bare]) {
      for (const it of spots) {
        const f = frameAt({ ...st, items: [...st.items, it] }, { beat: 10, section: 'break' });
        const r = beamWorld(it, 0, stateOf(f, 'followspot').beam), t = followTarget(st);
        const v = [t[0] - r.origin[0], t[1] - r.origin[1], t[2] - r.origin[2]], len = Math.hypot(...v);
        const cos = (v[0] * r.dir[0] + v[1] * r.dir[1] + v[2] * r.dir[2]) / len;
        worst.push(Math.acos(Math.min(1, cos)) * 180 / Math.PI);
      }
    }
    const tf = followTarget(festival), td = followTarget(deckOnly), tb = followTarget(bare);
    const where = near(tf[0], 0) && near(tf[1], 1.8 + 1.7) && near(tf[2], -18) && near(td[1], 1.8 + 1.7) && near(td[2], -20.5) &&
      near(tb[0], 0) && near(tb[1], 1.7) && near(tb[2], festival.room.z0 + 5);
    return { ok: worst.every((a) => a < 0.5) && where, detail: `worst ${Math.max(...worst).toFixed(4)} deg, targets ${tf} / ${td} / ${tb}` };
  });

  checkTry('fixtures: mirrorSpotWorld hangs pin spot i 4 m out at 360*i/count from the ball\'s +z, 2 m below, aimed at the ball, and the frame\'s spots aim the same way', () => {
    const ball = { ...six.find((i) => i.kind === 'mirrorball'), x: 3, y: 9, z: -2, yaw: 30, count: 4 };
    const f = frameAt({ ...festival, items: [ball] }, { beat: 10, section: 'break' });
    const bad = [];
    for (let i = 0; i < 4; i++) {
      const r = mirrorSpotWorld(ball, i), a = (30 + 90 * i) * Math.PI / 180;
      const o = [3 + 4 * Math.sin(a), 7, -2 + 4 * Math.cos(a)], v = [3 - o[0], 9 - o[1], -2 - o[2]], len = Math.hypot(...v);
      const dirOk = v.every((x, k) => near(x / len, r.dir[k]));
      const frameDir = beamWorld(ball, 0, stateOf(f, 'mirrorball').spots[i]).dir;
      if (!(o.every((x, k) => near(x, r.origin[k])) && dirOk && frameDir.every((x, k) => near(x, r.dir[k])))) bad.push(i);
    }
    const out = { origin: [0, 0, 0], dir: [0, 0, 0] };
    return { ok: bad.length === 0 && mirrorSpotWorld(ball, 1, out) === out, detail: bad.length ? `spots ${bad}` : '' };
  });

  checkTry('fixtures: the mirror ball turns with the beat and holds under Freeze', () => {
    const ball = six.find((i) => i.kind === 'mirrorball'), st = { ...festival, items: [ball] };
    const rot = (f) => f.fixtures[0].rotDeg;
    const at = (beat, o = {}) => frameAt(st, { beat, section: 'break', ...o });
    const held = at(10), r10 = rot(held), r14 = rot(at(14)), r42 = rot(at(42));
    const fast = rot(frameAt({ ...st, items: [{ ...ball, speed: 2 }] }, { beat: 10, section: 'break' }));
    const frozen = at(14.5, { toggles: { ...TOGGLES, freeze: true }, reuse: held });
    const fr = rot(frozen);
    const thawed = rot(at(14.5, { reuse: frozen }));
    // One turn in 8 bars: 11.25 degrees a beat.
    const ok = near(r10, 112.5) && near(r14, 157.5) && near(r42, r10) && near(fast, 225) && near(fr, r10) && near(thawed, 163.125);
    return { ok, detail: `${r10} ${r14} ${r42} x2 ${fast} frozen ${fr} thawed ${thawed}` };
  });
}

// A riser, a catwalk and a tower are structure: a DMX output has nothing to
// send them, and a state for one would shift every fixture after it out of
// the preview's index walk (draw.ts). Cleaned through sanitizeStage first, so
// the three really are on the stage: a kind the model does not know is
// dropped, and a frame without it would pass for the wrong reason.
checkTry('fixtures: structure kinds stay out of the frame', () => {
  const withStructure = sanitizeStage(JSON.parse(JSON.stringify({ ...festival, items: [...festival.items, ...STRUCTURE_KINDS.map((k) => newItem(k, new Set()))] })));
  const on = STRUCTURE_KINDS.filter((k) => withStructure.items.some((i) => i.kind === k));
  const n0 = frameAt(festival, { beat: 10 }).fixtures.length, n1 = frameAt(withStructure, { beat: 10 }).fixtures.length;
  return { ok: on.length === STRUCTURE_KINDS.length && n1 === n0, detail: `on the stage: ${on.join() || 'none'}; ${n0} vs ${n1} fixtures` };
});

// ── Mixer: pads over the AI, lane by lane ─────────
// The director's lanes are what the AI is doing; stepMixer lays what a person
// is doing over them before computeFixtures. It runs every frame, and the
// failures here are silent: a pad that never wins, a hit lane that eats the
// AI's shot, or a strobe the 3-a-second cap (D8) never sees.
console.log('Mixer');
const { createMixer, stepMixer, resetMixer, resolveTarget, lookToCue, cueToLook, handbackBeat, SHOT_BEATS } = mixer;
const { capFlash, createFlashCap, createFlashGate } = director;
const mixDeps = { lanes: LANES, resolveLanes, capFlash, createFlashCap, createFlashGate, fireWindowS: director.FIRE_WINDOW_S };
const modesOf = (m, over = {}) => ({ ...Object.fromEntries(LANES.map((l) => [l.id, m])), ...over });
const aiAt = (beat, section = 'groove', bpm = 124) =>
  stepDirector(createDirector(), { tS: beat * 60 / bpm, beat, bpm, section, startBeat: 0, dropIndex: 0, fullStrobe: false });
const mLook = (o = {}) => ({ pat: 'fixture', pal: 'song', lvl: 1, content: 'fixture', speed: 1, ...o });
const mCue = (o = {}) => ({ key: 'k', source: 'live', padId: null, lane: 'lasers', itemIds: null, look: mLook(), shot: false, startBeat: 0, endBeat: Infinity, ...o });
const mixAt = (m, beat, ai, cues, modes, { bpm = 124, full = false } = {}) =>
  stepMixer(m, { tS: beat * 60 / bpm, beat, bpm, ai, cues, modes, fullStrobe: full });
const near = (a, b) => Math.abs(a - b) < 1e-9;

{
  const ai = aiAt(10), copy = structuredClone(ai), m = createMixer(mixDeps);
  const r = mixAt(m, 10, ai, [], modesOf('mix'));
  check('mixer: Mix with no human cue passes the AI through', isDeepStrictEqual(r.lanes, copy) && r.overrides.size === 0);
  check('mixer: the AI starts as lasers fixture 0.6', ai.lasers.pat === 'fixture' && ai.lasers.lvl === 0.6);
}
{
  const cues = [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8 })];
  const m = createMixer(mixDeps), ai = aiAt(10);
  const r = mixAt(m, 10, ai, cues, modesOf('mix'));
  check("mixer: Mix, a lasers lane cue (pat 'sheet') wins while active", r.lanes.lasers.pat === 'sheet' && ai.lasers.pat === 'fixture' && r.lanes.lasers.on && r.lanes.beams === ai.beams, r.lanes.lasers.pat);
}
{
  const cues = [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8, endBeat: 10.3 })];
  const at = (beat) => mixAt(createMixer(mixDeps), beat, aiAt(beat), cues, modesOf('mix')).lanes.lasers.pat;
  check('mixer: Mix, released at beat 10.3, the human look holds at 10.9 and the AI is back at 11.0', at(10.9) === 'sheet' && at(11) === 'fixture', `${at(10.9)} ${at(11)}`);
  const exact = [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8, endBeat: 12 })];
  const atE = (beat) => mixAt(createMixer(mixDeps), beat, aiAt(beat), exact, modesOf('mix')).lanes.lasers.pat;
  check('mixer: Mix, released on beat 12.0, the AI is back at 12.0', atE(11.99) === 'sheet' && atE(12) === 'fixture', `${atE(11.99)} ${atE(12)}`);
  check('mixer: handbackBeat is ceil(end - 1e-9)', handbackBeat(12) === 12 && handbackBeat(10.3) === 11 && handbackBeat(Infinity) === Infinity && SHOT_BEATS === 1);
}
{
  const m = createMixer(mixDeps), ai = aiAt(10);
  const r0 = mixAt(m, 10, ai, [], modesOf('you'));
  check('mixer: You with no cues: every lane is off', LANES.every((l) => r0.lanes[l.id].on === false && r0.lanes[l.id].fires.length === 0));
  const r1 = mixAt(m, 10, ai, [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8 })], modesOf('you'));
  check('mixer: You, a lasers cue lights lasers and nothing else',
    r1.lanes.lasers.on && r1.lanes.lasers.pat === 'sheet' && LANES.filter((l) => l.id !== 'lasers').every((l) => !r1.lanes[l.id].on));
  check('mixer: You never writes into the AI lanes', ai.lasers.on && ai.lasers.pat === 'fixture');
  const r2 = mixAt(m, 10, ai, [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8 })], modesOf('mix', { lasers: 'ai' }));
  check('mixer: AI mode ignores a human cue on the lane', r2.lanes.lasers.pat === 'fixture' && r2.lanes === ai);
}

// A test copy of festival with groups to aim at.
const festG = {
  ...festival,
  items: (() => {
    let firstStrobe = true;
    return festival.items.map((it) => {
      if (it.id === 'laser-1' || it.id === 'laser-2') return { ...it, group: 'Outer' };
      if (it.id === 'co2-1') return { ...it, group: 'Jets' };
      if (it.kind === 'strobe' || it.kind === 'blinder') { const g = firstStrobe ? 'A' : 'B'; firstStrobe = false; return { ...it, group: g }; }
      return it;
    });
  })(),
};
{
  const ai = aiAt(10), copy = structuredClone(ai), m = createMixer(mixDeps);
  const ids = resolveTarget(festG, { kind: 'group', lane: 'lasers', group: 'Outer' }, LANES);
  const r = mixAt(m, 10, ai, [mCue({ itemIds: ids, look: mLook({ pat: 'sheet' }), startBeat: 8 })], modesOf('mix'));
  check('mixer: a group cue overrides only its items', isDeepStrictEqual([...r.overrides.keys()].sort(), ['laser-1', 'laser-2']) && isDeepStrictEqual(r.lanes.lasers, copy.lasers) && r.overrides.get('laser-1').pat === 'sheet', [...r.overrides.keys()].join());
}
{
  const ai = aiAt(10), m = createMixer(mixDeps);
  const early = mCue({ key: 'e', look: mLook({ pat: 'scan' }), startBeat: 4 }), late = mCue({ key: 'l', look: mLook({ pat: 'zigzag' }), startBeat: 6 });
  const a = mixAt(m, 10, ai, [early, late], modesOf('mix')).lanes.lasers.pat;
  const b = mixAt(m, 10, ai, [late, early], modesOf('mix')).lanes.lasers.pat;
  check('mixer: of two lane cues, the later start wins', a === 'zigzag' && b === 'zigzag', `${a} ${b}`);
}
{
  // An AI CO2 fire at beat 0 (the drop's), a human shot at beat 1.
  const ai = aiAt(1.5, 'drop'), m = createMixer(mixDeps);
  const shot = mCue({ lane: 'co2', look: mLook({ pat: 'once' }), startBeat: 1, endBeat: 1 + SHOT_BEATS, shot: true });
  const cues = [shot];
  const nMix = mixAt(m, 1.5, ai, cues, modesOf('mix')).lanes.co2.fires.length;
  const nYou = mixAt(m, 1.5, ai, cues, modesOf('you')).lanes.co2.fires.length;
  const nAi = mixAt(m, 1.5, ai, cues, modesOf('ai')).lanes.co2.fires.length;
  check('mixer: hit lanes add', ai.co2.fires.length === 1 && nMix === 2 && nYou === 1 && nAi === 1, `mix ${nMix} you ${nYou} ai ${nAi}`);
  const mf = mixAt(m, 1.5, ai, cues, modesOf('mix')).lanes.co2.fires;
  check('mixer: the AI shot comes first, then the human one', near(mf[0], 1.5 * 60 / 124) && near(mf[1], 0.5 * 60 / 124), mf.join());
  const g = mixAt(m, 1.5, ai, [mCue({ lane: 'co2', itemIds: ['co2-1'], look: mLook({ pat: 'once' }), startBeat: 1, endBeat: 2, shot: true })], modesOf('mix'));
  const o = g.overrides.get('co2-1');
  check('mixer: a CO2 group cue in Mix keeps the AI\'s fires on that item',
    o && o.fires.length === 2 && near(o.fires[0], 1.5 * 60 / 124) && near(o.fires[1], 0.5 * 60 / 124) && g.lanes.co2.fires.length === 1, o && o.fires.join());
}
{
  const ai = aiAt(10), m = createMixer(mixDeps);
  const sp = mixAt(m, 10, ai, [mCue({ look: mLook({ pat: 'scan', speed: 2 }), startBeat: 8 })], modesOf('mix')).lanes.lasers.speed;
  const none = mixAt(m, 10, ai, [mCue({ look: mLook({ pat: 'scan' }), startBeat: 8 })], modesOf('mix')).lanes.lasers.speed;
  check("mixer: a human cue's speed reaches LaneLook.speed", sp === 2 && none === 1 && ai.lasers.speed === 1, `${sp} ${none}`);
}
{
  const ai = aiAt(10), m = createMixer(mixDeps);
  const cues = [mCue({ look: mLook({ pat: 'sheet' }), startBeat: 8 }), mCue({ key: 'g', itemIds: ['laser-3'], look: mLook({ pat: 'scan' }), startBeat: 9 })];
  const r1 = mixAt(m, 10, ai, cues, modesOf('mix'));
  const o1 = r1.overrides, l1 = r1.lanes, n1 = o1.size;
  const r2 = mixAt(m, 10.5, ai, cues.slice(0, 1), modesOf('mix'));
  check('mixer: stepMixer returns the same overrides Map every call, cleared and refilled',
    n1 === 1 && r2.overrides === o1 && o1.size === 0 && r2.lanes === l1 && r2 === r1);
}
{
  const ai = aiAt(8), m = createMixer(mixDeps);
  const first = mCue({ key: 'p', look: mLook({ pat: 'scan' }), startBeat: 4 });
  const repress = mCue({ key: 'p', look: mLook({ pat: 'zigzag' }), startBeat: 6, endBeat: 7 });
  const dup = mixAt(m, 6.5, ai, [first, repress], modesOf('mix')).lanes.lasers.pat;
  // Past the re-press's handback, a duplicate would let the first hold the lane again.
  const gone = mixAt(m, 8, ai, [first, repress], modesOf('mix')).lanes.lasers.pat;
  check('mixer: a cue replaces the cue with its own key', dup === 'zigzag' && gone === 'fixture', `${dup} ${gone}`);
}

// The 3-a-second cap through pads: every strobe output goes through one gate.
function padStrobeEdges(fullStrobe) {
  const bpm = 174, HZ = 240, spb = 60 / bpm, m = createMixer(mixDeps), d = createDirector();
  const toggles = { ...TOGGLES, fullStrobe };
  const strobeIds = festG.items.filter((it) => it.kind === 'strobe' || it.kind === 'blinder').map((it) => it.group);
  const A = resolveTarget(festG, { kind: 'group', lane: 'strobes', group: 'A' }, LANES);
  const B = resolveTarget(festG, { kind: 'group', lane: 'strobes', group: 'B' }, LANES);
  const cues = [
    mCue({ key: 'A', lane: 'strobes', itemIds: A, look: mLook({ pat: '16th' }), startBeat: 0.5 }),
    mCue({ key: 'B', lane: 'strobes', itemIds: B, look: mLook({ pat: '16th' }), startBeat: 0.75 }),
  ];
  for (let k = 0; k * 0.1 < 4; k++) {
    const sb = k * 0.1 / spb;
    cues.push(mCue({ key: `hit${k}`, lane: 'strobes', look: mLook({ pat: 'hit' }), startBeat: sb, endBeat: sb + SHOT_BEATS, shot: true }));
  }
  // The strobes' own max dimmer, and the blinders' flash starts (they decay too slowly to fall through 0.5 between flashes).
  // 'any' is either one's flash start: the gate is shared, so the rig as a whole is held to 3, not each output alone.
  const series = new Map([['max', []], ['blinder', []], ['any', []]]);
  let f, prevBlind = 0, prevMax = 0;
  for (let n = 0; n < 4 * HZ; n++) {
    const tS = n / HZ, beat = tS / spb;
    const ai = stepDirector(d, { tS, beat, bpm, section: 'drop', startBeat: 0, dropIndex: 0, fullStrobe });
    const r = stepMixer(m, { tS, beat, bpm, ai, cues, modes: modesOf('mix'), fullStrobe });
    f = computeFixtures(festG, { tS, beat, bpm, features: FEAT, lanes: r.lanes, overrides: r.overrides, palette: NEON, toggles }, f);
    let max = 0, blind = 0;
    for (const s of f.fixtures) {
      if (s.kind === 'strobe') for (const u of s.units) max = Math.max(max, u.dimmer);
      if (s.kind === 'blinder') for (const u of s.units) blind = Math.max(blind, u.dimmer);
    }
    series.get('max').push(max);
    const jump = blind - prevBlind >= 0.3 ? 1 : 0;
    series.get('blinder').push(jump);
    series.get('any').push(jump || (prevMax < 0.5 && max >= 0.5) ? 1 : 0);
    prevBlind = blind;
    prevMax = max;
  }
  // B starts a quarter beat behind A, so the shared gate drops every one of its flashes (dropped, never delayed): only the strobes must show some.
  return { worst: edgeStats(series, HZ).worst, strobeFlashes: edgeStats(new Map([['max', series.get('max')]]), HZ).fewest, groups: strobeIds.join('') };
}
{
  const capped = padStrobeEdges(false), full = padStrobeEdges(true);
  check('mixer: strobe cap through pads, at most 3 flashes in any 1 s (174 BPM, festival, a drop)', capped.worst <= 3 && capped.strobeFlashes >= 8, `worst ${capped.worst}/s, ${capped.strobeFlashes} strobe flashes in 4 s, groups ${capped.groups}`);
  check('mixer: the same pads with Full-speed strobes exceed 3 a second', full.worst > 3, `worst ${full.worst}/s`);
}

// Targets
check('targets: a group nobody is in resolves to []', isDeepStrictEqual(resolveTarget(festG, { kind: 'group', lane: 'lasers', group: 'Nobody' }, LANES), []));
check('targets: a deleted item resolves to []', isDeepStrictEqual(resolveTarget(festG, { kind: 'item', lane: 'lasers', itemId: 'laser-99' }, LANES), []));
check('targets: an item on another lane resolves to []', isDeepStrictEqual(resolveTarget(festG, { kind: 'item', lane: 'beams', itemId: 'laser-1' }, LANES), []) &&
  isDeepStrictEqual(resolveTarget(festG, { kind: 'item', lane: 'lasers', itemId: 'laser-1' }, LANES), ['laser-1']));
check('targets: a lane resolves to null', resolveTarget(festG, { kind: 'lane', lane: 'lasers' }, LANES) === null);
check('targets: a group lists only that lane\'s members, in stage order',
  isDeepStrictEqual(resolveTarget(festG, { kind: 'group', lane: 'lasers', group: 'Outer' }, LANES), ['laser-1', 'laser-2']) &&
  isDeepStrictEqual(resolveTarget(festG, { kind: 'group', lane: 'beams', group: 'Outer' }, LANES), []));
{
  const ai = aiAt(10), copy = structuredClone(ai), m = createMixer(mixDeps);
  const r = mixAt(m, 10, ai, [mCue({ itemIds: [], look: mLook({ pat: 'sheet' }), startBeat: 8 })], modesOf('mix'));
  check('targets: a cue whose itemIds is [] lights nothing and does not throw', r.overrides.size === 0 && isDeepStrictEqual(r.lanes, copy));
}

// Fixture overrides
{
  const FI = (extra) => ({ tS: 4, beat: 10, bpm: 124, features: FEAT, lanes: aiAt(10), palette: NEON, toggles: TOGGLES, ...extra });
  const base = computeFixtures(festG, FI({}));
  const sheet = { ...aiAt(10).lasers, pat: 'sheet' };
  const over = computeFixtures(festG, FI({ overrides: new Map([['laser-1', sheet]]) }));
  const diff = base.fixtures.filter((s, k) => !isDeepStrictEqual(s, over.fixtures[k])).map((s) => s.id);
  check('fixtures: an override changes only its item', isDeepStrictEqual(diff, ['laser-1']), diff.join());
  const mixedOv = new Map([['laser-1', sheet], ['co2-1', aiAt(10, 'drop').co2], ['strobe-1', aiAt(10, 'drop').strobes], ['screen-1', aiAt(10).screens]]);
  const shaped = computeFixtures(festG, FI({ overrides: mixedOv }));
  const shape = (f) => f.fixtures.map((s) => `${s.kind}:${s.id}:${s.beams?.length ?? s.heads?.length ?? s.tubes?.length ?? s.units?.length ?? 0}`).join();
  check('fixtures: overrides keep the frame\'s shape', shape(shaped) === shape(base), `${shaped.fixtures.length} fixtures`);
  const ghost = computeFixtures(festG, FI({ overrides: new Map([['nope', sheet]]) }));
  check('fixtures: an override for an unknown id is ignored', isDeepStrictEqual(ghost, base));

  const scanStage = { ...festG, items: festG.items.map((it) => (it.id === 'laser-1' ? { ...it, pattern: 'scan', colorMode: 'solid' } : it)) };
  const at = (beat, speed) => {
    const lanes = aiAt(10);
    lanes.lasers = { ...lanes.lasers, speed };
    const f = computeFixtures(scanStage, { tS: 0, beat, bpm: 124, features: FEAT, lanes, palette: NEON, toggles: TOGGLES });
    return f.fixtures.find((s) => s.id === 'laser-1').beams.map((b) => [b.pan, b.tilt]);
  };
  const s2 = at(3, 2), s1 = at(6, 1);
  check('fixtures: look speed 2 at beat 3 equals speed 1 at beat 6', isDeepStrictEqual(s2, s1) && !isDeepStrictEqual(s1, at(3, 1)));
}

// lookToCue and cueToLook
{
  const hitOf = (id) => !!LANES.find((l) => l.id === id).hit;
  const rate = (pat) => lookToCue('strobes', mLook({ pat }), 0, 4, false, 'x').rate;
  const fire = (pat) => lookToCue('co2', mLook({ pat }), 0, 4, true, 'x').fire;
  check("lookToCue: strobes '16th' → rate '16th'; co2 'bar' → fire 'bar'; strobes 'nope' → rate 'beat'", rate('16th') === '16th' && fire('bar') === 'bar' && rate('nope') === 'beat' && fire('nope') === 'once');
  check("lookToCue: strobes 'ramp' → rate 'ramp'", rate('ramp') === 'ramp' && ['hit', 'beat', '8th', '16th'].every((r) => rate(r) === r));
  const looks = {
    screens: mLook({ pat: 'fixture', content: 'spectrum', lvl: 0.7, pal: 'songAlt' }),
    lasers: mLook({ pat: 'scan', speed: 2, lvl: 0.5 }),
    beams: mLook({ pat: 'ballyhoo', pal: 'fixture' }),
    tubes: mLook({ pat: 'chase', lvl: 0.3 }),
    strobes: mLook({ pat: '8th', lvl: 0.9 }),
    co2: mLook({ pat: 'bar' }),
    flame: mLook({ pat: 'beat', lvl: 0.8 }),
    spark: mLook({ pat: 'fixture' }),
    mirrorball: mLook({ lvl: 0.8 }),
    pixels: mLook({ pat: 'still', lvl: 0.3 }),
    wash: mLook({ pal: 'fixture', lvl: 0.25 }),
    follow: mLook({ lvl: 0.9 }),
    confetti: mLook({ pat: 'beat' }),
    fog: mLook({ lvl: 0.5 }),
  };
  const bad = LANES.filter((l) => !isDeepStrictEqual(cueToLook(lookToCue(l.id, looks[l.id], 1, 5, hitOf(l.id), 'id'), hitOf(l.id)), looks[l.id])).map((l) => l.id);
  check('lookToCue: cueToLook(lookToCue(x)) deep-equals x for one look per lane, speed 2 included', bad.length === 0, bad.join());
  check('cueToLook: a Cue with no speed reads as 1', cueToLook({ ...CUE_DEFAULTS, id: 'a', lane: 'lasers', s: 0, e: 1 }, false).speed === 1);
}

// Fix round 1
{
  // R60: a pad's CO2 plume lasts the director's fire window, though the lane's look hands back at the next beat.
  const bpm = 174, m = createMixer(mixDeps);
  const shot = mCue({ lane: 'co2', look: mLook({ pat: 'once' }), startBeat: 4, endBeat: 5, shot: true });
  const at = (sec) => { const beat = 4 + sec * bpm / 60; return mixAt(m, beat, aiAt(beat, 'groove', bpm), [shot], modesOf('mix'), { bpm }).lanes.co2.fires; };
  const f15 = at(1.5), f23 = at(2.3);
  check('mixer: a CO2 pad shot at 174 BPM still has its fire at +1.5 s, after the lane handed back', f15.length === 1 && near(f15[0], 1.5), f15.join());
  check('mixer: and the fire is gone once past the 2.2 s window', f23.length === 0 && director.FIRE_WINDOW_S === 2.2, f23.join());
  const beat = 4 + 1.5 * bpm / 60;
  const grp = mixAt(m, beat, aiAt(beat, 'groove', bpm), [{ ...shot, itemIds: ['co2-1'] }], modesOf('mix'), { bpm });
  check('mixer: an item override keeps a shot\'s fire for the window too', grp.overrides.get('co2-1')?.fires.length === 1);
  const held = mixAt(m, beat, aiAt(beat, 'groove', bpm), [{ ...shot, shot: false }], modesOf('mix'), { bpm }).lanes.co2.fires;
  check('mixer: only shots keep a tail: a released held cue\'s fire ends with its hand back', held.length === 0);
}
{
  // R59: after a track change the beat restarts near 0, and flashBeat in the old track's beats must not hold strobes dark.
  const bpm = 124, spb = 60 / bpm, HZ = 60;
  const run = (group) => {
    const m = createMixer(mixDeps);
    const ids = group ? ['strobe-1'] : null;
    const pad = (key, s) => mCue({ key, lane: 'strobes', itemIds: ids, look: mLook({ pat: 'beat' }), startBeat: s });
    const dark = aiAt(0, 'break');
    const view = (r) => (group ? r.overrides.get('strobe-1') : r.lanes.strobes);
    let tS = 0;
    for (let n = 0; n < 3 * HZ; n++, tS += 1 / HZ) stepMixer(m, { tS, beat: 100 + tS / spb, bpm, ai: dark, cues: [pad('a', 100)], modes: modesOf('mix'), fullStrobe: false });
    resetMixer(m);
    let flashes = 0, prev = Infinity;
    for (let n = 0; n < 4 * (spb * HZ); n++, tS += 1 / HZ) {
      const beat = (n / HZ) / spb;
      const v = view(stepMixer(m, { tS, beat, bpm, ai: dark, cues: [pad('b', 0)], modes: modesOf('mix'), fullStrobe: false }));
      if (v && v.on && v.flashAge < prev - 0.1) flashes++;
      prev = v && v.on ? v.flashAge : Infinity;
    }
    return flashes;
  };
  check('mixer: after resetMixer and a track change a lane strobe pad flashes again within the first bar', run(false) >= 1, `${run(false)} flashes`);
  check('mixer: ... and so does a group strobe pad', run(true) >= 1, `${run(true)} flashes`);
  const m = createMixer(mixDeps);
  stepMixer(m, { tS: 1, beat: 4, bpm, ai: aiAt(4), cues: [mCue({ lane: 'strobes', itemIds: ['strobe-1'], look: mLook({ pat: 'beat' }), startBeat: 0 })], modes: modesOf('mix'), fullStrobe: false });
  const letS = m.gate.letS;
  resetMixer(m);
  check('mixer: resetMixer drops the item caps and keeps the gate\'s wall-clock time', m.itemCaps.size === 0 && m.laneCap.flashBeat === -Infinity && m.gate.letS === letS && letS === 1, `${m.itemCaps.size} ${letS}`);
}
{
  // R54-trim: "Truss left " matches in-session and trimmed after a reload; a stored target must not stop matching.
  const st = { ...festG, items: festG.items.map((it) => (it.id === 'laser-3' ? { ...it, group: 'Truss left ' } : it)) };
  const hit = resolveTarget(st, { kind: 'group', lane: 'lasers', group: 'Truss left' }, LANES);
  const hit2 = resolveTarget(st, { kind: 'group', lane: 'lasers', group: ' Truss left  ' }, LANES);
  const none = resolveTarget({ ...st, items: st.items.map((it) => ({ ...it, group: it.group === 'Truss left ' ? '  ' : it.group })) }, { kind: 'group', lane: 'lasers', group: ' ' }, LANES);
  check('targets: group names compare trimmed on both sides', isDeepStrictEqual(hit, ['laser-3']) && isDeepStrictEqual(hit2, ['laser-3']) && none.length === 0, `${hit} ${hit2} ${none}`);
}
{
  // The more specific cue wins for its items, whatever started later.
  const ai = aiAt(10), m = createMixer(mixDeps);
  const lane = (s) => mCue({ key: 'lane', look: mLook({ pat: 'zigzag' }), startBeat: s });
  const grp = (s) => mCue({ key: 'grp', itemIds: ['laser-1'], look: mLook({ pat: 'scan' }), startBeat: s });
  const ok = [[lane(8), grp(4)], [lane(4), grp(8)], [grp(4), lane(8)]].map((cues) => {
    const r = mixAt(m, 10, ai, cues, modesOf('mix'));
    return r.overrides.get('laser-1')?.pat === 'scan' && r.overrides.size === 1 && r.lanes.lasers.pat === 'zigzag';
  });
  check('mixer: a group or item cue beats a lane cue for its items, whatever their start order', ok.every(Boolean), ok.join());
}

// Model
{
  const mk = (group) => sanitizeStage({ id: 's', items: [{ kind: 'laser', id: 'l1', group }] }).items[0];
  check('model: group is trimmed, cut to 40, dropped when not a string or empty',
    mk('  Truss left  ').group === 'Truss left' && mk('x'.repeat(50)).group === 'x'.repeat(40) && mk('  ' + 'y'.repeat(45)).group === 'y'.repeat(40) &&
    !('group' in mk('   ')) && !('group' in mk('')) && !('group' in mk(7)) && !('group' in mk(null)) && !('group' in mk(undefined)));
  // The new kinds (the six fixtures, then riser, catwalk and tower) are in no
  // built-in, so their defaults ride on a stage of their own: a default outside
  // its own slider is clamped on reload, and the piece someone just added
  // changes under them. The sound kinds ride along too: the speaker and sub
  // gained aim, coverage, level, delay and polarity, and a front fill is in no
  // built-in either.
  const added = [...NEW_KINDS, ...STRUCTURE_KINDS, ...SOUND_KINDS];
  const sixStage = { ...BUILT_IN[0], id: 'six', items: added.map((k) => newItem(k, new Set())) };
  check('model: built-ins pass sanitizeStage unchanged, and so do the new kinds\' defaults',
    BUILT_IN.every((s) => isDeepStrictEqual(sanitizeStage(JSON.parse(JSON.stringify(s))), s)) &&
    added.every((k) => k in DEF && k in FIELDS) && isDeepStrictEqual(sanitizeStage(JSON.parse(JSON.stringify(sixStage))), sixStage));
}
{
  // The plan's riser, catwalk and tower, and the slider each field gets. A
  // stored size outside a slider comes back on its end, not as it was: the
  // builder could not show it, and the next drag would jump.
  const want = {
    riser: { name: 'Riser', x: 0, y: 0, z: -12, yaw: 0, w: 6, d: 3, h: 0.6 },
    catwalk: { name: 'Catwalk', x: 0, y: 0, z: -4, yaw: 0, w: 2, d: 14, h: 1.2 },
    tower: { name: 'Tower', x: 10, y: 0, z: 10, yaw: 0, w: 2, d: 2, h: 8 },
  };
  const ranges = {
    riser: 'w Width 1..20/0.5,d Depth 1..10/0.5,h Height 0.2..3/0.1',
    catwalk: 'w Width 1..6/0.5,d Length 2..40/0.5,h Height 0.3..2/0.1',
    tower: 'w Width 1..4/0.5,d Depth 1..4/0.5,h Height 2..20/0.5',
  };
  const fmt = (k) => (FIELDS[k] ?? []).map((f) => `${f.key} ${f.label} ${f.min}..${f.max}/${f.step}`).join();
  const bad = [];
  for (const k of STRUCTURE_KINDS) {
    if (!isDeepStrictEqual(DEF[k], want[k])) bad.push(`DEF.${k}`);
    if (fmt(k) !== ranges[k]) bad.push(`${k}: ${fmt(k)}`);
    const specs = (FIELDS[k] ?? []).filter((f) => f.type === 'range');
    const clean = (o) => sanitizeStage({ id: 's', items: [{ kind: k, id: 'a', ...o }] })?.items[0];
    const hi = clean(Object.fromEntries(specs.map((f) => [f.key, f.max + 100])));
    const lo = clean(Object.fromEntries(specs.map((f) => [f.key, f.min - 100])));
    const junk = clean(Object.fromEntries(specs.map((f) => [f.key, 'tall'])));
    for (const f of specs) {
      if (hi?.[f.key] !== f.max || lo?.[f.key] !== f.min || junk?.[f.key] !== want[k][f.key]) bad.push(`${k}.${f.key}: ${hi?.[f.key]} ${lo?.[f.key]} ${junk?.[f.key]}`);
    }
  }
  const structure = (model.ADD_GROUPS.find(([g]) => g === 'Structure')?.[1] ?? []).map(([k, label]) => `${k}:${label}`).join();
  if (!/riser:Riser,catwalk:Catwalk,tower:Tower$/.test(structure)) bad.push(`Structure offers ${structure}`);
  check('model: riser, catwalk and tower sanitize within their ranges', bad.length === 0, bad.join(' | '));
}
{
  const want = {
    mirrorball: { name: 'Mirror ball', x: 0, y: 9, z: -2, yaw: 0, w: 0.8, count: 2, speed: 1, color: '#ffffff' },
    pixelbar: { name: 'Pixel bar', x: 0, y: 1.5, z: -14, yaw: 0, w: 4, pattern: 'chase', speed: 1, colorMode: 'palette', color: '#ffffff', color2: '#ff3df0', driver: 'kick', flip: false },
    par: { name: 'PAR wash', x: 0, y: 10.5, z: -11, yaw: 0, count: 8, gap: 2, tilt: -60, spread: 25, colorMode: 'palette', color: '#ff8a2a', color2: '#7a6bff', driver: 'level' },
    followspot: { name: 'Followspot', x: 0, y: 12, z: 20, yaw: 180, spread: 6, color: '#fff4e0' },
    confetti: { name: 'Confetti', x: 0, y: 1.4, z: -14.4, yaw: 0, count: 2, gap: 8, h: 10 },
    lowfog: { name: 'Low fog', x: 0, y: 1.4, z: -14, yaw: 0, w: 20, d: 8, density: 0.6 },
  };
  const ranges = {
    mirrorball: 'w:0.3..2/0.1,count:1..4,speed:0.25..4/0.25,color',
    pixelbar: 'pattern,w:1..8/0.5,speed:0.25..4/0.25,colorMode,color,color2,driver',
    par: 'count:1..24,gap:0.5..6,tilt:-90..30,spread:10..60,colorMode,color,color2,driver',
    followspot: 'spread:2..20,color',
    confetti: 'count:1..8,gap:0.5..20,h:4..20',
    lowfog: 'w:4..40,d:2..20,density:0.1..1',
  };
  // Steps only where the plan gives one; the rest are the builder's to pick.
  const STEPS = { 'mirrorball.w': 0.1, 'mirrorball.speed': 0.25, 'pixelbar.w': 0.5, 'pixelbar.speed': 0.25 };
  const fmt = (k) => (FIELDS[k] ?? []).map((f) => (f.type === 'range' ? `${f.key}:${f.min}..${f.max}${STEPS[`${k}.${f.key}`] ? '/' + f.step : ''}` : f.key)).join();
  const badDef = NEW_KINDS.filter((k) => !isDeepStrictEqual(DEF[k], want[k]));
  const badRange = NEW_KINDS.filter((k) => fmt(k) !== ranges[k]);
  const group = (name) => (model.ADD_GROUPS.find(([g]) => g === name)?.[1] ?? []).map(([k]) => k);
  const groupsOk = ['mirrorball', 'pixelbar', 'par', 'followspot'].every((k) => group('Light').includes(k)) && ['confetti', 'lowfog'].every((k) => group('Effects').includes(k));
  check('model: the six new kinds\' defaults and slider ranges are the plan\'s, and Add equipment offers them',
    badDef.length === 0 && badRange.length === 0 && groupsOk && (FIELDS.pixelbar ?? []).find((f) => f.key === 'pattern')?.options.map((o) => o[0]).join() === 'chase,pulse,still',
    [...badDef.map((k) => `DEF.${k}`), ...badRange.map((k) => `${k}: ${fmt(k)}`), groupsOk ? '' : 'ADD_GROUPS'].filter(Boolean).join(' | '));
}

// ── The Stage window, against a stubbed electron ─────────────────────────────
// electron/stageWindow.ts and electron/throttleHolds.ts run for real under
// plain node with `electron` aliased to a stand-in that records what they do,
// so no window is created and nothing is shown. What this cannot cover: the
// real MessagePort handoff between two renderers, which needs hardware and a
// display. What it does cover is the part that fails silently: a pair that is
// not refreshed on reload leaves the Stage showing a frozen show forever, and
// a throttle hold that one owner releases for another leaves the main window's
// timers running at 1 Hz behind a window nobody is looking at.
function checkStageWindow() {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const work = mkdtempSync(join(tmpdir(), 'av-stage-win-'));
  mkdirSync(join(work, 'node_modules/electron'), { recursive: true });
  const userData = join(work, 'userData');
  mkdirSync(userData);
  // Off every display: must be replaced by the centred default.
  writeFileSync(join(userData, 'stage-window.json'), JSON.stringify({ x: -9000, y: -9000, width: 1000, height: 700 }));

  writeFileSync(
    join(work, 'node_modules/electron/index.js'),
    `const DISPLAY = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 32, width: 1512, height: 950 } };
const created = [];
const channels = [];
const handlers = {};

class FakeContents {
  constructor() {
    this.destroyed = false;
    this.listeners = {};
    this.posts = [];
    this.sent = [];
    this.throttling = [];
  }
  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  once(ev, fn) { this.on(ev, fn); }
  emit(ev, ...a) { (this.listeners[ev] || []).slice().forEach((f) => f(...a)); }
  send(ch, p) { this.sent.push([ch, p]); }
  postMessage(ch, msg, ports) { this.posts.push([ch, ports]); }
  setWindowOpenHandler() {}
  getURL() { return 'file:///app/dist/stage.html'; }
  setBackgroundThrottling(v) { this.throttling.push(v); }
  isDestroyed() { return this.destroyed; }
}

class FakeWindow {
  constructor(opts) {
    this.opts = opts;
    this.events = {};
    this.destroyed = false;
    this.focused = 0;
    this.shown = 0;
    this.webContents = new FakeContents();
    created.push(this);
  }
  on(ev, fn) { (this.events[ev] = this.events[ev] || []).push(fn); }
  once(ev, fn) { if (ev === 'ready-to-show') setImmediate(fn); else this.on(ev, fn); }
  emit(ev) { (this.events[ev] || []).slice().forEach((f) => f()); }
  show() { this.shown++; }
  focus() { this.focused++; }
  isMinimized() { return false; }
  restore() {}
  isDestroyed() { return this.destroyed; }
  // In Output mode (fullscreen) getBounds is the whole screen; getNormalBounds is the window it came from.
  getNormalBounds() { return this.opts && this.opts.x !== undefined ? { x: this.opts.x, y: this.opts.y, width: this.opts.width, height: this.opts.height } : { x: 100, y: 100, width: 1280, height: 800 }; }
  getBounds() { return this.fullscreen ? { ...DISPLAY.bounds } : this.getNormalBounds(); }
  loadURL() { return Promise.resolve(); }
  loadFile() { return Promise.resolve(); }
  close() { this.emit('close'); this.destroyed = true; this.emit('closed'); }
}

class FakePort { constructor() { this.closed = false; } close() { this.closed = true; } }
class MessageChannelMain { constructor() { this.port1 = new FakePort(); this.port2 = new FakePort(); channels.push(this); } }

module.exports = {
  BrowserWindow: FakeWindow,
  MessageChannelMain,
  ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on: () => {} },
  screen: {
    getAllDisplays: () => [DISPLAY],
    getPrimaryDisplay: () => DISPLAY,
    getDisplayMatching: () => DISPLAY,
  },
  app: { getPath: () => '/tmp' },
  __test: { created, channels, handlers },
};
`,
    'utf8',
  );

  // One bundle so stageWindow and the test share one throttleHolds instance.
  writeFileSync(
    join(work, 'entry.ts'),
    `export * from ${JSON.stringify(join(repoRoot, 'electron/stageWindow.ts'))};\nexport * from ${JSON.stringify(join(repoRoot, 'electron/throttleHolds.ts'))};\n`,
  );
  writeFileSync(
    join(work, 'harness.cjs'),
    `const m = require('./entry.cjs');
const { __test: T } = require('electron');
const fs = require('fs');
const results = [];
const ok = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
const sleep = (ms) => new Promise((r) => setImmediate(r));
const last = (a) => a[a.length - 1];

(async () => {
  try {
    const FakeWindow = require('electron').BrowserWindow;
    const main = new FakeWindow({});
    m.initStageWindow(() => main, ${JSON.stringify(userData)});
    ok('initStageWindow registers stage:open', typeof T.handlers['stage:open'] === 'function');

    m.openStageWindow();
    const stage = T.created[1];
    ok('opening creates the stage window', !!stage && T.created.length === 2);
    ok('it is titled Stage with a 960x600 minimum',
      stage.opts.title === 'Stage' && stage.opts.minWidth === 960 && stage.opts.minHeight === 600,
      JSON.stringify([stage.opts.title, stage.opts.minWidth, stage.opts.minHeight]));
    ok('saved bounds off every display are replaced by the centred 1280x800 default',
      stage.opts.width === 1280 && stage.opts.height === 800 && stage.opts.x === 116 && stage.opts.y === 107,
      JSON.stringify([stage.opts.x, stage.opts.y, stage.opts.width, stage.opts.height]));
    await sleep();
    ok('it is shown on ready-to-show, not before', stage.shown === 1 && stage.opts.show === false);

    // A file or link dropped on the Stage navigates it; a remote page there
    // would get the full preload api. A reload of its own page must still go
    // through: Electron emits will-navigate for location.reload() too.
    const nav = (url) => {
      const e = { prevented: false, preventDefault() { this.prevented = true; } };
      stage.webContents.emit('will-navigate', e, url);
      return e.prevented;
    };
    ok('a remote page is refused', (stage.webContents.listeners['will-navigate'] || []).length > 0 && nav('https://example.com/'));
    ok('a dropped local file is refused', nav('file:///Users/someone/Downloads/dropped.html'));
    ok('a reload of the stage page itself goes through', !nav(stage.webContents.getURL()));

    m.openStageWindow();
    ok('a second open creates no second window', T.created.length === 2);
    ok('and focuses the first', stage.focused === 1, String(stage.focused));
    await T.handlers['stage:open']();
    ok('stage:open from the renderer takes the same path', T.created.length === 2 && stage.focused === 2);

    ok('opening turns main throttling off', last(main.webContents.throttling) === false, JSON.stringify(main.webContents.throttling));
    ok('and records the stage as a holder', m.throttleHolders(main.webContents).join() === 'stage');

    // ── port pairs
    stage.webContents.emit('did-finish-load');
    ok('the stage loading sends one port to each window',
      T.channels.length === 1 && main.webContents.posts.length === 1 && stage.webContents.posts.length === 1 &&
      main.webContents.posts[0][0] === 'stage:port' && stage.webContents.posts[0][0] === 'stage:port' &&
      main.webContents.posts[0][1][0] === T.channels[0].port1 && stage.webContents.posts[0][1][0] === T.channels[0].port2);
    main.webContents.emit('did-finish-load');
    ok('a main-window reload sends a fresh pair', T.channels.length === 2 && main.webContents.posts.length === 2 && stage.webContents.posts.length === 2);
    ok('and closes the previous pair', T.channels[0].port1.closed && T.channels[0].port2.closed && !T.channels[1].port1.closed);
    stage.webContents.emit('did-finish-load');
    ok('a stage reload sends another, closing the last',
      T.channels.length === 3 && T.channels[1].port1.closed && T.channels[1].port2.closed && !T.channels[2].port1.closed);

    // ── throttling with two holders
    m.setThrottleHold(main.webContents, 'learner', true);
    ok('a learner hold on top keeps throttling off', last(main.webContents.throttling) === false);
    stage.close();
    ok('closing the stage sends stage:closed to main', main.webContents.sent.some((s) => s[0] === 'stage:closed'));
    ok('and closes the live pair', T.channels[2].port1.closed && T.channels[2].port2.closed);
    ok('with the learner still holding, throttling stays off',
      last(main.webContents.throttling) === false && m.throttleHolders(main.webContents).join() === 'learner',
      JSON.stringify(main.webContents.throttling));
    m.setThrottleHold(main.webContents, 'learner', false);
    ok('releasing the learner then turns throttling on', last(main.webContents.throttling) === true);

    // ── stage alone
    m.openStageWindow();
    const second = T.created[2];
    ok('reopening after close makes a new window', !!second && T.created.length === 3);
    ok('it comes back at the bounds saved on close', second.opts.x === 116 && second.opts.y === 107, JSON.stringify([second.opts.x, second.opts.y]));
    // Closed in Output mode: the screen-sized fullscreen bounds must not be what reopens.
    second.fullscreen = true;
    second.close();
    const saved = JSON.parse(fs.readFileSync(${JSON.stringify(join(userData, 'stage-window.json'))}, 'utf8'));
    ok('closing in Output mode saves the window, not the screen', saved.x === 116 && saved.y === 107 && saved.width === 1280 && saved.height === 800, JSON.stringify(saved));
    ok('closing with only the stage holding restores throttling', last(main.webContents.throttling) === true && m.throttleHolders(main.webContents).length === 0);

    // ── destroyed webContents
    const gone = new FakeWindow({});
    gone.webContents.destroyed = true;
    m.setThrottleHold(gone.webContents, 'learner', true);
    ok('a hold on a destroyed webContents is dropped', gone.webContents.throttling.length === 0 && m.throttleHolders(gone.webContents).length === 0);
  } catch (err) {
    results.push({ name: 'harness threw', pass: false, detail: String((err && err.stack) || err) });
  }
  fs.writeFileSync(${JSON.stringify(join(work, 'results.json'))}, JSON.stringify(results));
  process.exit(0);
})();
`,
  );

  try {
    execFileSync(
      join(repoRoot, 'node_modules/.bin/esbuild'),
      [
        join(work, 'entry.ts'),
        '--bundle',
        '--platform=node',
        '--format=cjs',
        '--external:electron',
        `--outfile=${join(work, 'entry.cjs')}`,
      ],
      { stdio: 'pipe' },
    );
    execFileSync(process.execPath, [join(work, 'harness.cjs')], { stdio: 'pipe', timeout: 60_000 });
    const results = JSON.parse(readFileSync(join(work, 'results.json'), 'utf8'));
    for (const r of results) check(r.name, r.pass, r.pass ? undefined : r.detail);
  } catch (err) {
    check('the stage window check ran', false, String((err && (err.stderr || err.message)) || err).slice(0, 600));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
checkStageWindow();

// ── The feed client, against a fake window ───────────────────────────────────
// feedClient.ts is DOM code with no imports, so it bundles standalone and runs
// under plain node with a stand-in `window`. What it guards: a port relayed
// before any component subscribes (React 19 can run the subscribing effect
// after did-finish-load) must still arrive, or the feed is dead until reload.
async function checkFeedClient() {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const work = mkdtempSync(join(tmpdir(), 'av-feed-'));
  try {
    execFileSync(
      join(repoRoot, 'node_modules/.bin/esbuild'),
      [join(repoRoot, 'src/stage/feedClient.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${join(work, 'feed.cjs')}`],
      { stdio: 'pipe' },
    );
    const listeners = [];
    const closedHandlers = [];
    const win = {
      addEventListener: (t, f) => { if (t === 'message') listeners.push(f); },
      removeEventListener: () => {},
      api: { stage: { onClosed: (h) => { closedHandlers.push(h); return () => {}; } } },
    };
    globalThis.window = win;
    const { createRequire } = await import('node:module');
    const feed = createRequire(join(work, 'x.js'))('./feed.cjs');
    const port = () => ({ closed: false, onmessage: null, close() { this.closed = true; }, start() {} });
    const post = (data, ports, source = win) => listeners.forEach((f) => f({ source, data, ports }));

    const p1 = port();
    post('av:stage-port', [p1]);
    let got = [];
    const off = feed.onFeedPort((p) => got.push(p));
    check('a port posted before onFeedPort is called is still delivered', got.length === 1 && got[0] === p1);
    const p2 = port();
    post('av:stage-port', [p2]);
    check('a second port is delivered and closes the first', got[1] === p2 && p1.closed && !p2.closed);
    post('other', [port()]);
    post('av:stage-port', [port()], { not: 'window' });
    post('av:stage-port', []);
    check('a wrong tag, another source or no port is ignored', got.length === 2 && !p2.closed);
    off();
    post('av:stage-port', [port()]);
    check('unsubscribing stops callbacks but keeps the listener', got.length === 2 && listeners.length === 1);

    // The Stage closing kills the port's far end. Still held, it would be
    // handed to the next subscriber (a dev HMR remount of useStageFeed),
    // which starts a 60 Hz timer posting into nothing.
    const p3 = port();
    post('av:stage-port', [p3]);
    closedHandlers.forEach((h) => h());
    const late = [];
    const offLate = feed.onFeedPort((p) => late.push(p));
    check('after stage:closed the held port is closed and no later subscriber is handed it',
      closedHandlers.length === 1 && p3.closed && late.length === 0, `${closedHandlers.length} handler(s), closed ${p3.closed}, handed ${late.length}`);
    offLate();
    delete globalThis.window;
  } catch (err) {
    check('the feed client check ran', false, String((err && (err.stderr || err.message)) || err).slice(0, 600));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
await checkFeedClient();

// ── Pads, banks, triggers and keys ─────────
console.log('Perform');
{
  const P = perform;
  const ids = LANES.map((l) => l.id);
  const mk = (over = {}) => ({
    id: 'p', name: 'P', color: '#ffffff', key: 'KeyQ', target: { kind: 'lane', lane: 'lasers' },
    look: { pat: 'fan', pal: 'song', lvl: 1, content: 'fixture', speed: 1 },
    trigger: 'tap', lengthBeats: 8, quantize: 'off', ...over,
  });
  const beats = (edges) => edges.map((e) => `${e.kind}@${e.beat}`).join();

  check('perform: quantize', P.quantizeStart(10.05, 'beat') === 10 && P.quantizeStart(10.3, 'beat') === 11
    && P.quantizeStart(12.1, 'bar') === 12 && P.quantizeStart(13, 'bar') === 16 && P.quantizeStart(16, 'bar') === 16
    && P.quantizeStart(10.3, 'off') === 10.3);

  {
    const s = P.createLive();
    const pad = mk({ trigger: 'tap', quantize: 'beat' });
    const a = P.padDown(s, pad, 10.3, null, false);
    const up = P.padUp(s, pad, 10.5);
    const b = P.padDown(s, pad, 13.0, null, false);
    check('perform: tap', beats(a) === 'on@11,off@19' && up.length === 0
      && beats(b) === 'off@13,on@13,off@21' && b[0].span === a[0].span && b[1].span !== a[0].span
      && P.liveCues(s).length === 2 && P.liveCues(s)[0].endBeat === 13, `${beats(a)} | ${beats(b)}`);
  }
  {
    const s = P.createLive();
    const pad = mk({ trigger: 'hold' });
    const d = P.padDown(s, pad, 10.0, null, false);
    const u = P.padUp(s, pad, 13.4);
    const bar = mk({ id: 'q', trigger: 'hold', quantize: 'bar' });
    const d2 = P.padDown(s, bar, 12.2, null, false);
    const u2 = P.padUp(s, bar, 12.5);
    check('perform: hold', beats(d) === 'on@10' && beats(u) === 'off@13.4' && u[0].span === d[0].span
      && beats(d2) === 'on@16' && beats(u2) === 'off@16.5', `${beats(d)} ${beats(u)} ${beats(d2)} ${beats(u2)}`);
  }
  {
    const s = P.createLive();
    const pad = mk({ trigger: 'toggle', quantize: 'beat' });
    const d = P.padDown(s, pad, 10, null, false);
    const inf = P.liveCues(s)[0].endBeat === Infinity;
    const u = P.padUp(s, pad, 11);
    const d2 = P.padDown(s, pad, 20.3, null, false);
    check('perform: toggle', beats(d) === 'on@10' && inf && u.length === 0 && beats(d2) === 'off@21'
      && d2[0].span === d[0].span && P.liveCues(s)[0].endBeat === 21, beats(d2));
  }
  {
    const s = P.createLive();
    const pad = mk({ trigger: 'shot', target: { kind: 'lane', lane: 'co2' } });
    const d = P.padDown(s, pad, 10, ['co2-1'], false);
    const c = P.liveCues(s);
    check('perform: shot', d.length === 1 && d[0].kind === 'shot' && c.length === 1 && c[0].shot === true
      && c[0].endBeat === c[0].startBeat + 1 && c[0].itemIds[0] === 'co2-1' && c[0].source === 'live'
      && P.padUp(s, pad, 10.2).length === 0);
  }
  {
    const ok = ['tap', 'hold', 'toggle', 'shot'].every((trigger) => {
      const s = P.createLive();
      const pad = mk({ trigger });
      const before = JSON.stringify(P.liveCues(s));
      const r = P.padDown(s, pad, 10, null, true);
      return r.length === 0 && JSON.stringify(P.liveCues(s)) === before;
    });
    check('perform: auto-repeat never fires a pad', ok);
  }
  {
    const s = P.createLive();
    const h = mk({ id: 'h', trigger: 'hold' });
    const t = mk({ id: 't', trigger: 'toggle' });
    P.padDown(s, h, 10, null, false);
    P.padDown(s, t, 10, null, false);
    const r = P.releaseAll(s, 10.2);
    const cues = P.liveCues(s);
    check('perform: releaseAll ends holds and keeps toggles', beats(r) === 'off@10.5' && r[0].cue.padId === 'h'
      && cues.find((c) => c.padId === 'h').endBeat === 10.5 && cues.find((c) => c.padId === 't').endBeat === Infinity);
  }
  check('perform: keys',
    P.RESERVED_CODES.every((c) => P.isReservedKey(c)) && !P.isReservedKey('KeyQ')
    && P.keyLabel('KeyQ') === 'Q' && P.keyLabel('Digit1') === '1' && P.keyLabel('Numpad1') === 'Num 1' && P.keyLabel('F5') === 'F5');
  {
    const bankA = { name: 'A', pads: [mk({ id: 'a', key: 'KeyQ' }), mk({ id: 'b', key: 'KeyQ' }), mk({ id: 'c', key: 'KeyW' })] };
    const bankB = { name: 'B', pads: [mk({ id: 'd', key: 'KeyQ' })] };
    check('perform: keyConflicts stays inside the bank',
      P.keyConflicts(bankA, 'KeyQ', 'a').map((p) => p.id).join() === 'b' && P.keyConflicts(bankB, 'KeyW', 'x').length === 0
      && P.keyConflicts(bankB, 'KeyQ', 'd').length === 0);
  }
  check('perform: blocksPadKeys',
    P.blocksPadKeys({ tagName: 'INPUT', type: 'text' }) && P.blocksPadKeys({ tagName: 'INPUT', type: 'range' })
    && P.blocksPadKeys({ tagName: 'INPUT', type: 'checkbox' }) && P.blocksPadKeys({ tagName: 'TEXTAREA' })
    && P.blocksPadKeys({ tagName: 'SELECT' }) && P.blocksPadKeys({ tagName: 'DIV', isContentEditable: true })
    && !P.blocksPadKeys({ tagName: 'BUTTON' }) && !P.blocksPadKeys({ tagName: 'CANVAS' })
    && !P.blocksPadKeys({ tagName: 'INPUT', type: 'button' }) && !P.blocksPadKeys(null));
  {
    const def = P.defaultPerform(ids);
    const same = (v) => isDeepStrictEqual(P.sanitizePerform(v, ids).store, def);
    const n = (v) => P.sanitizePerform(v, ids).notice;
    check('perform: sanitize falls back to defaults',
      [undefined, null, 'x', 42, { v: 2 }, { v: 1, banks: 'x' }].every(same)
      && n(undefined) === null && n(null) === null && ['x', 42, { v: 2 }, { v: 1, banks: 'x' }].every((v) => typeof n(v) === 'string'));
    const withPad = (over) => ({ ...def, banks: [{ name: 'A', pads: [{ ...mk(), ...over }] }] });
    const pad0 = (over) => P.sanitizePerform(withPad(over), ids).store.banks[0].pads[0];
    check('perform: sanitize repairs a pad',
      pad0({ key: 'KeyB' }).key === null && pad0({ lengthBeats: -5 }).lengthBeats === 0.25
      && pad0({ lengthBeats: 999 }).lengthBeats === 64
      && pad0({ trigger: 'shot' }).trigger === 'tap'
      && pad0({ trigger: 'shot', target: { kind: 'lane', lane: 'co2' } }).trigger === 'shot'
      && pad0({ color: 'javascript:' }).color === P.LANE_COLORS.lasers
      && pad0({ name: 'x'.repeat(99) }).name.length === 40
      && P.sanitizePerform(withPad({ target: { kind: 'lane', lane: 'nope' } }), ids).store.banks[0].pads.length === 0
      && typeof P.sanitizePerform(withPad({ target: { kind: 'lane', lane: 'nope' } }), ids).notice === 'string');
    const big = { ...def, banks: Array.from({ length: 5 }, () => ({ name: 'x', pads: Array.from({ length: 20 }, (_, i) => mk({ id: `p${i}` })) })) };
    const sb = P.sanitizePerform(big, ids).store;
    check('perform: sanitize caps banks and pads', sb.banks.length === 4 && sb.banks.every((b) => b.pads.length === 16));
    const sm = P.sanitizePerform({ ...def, modes: { lasers: 'you', beams: 'loud' }, bank: 9 }, ids).store;
    check('perform: sanitize modes and bank', sm.modes.lasers === 'you' && sm.modes.beams === 'mix' && sm.modes.tubes === 'mix' && sm.bank === 0);
  }
  {
    const s = P.createLive();
    const pad = mk({ trigger: 'hold' });
    P.padDown(s, pad, 10, null, false);
    P.padUp(s, pad, 10.3);
    const h = handbackBeat(10.5);
    // The hold ends at max(10.3, 10.5) = 10.5; handback is 11.
    P.pruneLive(s, h + 8 - 0.01);
    const before = P.liveCues(s).length;
    P.pruneLive(s, h + 8);
    check('perform: handback agrees with the mixer', h === 11 && before === 1 && P.liveCues(s).length === 0, `${before} ${P.liveCues(s).length}`);
    const s2 = P.createLive();
    P.padDown(s2, mk({ trigger: 'toggle' }), 10, null, false);
    P.pruneLive(s2, 1e6);
    check('perform: pruneLive keeps an open toggle', P.liveCues(s2).length === 1);
  }
  {
    const def = P.defaultPerform(ids);
    const pads = P.BUILT_IN_PADS;
    const keys = pads.map((p) => p.key);
    check('perform: built-in pads cover every lane, 16 pads, no reserved or duplicate keys',
      ids.length === 14 && pads.length === 16 && ids.every((id) => pads.some((p) => p.target.lane === id))
      && keys.every((k) => !P.isReservedKey(k)) && new Set(keys).size === 16
      && isDeepStrictEqual(P.sanitizePerform(def, ids).store, def) && P.sanitizePerform(def, ids).notice === null
      && def.banks[0].pads !== pads && def.banks[1].pads.length === 0 && def.learn === true);
    // Each new pad takes a slot whose key it keeps, so the keyboard map someone learned still fires where it did.
    const fmt = (p) => `${p.id} ${p.key} ${p.name}: ${p.target.lane} ${p.trigger} ${p.lengthBeats} ${p.quantize} ${p.look.pat}`;
    const want = [
      'pad-3 Digit3 Mirror ball: mirrorball toggle 8 bar fixture',
      'pad-6 KeyW Pixel bars chase: pixels tap 8 beat chase',
      'pad-8 KeyY PAR wash: wash hold 8 off fixture',
      'pad-11 KeyD Low fog: fog hold 8 off fixture',
      'pad-12 KeyG Followspot on the DJ: follow toggle 8 bar fixture',
      'pad-16 KeyN Confetti: confetti shot 8 beat once',
    ];
    const got = pads.filter((p) => NEW_LANES.includes(p.target.lane)).map(fmt);
    const colors = { mirrorball: '#d9d2ff', pixels: '#5affc8', wash: '#ffb86b', follow: '#fff3c4', confetti: '#ff6fa8', fog: '#8fa3b8' };
    check('perform: the six new pads take slots 3, 6, 8, 11, 12 and 16 with their keys; every lane has a colour, and confetti offers Shot',
      isDeepStrictEqual(got, want) && ids.every((id) => typeof P.LANE_COLORS[id] === 'string') &&
      Object.entries(colors).every(([k, c]) => P.LANE_COLORS[k] === c) && P.SHOT_LANES.includes('confetti') &&
      pads.filter((p) => NEW_LANES.includes(p.target.lane)).every((p) => p.color === colors[p.target.lane]),
      got.join(' | '));
  }
}

// ── Track clock ─────────
console.log('Track clock');
{
  const T = trackClock;
  const pos = (trackId, positionMs, atMs, isPlaying = true, durationMs = 180000) => ({ kind: 'position', trackId, positionMs, atMs, isPlaying, durationMs });
  const mk = (m, nowMs = m.atMs) => { const s = T.createTrackClock(); T.noteTrackPosition(s, m, nowMs); return s; };
  check('trackClock: no message reads null', T.trackTimeAt(T.createTrackClock(), 1000) === null);
  check('trackClock: the first message is a track jump from null', isDeepStrictEqual(T.noteTrackPosition(T.createTrackClock(), pos('a', 5000, 1000), 1000), { kind: 'track', prevId: null, prevEnded: false, toMs: 5000 }));
  {
    const s = mk(pos('a', 10000, 1000));
    check('trackClock: extrapolates', T.trackTimeAt(s, 3500).positionMs === 12500, T.trackTimeAt(s, 3500).positionMs);
    const p = mk(pos('a', 10000, 1000, false));
    const t = T.trackTimeAt(p, 3500);
    check('trackClock: paused holds', t.positionMs === 10000 && t.isPlaying === false, t.positionMs);
  }
  {
    const s = mk(pos('a', 179000, 1000, true, 180000));
    check('trackClock: clamps to the duration', T.trackTimeAt(s, 2500).positionMs === 180000, T.trackTimeAt(s, 2500).positionMs);
    check('trackClock: a read before atMs gives positionMs', T.trackTimeAt(s, 500).positionMs === 179000);
  }
  {
    const s = mk(pos('a', 10000, 1000));
    const j = T.noteTrackPosition(s, pos('a', 40000, 3000), 3000);
    check('trackClock: seeks', isDeepStrictEqual(j, { kind: 'seek', fromMs: 12000, toMs: 40000 }), JSON.stringify(j));
    const s2 = mk(pos('a', 10000, 1000));
    const up = T.noteTrackPosition(s2, pos('a', 13400, 3000), 3000).kind;
    const s3 = mk(pos('a', 10000, 1000));
    const dn = T.noteTrackPosition(s3, pos('a', 10600, 3000), 3000).kind;
    const s4 = mk(pos('a', 10000, 1000));
    const dn2 = T.noteTrackPosition(s4, pos('a', 10400, 3000), 3000).kind;
    check('trackClock: +1400 and -1400 are not seeks, -1600 is', up === 'none' && dn === 'none' && dn2 === 'seek', `${up} ${dn} ${dn2}`);
  }
  {
    const s = mk(pos('a', 10000, 1000));
    const j = T.noteTrackPosition(s, pos('b', 500, 3000), 3000);
    check('trackClock: a new id mid-track is a track change, not a seek, with prevEnded false', isDeepStrictEqual(j, { kind: 'track', prevId: 'a', prevEnded: false, toMs: 500 }), JSON.stringify(j));
  }
  {
    const s = mk(pos('a', 176000, 1000));
    const j = T.noteTrackPosition(s, pos('b', 0, 3000), 3000);
    check('trackClock: a new id at duration - 2000 has prevEnded true', j.kind === 'track' && j.prevEnded === true && j.prevId === 'a', JSON.stringify(j));
  }
  {
    const s = mk(pos('a', 179000, 1000));
    const j = T.noteTrackPosition(s, pos('a', 300, 1000), 1000);
    check('trackClock: the same id falling from duration - 1000 to 300 is a track change with prevEnded true', isDeepStrictEqual(j, { kind: 'track', prevId: 'a', prevEnded: true, toMs: 300 }), JSON.stringify(j));
    const s2 = mk(pos('a', 100000, 1000));
    check('trackClock: a fall to 300 from mid-track is a seek', T.noteTrackPosition(s2, pos('a', 300, 1000), 1000).kind === 'seek');
  }
  {
    const s = mk(pos('a', 10000, 1000));
    const at = T.trackTimeAt(s, 4000), late = T.trackTimeAt(s, 4001), later = T.trackTimeAt(s, 9000);
    check('trackClock: still live at exactly 3 s', at.isPlaying === true && at.positionMs === 13000);
    check('trackClock: stale after 3 s', late.isPlaying === false && later.isPlaying === false && later.positionMs === late.positionMs && late.positionMs <= 13001, `${late.positionMs} ${later.positionMs}`);
  }
  {
    // Spotify's clock runs 0.3 % fast against the wall clock; messages are 2 Hz, reads 60 fps.
    const s = T.createTrackClock();
    let seeks = 0, maxCorr = 0, maxBack = 0, prevRead = -Infinity, prevAt = 0;
    for (let at = 0; at <= 600000; at += 500) {
      const m = pos('a', at * 1.003, at, true, 3600000);
      if (at > 0) {
        const before = T.trackTimeAt(s, at).positionMs;
        maxCorr = Math.max(maxCorr, Math.abs(m.positionMs - before));
      }
      if (T.noteTrackPosition(s, m, at).kind === 'seek') seeks++;
      for (let r = at; r < at + 500; r += 1000 / 60) {
        const p = T.trackTimeAt(s, r).positionMs;
        maxBack = Math.max(maxBack, prevRead - p);
        prevRead = p;
      }
    }
    check('trackClock: 10 min of 0.3 % drift is never a seek', seeks === 0 && maxCorr < 20 && maxBack <= maxCorr + 1e-6, `seeks ${seeks} corr ${maxCorr.toFixed(2)} back ${maxBack.toFixed(2)}`);
  }
  {
    const s = T.createTrackClock();
    T.noteTrackPosition(s, pos(null, 1000, 1000), 1000);
    const j = T.noteTrackPosition(s, pos(null, 90000, 2000), 2000);
    check('trackClock: a null trackId reports trackId null and never seeks', j.kind === 'none' && T.trackTimeAt(s, 2000).trackId === null, JSON.stringify(j));
  }
  check('trackClock: constants', T.SEEK_THRESHOLD_MS === 1500 && T.EARLY_SWITCH_MS === 3000 && T.POSITION_STALE_MS === 3000);
}

// ── Takes, songs and replay ─────────
// A take is the person's cues against the song's own clock. Every failure here
// is silent: a cue fired twice by a drift correction, a seek that bursts every
// event in between, a hold reopened across a seek that never closes, or a take
// recorded on one version of a song replayed out of time on another.
console.log('Takes, songs and replay');
{
  const S = songs, R = replay, P = perform;
  const ids = LANES.map((l) => l.id);
  const cfg = { seekThresholdMs: trackClock.SEEK_THRESHOLD_MS, shotWindowMs: S.SHOT_WINDOW_MS };
  const DUR = 180000, FRAME_MS = 1000 / 60;
  const snap = (lane, look = {}) => ({
    padId: `pad-${lane}`, name: lane, color: '#ffffff', target: { kind: 'lane', lane },
    look: { pat: 'fixture', pal: 'song', lvl: 1, content: 'fixture', speed: 1, ...look },
  });
  // 120 BPM, phase 0: beat = tMs / 500.
  const ev = (span, tMs, kind, lane, by = 'human', look) => ({ span, tMs, beat: tMs / 500, kind, by, cue: snap(lane, look) });
  // A tap, a shot, a hold and a toggle on a 180 s track.
  const EVENTS = [
    ev('tap', 9000, 'on', 'lasers'), ev('tap', 11000, 'off', 'lasers'),
    ev('shot', 20000, 'shot', 'co2'),
    ev('hold', 28000, 'on', 'beams'), ev('hold', 45000, 'off', 'beams'),
    ev('tog', 50000, 'on', 'screens'), ev('tog', 56000, 'off', 'screens'),
  ];
  const mkTake = (events, id = 't1') => ({ id, name: 'Take 1', source: 'human', events, createdAt: 1 });
  const TAKE = mkTake(EVENTS);
  const tt = (positionMs, isPlaying = true, trackId = 'a') => ({ trackId, positionMs, isPlaying, durationMs: DUR });
  const START = (toMs = 0, prevId = null, prevEnded = false) => ({ kind: 'track', prevId, prevEnded, toMs });
  const SEEK = (fromMs, toMs) => ({ kind: 'seek', fromMs, toMs });
  const spans = (list) => list.map((x) => (typeof x === 'string' ? x : x.span)).join();
  /** Steps forward at 60 fps from `fromMs` to `toMs` inclusive, `jumps` on the first frame; every start and end, in order. */
  const run = (s, take, fromMs, toMs, jumps = [], c = cfg, playing = true) => {
    const starts = [], ends = [];
    for (let pos = fromMs, first = true; ; first = false) {
      const r = R.stepReplay(s, take, tt(pos, playing), first ? jumps : [], c);
      starts.push(...r.starts);
      ends.push(...r.ends);
      if (pos >= toMs) break;
      pos = Math.min(toMs, pos + FRAME_MS);
    }
    return { starts, ends };
  };

  // Replay.
  {
    const s = R.createReplay();
    const { starts, ends } = run(s, TAKE, 0, 60000, [START(0)]);
    const n = (k) => EVENTS.filter((e) => e.kind === k).length;
    const hold = starts.find((x) => x.span === 'hold');
    check('replay: plays every on and shot exactly once over 60 s at 60 fps',
      starts.length === n('on') + n('shot') && ends.length === n('off') && new Set(spans(starts).split(',')).size === starts.length
      && spans(starts) === 'tap,shot,hold,tog' && spans(ends) === 'tap,hold,tog'
      && hold.startMs === 28000 && hold.endMs === 45000 && hold.shot === false && starts[1].shot === true,
      `${starts.length} starts (${spans(starts)}), ${ends.length} ends (${spans(ends)})`);
  }
  {
    const s = R.createReplay();
    const r = R.stepReplay(s, mkTake([ev('zero', 0, 'shot', 'co2'), ...EVENTS]), tt(0), [START(0)], cfg);
    check('replay: an event at 0 fires on the first frame of a track starting at 0', spans(r.starts) === 'zero' && r.starts[0].startMs === 0, spans(r.starts));
  }
  {
    const s = R.createReplay();
    const a = run(s, TAKE, 0, 28100, [START(0)]);
    const back = R.stepReplay(s, TAKE, tt(27900), [], cfg);
    const b = run(s, TAKE, 27900 + FRAME_MS, 40000);
    const all = [...a.starts, ...back.starts, ...b.starts];
    check('replay: a 200 ms step back fires nothing twice', spans(all) === 'tap,shot,hold' && back.ends.length === 0 && b.ends.length === 0, spans(all));
  }
  {
    const shots = (c, backMs) => {
      const s = R.createReplay();
      const a = run(s, TAKE, 0, 20500, [START(0)], c);
      const back = R.stepReplay(s, TAKE, tt(20500 - backMs), [], c);
      const b = run(s, TAKE, 20500 - backMs, 22000, [], c);
      return [...a.starts, ...back.starts, ...b.starts].filter((x) => x.span === 'shot').length;
    };
    const n1400 = shots(cfg, 1400), n2000at3000 = shots({ ...cfg, seekThresholdMs: 3000 }, 2000), n2000 = shots(cfg, 2000);
    check('replay: the injected seek threshold decides what a seek is (1400 back at 1500, 2000 back at 3000: once; 2000 back at 1500: a seek, so again)',
      n1400 === 1 && n2000at3000 === 1 && n2000 === 2, `${n1400} ${n2000at3000} ${n2000}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 10000, [START(0)]);
    const r = R.stepReplay(s, TAKE, tt(40000), [SEEK(10000, 40000)], cfg);
    const after = run(s, TAKE, 40000 + FRAME_MS, 44000);
    check('replay: seek 10 s → 40 s: nothing between fires, the hold spanning 40 s starts at its own startMs, the tap it left ends',
      spans(r.starts) === 'hold' && r.starts[0].startMs === 28000 && spans(r.ends) === 'tap' && after.starts.length === 0 && after.ends.length === 0,
      `starts ${spans(r.starts)} ends ${spans(r.ends)} after ${spans(after.starts)}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 40000, [START(0)]);
    const r = R.stepReplay(s, TAKE, tt(10000), [SEEK(40000, 10000)], cfg);
    const after = run(s, TAKE, 10000 + FRAME_MS, 30000);
    check('replay: seek 40 s → 10 s ends spans not covering 10 s, starts those covering it, and fires later events again',
      spans(r.ends) === 'hold' && spans(r.starts) === 'tap' && r.starts[0].startMs === 9000
      && spans(after.starts) === 'shot,hold' && spans(after.ends) === 'tap',
      `ends ${spans(r.ends)} starts ${spans(r.starts)} after ${spans(after.starts)} / ${spans(after.ends)}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 20100, [START(0)]);
    // A forward seek that lands 1.8 s after a shot that already fired does not fire it again.
    const r1 = R.stepReplay(s, TAKE, tt(21800), [SEEK(20100, 21800)], cfg);
    const s2 = R.createReplay();
    run(s2, TAKE, 0, 15000, [START(0)]);
    // One that lands 1 s after a shot it skipped starts it, aged from its own time: its fire is still in the air.
    const r2 = R.stepReplay(s2, TAKE, tt(21000), [SEEK(15000, 21000)], cfg);
    check('replay: a seek starts a shot still in the air at the new position, unless it already fired',
      r1.starts.length === 0 && spans(r2.starts) === 'shot' && r2.starts[0].startMs === 20000, `${spans(r1.starts)} | ${spans(r2.starts)}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 10000, [START(0)]);
    const p = run(s, TAKE, 10000, 30000, [], cfg, false);
    check('replay: paused fires nothing, even with the position moving', p.starts.length === 0 && p.ends.length === 0, `${spans(p.starts)} / ${spans(p.ends)}`);
    const r = R.stepReplay(s, TAKE, tt(30000), [], cfg);
    check('replay: ... and playing again 20 s on re-syncs like a seek: the tap it kept ends, the hold starts, the shot between never fires',
      spans(r.ends) === 'tap' && spans(r.starts) === 'hold', `ends ${spans(r.ends)} starts ${spans(r.starts)}`);
  }
  {
    const s = R.createReplay();
    const B = mkTake([ev('b1', 200, 'shot', 'co2')], 'tb');
    run(s, TAKE, 176000, 178000, [START(176000)]);
    // Spotify moves on ~2 s early: the new id arrives at 0 while 'a' still had 2 s to go.
    const all = [...R.stepReplay(s, B, tt(0, true, 'b'), [START(0, 'a', true)], cfg).starts];
    for (const pos of [100, 180, 250, 300]) all.push(...R.stepReplay(s, B, tt(pos, true, 'b'), [], cfg).starts);
    // A drift correction back across the event.
    all.push(...R.stepReplay(s, B, tt(150, true, 'b'), [], cfg).starts);
    all.push(...run(s, B, 150 + FRAME_MS, 1000).starts);
    check('replay: an early switch is not a seek: on the new track, the event at 0.2 s fires once', spans(all) === 'b1', spans(all));
  }
  {
    const s = R.createReplay();
    const r = R.stepReplay(s, TAKE, tt(30000), [START(30000)], cfg);
    const after = run(s, TAKE, 30000 + FRAME_MS, 60000);
    check('replay: joining a new track at 30 s starts the holds covering 30 s and fires nothing before',
      spans(r.starts) === 'hold' && r.starts[0].startMs === 28000 && r.ends.length === 0
      && spans(after.starts) === 'tog' && spans(after.ends) === 'hold,tog', `${spans(r.starts)} | ${spans(after.starts)} / ${spans(after.ends)}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 35000, [START(0)]);
    // The new take drops the running hold, adds a hold covering 35 s and a shot behind it.
    const B = mkTake([
      ...EVENTS.filter((e) => e.span !== 'hold'),
      ev('h2', 30000, 'on', 'tubes'), ev('h2', 40000, 'off', 'tubes'), ev('s2', 33000, 'shot', 'flame'),
    ].sort((a, b) => a.tMs - b.tMs), 't2');
    const r = R.stepReplay(s, B, tt(35000 + FRAME_MS), [], cfg);
    const after = run(s, B, 35000 + 2 * FRAME_MS, 60000);
    check('replay: a take swapped mid-play fires nothing behind the position',
      spans(r.ends) === 'hold' && r.starts.length === 0 && spans(after.starts) === 'tog' && spans(after.ends) === 'tog',
      `swap ${spans(r.starts)} / ${spans(r.ends)} after ${spans(after.starts)} / ${spans(after.ends)}`);
  }
  {
    // Edits to the running hold, as the timeline makes them while the song plays.
    const edit = (kind, tMs) => mkTake(EVENTS.map((e) => (e.span === 'hold' && e.kind === kind ? { ...e, tMs } : e)));
    const swapAt35 = (take) => {
      const s = R.createReplay();
      run(s, TAKE, 0, 35000, [START(0)]);
      return { s, r: R.stepReplay(s, take, tt(35000 + FRAME_MS), [], cfg) };
    };
    // Its end moved behind the position: it ends now.
    const cut = swapAt35(edit('off', 32000)).r;
    // Its start moved ahead of the position: it ends now and starts again there, once, not twice over the gap.
    const ahead = edit('on', 40000), a = swapAt35(ahead);
    const aRun = run(a.s, ahead, 35000 + 2 * FRAME_MS, 41000);
    // Its end moved later: it keeps running and ends at the new end.
    const longer = edit('off', 50000), k = swapAt35(longer);
    const later = run(k.s, longer, 35000 + 2 * FRAME_MS, 49000).ends.length;
    const at50 = R.stepReplay(k.s, longer, tt(50000), [], cfg);
    check('replay: an edited take ends a running span it no longer covers, and moves the end of one it still does',
      spans(cut.ends) === 'hold' && cut.starts.length === 0
      && spans(a.r.ends) === 'hold' && spans(aRun.starts) === 'hold' && aRun.starts[0].startMs === 40000 && aRun.ends.length === 0
      && k.r.ends.length === 0 && k.r.starts.length === 0 && later === 0 && spans(at50.ends) === 'hold' && spans(at50.starts) === 'tog',
      `${spans(cut.ends)} | ${spans(a.r.ends)} ${spans(aRun.starts)} | ${spans(k.r.ends)} ${later} ${spans(at50.ends)}`);
  }
  {
    // A 5 ms hold inside one frame, and a 300 ms tap inside a 1 s hitch (under the seek threshold).
    const take = mkTake([ev('blip', 1000, 'on', 'lasers'), ev('blip', 1005, 'off', 'lasers'), ev('quick', 3200, 'on', 'tubes'), ev('quick', 3500, 'off', 'tubes')]);
    const s = R.createReplay();
    run(s, take, 0, 990, [START(0)]);
    const f1 = R.stepReplay(s, take, tt(990 + FRAME_MS), [], cfg), f2 = R.stepReplay(s, take, tt(990 + 2 * FRAME_MS), [], cfg);
    run(s, take, 990 + 3 * FRAME_MS, 3000);
    const h1 = R.stepReplay(s, take, tt(4000), [], cfg), h2 = R.stepReplay(s, take, tt(4000 + FRAME_MS), [], cfg);
    check('replay: a span inside one step starts in it and ends on the next, never dropped and never ended before it began',
      spans(f1.starts) === 'blip' && f1.ends.length === 0 && spans(f2.ends) === 'blip' && f2.starts.length === 0
      && spans(h1.starts) === 'quick' && h1.ends.length === 0 && spans(h2.ends) === 'quick',
      `${spans(f1.starts)}/${spans(f1.ends)} ${spans(f2.ends)} | ${spans(h1.starts)}/${spans(h1.ends)} ${spans(h2.ends)}`);
  }
  {
    const s = R.createReplay();
    run(s, TAKE, 0, 35000, [START(0)]);
    const r = R.stepReplay(s, null, tt(35000 + FRAME_MS), [], cfg);
    const after = run(s, null, 35000 + 2 * FRAME_MS, 60000);
    check('replay: a null take ends everything', spans(r.ends) === 'hold' && r.starts.length === 0 && after.starts.length + after.ends.length === 0);
  }
  {
    const at = (ms) => spans(R.spansActiveAt(TAKE, ms, S.SHOT_WINDOW_MS));
    check('replay: spansActiveAt: on ≤ t < off, plus shots up to the window before t',
      at(28000) === 'hold' && at(44999) === 'hold' && at(45000) === '' && at(22200) === 'shot' && at(22201) === '' && at(19999) === ''
      && R.spansActiveAt(TAKE, 40000, S.SHOT_WINDOW_MS)[0].startMs === 28000, `${at(28000)} ${at(45000)} ${at(22200)} ${at(22201)}`);
  }

  // A replayed shot as the stage loop builds it: key = the span, endBeat = startBeat + SHOT_BEATS.
  {
    const take = mkTake([ev('sp', 5200, 'shot', 'spark', 'human', { pal: 'white' }), ev('st', 5200, 'shot', 'strobes', 'human', { pat: 'hit', pal: 'white' })]);
    const { starts } = run(R.createReplay(), take, 0, 5300, [START(0)]);
    const bpm = 124, beatNow = 40.25, posMs = 5300;
    const toCue = (x) => {
      const startBeat = beatNow - (posMs - x.startMs) * bpm / 60000;
      return { key: x.span, source: 'take', padId: x.cue.padId, lane: x.cue.target.lane, itemIds: null, look: x.cue.look, shot: x.shot, startBeat, endBeat: startBeat + SHOT_BEATS };
    };
    for (const lane of ['spark', 'strobes']) {
      const c = toCue(starts.find((x) => x.cue.target.lane === lane));
      const hb = handbackBeat(c.startBeat + 1);
      const held = mixAt(createMixer(mixDeps), hb - 0.05, aiAt(hb - 0.05, 'groove', bpm), [c], modesOf('mix'), { bpm }).lanes[lane];
      const ai = aiAt(hb, 'groove', bpm), copy = structuredClone(ai[lane]);
      const back = mixAt(createMixer(mixDeps), hb, ai, [c], modesOf('mix'), { bpm }).lanes[lane];
      check(`mixer: a replayed shot on a state lane hands back (${lane})`,
        c.shot && held.on && held.pal === 'white' && !copy.on && isDeepStrictEqual(back, copy) && hb === 42,
        `held ${held.on}/${held.pal} back ${back.on} at ${hb}`);
    }
  }

  // Recorder, fed real pad edges.
  {
    const pad = (over) => ({
      id: 'p', name: 'P', color: '#ffffff', key: 'KeyQ', target: { kind: 'lane', lane: 'lasers' },
      look: { pat: 'fan', pal: 'song', lvl: 1, content: 'fixture', speed: 1 }, trigger: 'tap', lengthBeats: 8, quantize: 'off', ...over,
    });
    const beatOf = (tMs) => S.trackBeat(tMs, 120, 0);
    const at = (positionMs, beatNow) => ({ positionMs, beatNow, bpm: 120, beatOf });
    const armed = (mode = 'replace', base = null) => { const r = R.createRecorder(); R.armRecorder(r, mode, base, 'tk', 'Take 1', 1000); return r; };
    const deps = { normalizeEvents: S.normalizeEvents, laneIds: ids };
    /** "start-end" per span, in order of the span's first event; '?' for a missing end. */
    const shape = (events) => {
      const m = new Map();
      for (const e of events) {
        const x = m.get(e.span) ?? { on: [], off: [], shot: [] };
        x[e.kind].push(e.tMs);
        m.set(e.span, x);
      }
      return [...m.values()].map((x) => (x.shot.length ? `*${x.shot.join('/')}` : `${x.on.join('/')}-${x.off.length ? x.off.join('/') : '?'}`)).join(' ');
    };
    {
      const r = armed(), live = P.createLive();
      const res = R.recordEdges(r, P.padDown(live, pad({ trigger: 'tap' }), 101, null, false), at(30000, 100));
      const [on, off] = r.events;
      check('recorder: tap edges land at their beat offset (positionMs 30000, beatNow 100, 120 BPM, beat 101 → 30500)',
        res === 'ok' && r.events.length === 2 && on.kind === 'on' && on.tMs === 30500 && on.beat === beatOf(30500)
        && off.kind === 'off' && off.tMs === 34500 && off.span === on.span && on.by === 'human' && on.cue.padId === 'p' && on.cue.target.lane === 'lasers',
        shape(r.events));
    }
    {
      const r = armed(), live = P.createLive(), p = pad({ trigger: 'tap' });
      R.recordEdges(r, P.padDown(live, p, 101, null, false), at(30000, 100));
      R.recordEdges(r, P.padDown(live, p, 103, null, false), at(31000, 102));
      check('recorder: a re-pressed tap keeps one off per span, at the earlier time', shape(r.events) === '30500-31500 31500-35500', shape(r.events));
    }
    {
      const r = armed(), live = P.createLive(), p = pad({ trigger: 'hold' });
      const down = P.padDown(live, p, 100, null, false);
      R.recordEdges(r, down, at(30000, 100));
      R.recorderJump(r, SEEK(32000, 60000));
      const reopened = r.events[2];
      check('recorder: a seek while holding closes the hold at fromMs and reopens it at toMs',
        shape(r.events) === '30000-32000 60000-?' && reopened.span !== r.events[0].span && r.alias.get(down[0].span) === reopened.span
        && reopened.beat === beatOf(60000), shape(r.events));
      // The live beat runs on through the seek: 32000 was beat 104, so 61000 is beat 106.
      R.recordEdges(r, P.padUp(live, p, 106), at(61000, 106));
      const take = R.stopRecorder(r, 70000, DUR, deps);
      check('recorder: a hold across a seek, then released, gives two closed spans', shape(take.events) === '30000-32000 60000-61000', shape(take.events));
    }
    {
      const r = armed(), live = P.createLive(), p = pad({ trigger: 'hold' });
      R.recordEdges(r, P.padDown(live, p, 100, null, false), at(30000, 100));
      R.recorderJump(r, SEEK(32000, 60000));
      R.recorderJump(r, SEEK(62000, 90000));
      R.recordEdges(r, P.padUp(live, p, 110), at(91000, 110));
      check('recorder: the alias survives two seeks in one hold', shape(r.events) === '30000-32000 60000-62000 90000-91000', shape(r.events));
    }
    {
      // A tap still running at the seek splits like a hold; its re-press then closes the reopened part, not the first.
      const r = armed(), live = P.createLive(), p = pad({ trigger: 'tap' });
      R.recordEdges(r, P.padDown(live, p, 101, null, false), at(30000, 100));
      R.recorderJump(r, SEEK(32000, 60000));
      const split = shape(r.events);
      // Re-pressed at live beat 106 (song 61000), before the tap's live end at beat 109.
      R.recordEdges(r, P.padDown(live, p, 106, null, false), at(61000, 106));
      check('recorder: a tap running across a seek is split too, keeping its remaining length, and a re-press closes the reopened part',
        split === '30500-32000 60000-62500' && shape(r.events) === '30500-32000 60000-61000 61000-65000', `${split} | ${shape(r.events)}`);
    }
    {
      const r = armed(), live = P.createLive();
      R.recordEdges(r, P.padDown(live, pad({ trigger: 'hold' }), 100, null, false), at(30000, 100));
      R.recordEdges(r, P.padDown(live, pad({ id: 'q', trigger: 'shot', target: { kind: 'lane', lane: 'co2' } }), 101, null, false), at(30000, 100));
      let seen = null;
      const lanes = ids.filter((id) => id !== 'co2');
      const spy = (events, durationMs, laneIds) => (seen = { input: shape(events), durationMs, laneIds, out: S.normalizeEvents(events, durationMs, laneIds) }).out;
      const take = R.stopRecorder(r, 40000, DUR, { normalizeEvents: spy, laneIds: lanes });
      const empty = R.stopRecorder(armed(), 40000, DUR, deps);
      check('recorder: stop closes open spans; no events gives null',
        seen.input === '30000-40000 *30500' && seen.durationMs === DUR && seen.laneIds === lanes
        && take.events === seen.out && shape(take.events) === '30000-40000' && take.id === 'tk' && take.name === 'Take 1' && take.createdAt === 1000
        && empty === null, `${seen.input} → ${shape(take.events)}`);
    }
    {
      // The base's shot was recorded last launch as pad span `span-1`; this launch's pads count from `span-1` again.
      const base = mkTake(EVENTS.map((e) => ({ ...e, by: 'ai', span: e.span === 'shot' ? 'span-1' : e.span })), 'tk');
      const before = JSON.stringify(base);
      const o = armed('overdub', base), rp = armed('replace', base);
      const kept = o.events.length;
      R.recordEdges(o, P.padDown(P.createLive(), pad({ trigger: 'shot', target: { kind: 'lane', lane: 'co2' } }), 101, null, false), at(30000, 100));
      const take = R.stopRecorder(o, 40000, DUR, deps);
      const spanIds = new Set(take.events.map((e) => e.span));
      const added = take.events.find((e) => e.by === 'human');
      check("recorder: overdub keeps the base's events; replace starts empty",
        kept === EVENTS.length && rp.events.length === 0 && take.events.length === EVENTS.length + 1 && spanIds.size === 5
        && added && added.span.startsWith('rec-')
        && take.source === 'mix' && take.source === S.takeSource(take.events) && JSON.stringify(base) === before,
        `${kept} ${rp.events.length} ${take.events.length} ${take.source}`);
    }
    {
      const shot = (i) => ({ kind: 'shot', span: `s${i}`, beat: 100 + i / 1000, cue: snap('co2') });
      const r = armed();
      const res = [];
      for (let i = 0; i < 4000; i++) res.push(R.recordEdges(r, [shot(i)], at(30000, 100)));
      const refused = R.recordEdges(r, [shot(4000)], at(30000, 100));
      check('recorder: the 4001st event is refused and reports full',
        res[3998] === 'ok' && res[3999] === 'full' && refused === 'full' && r.events.length === 4000 && S.MAX_EVENTS_PER_TAKE === 4000,
        `${res[3998]} ${res[3999]} ${refused} ${r.events.length}`);
      // A hold opened at the cap keeps room for its release, so it never runs to the end of the song.
      const h = armed(), live = P.createLive(), p = pad({ trigger: 'hold' });
      for (let i = 0; i < 3998; i++) R.recordEdges(h, [shot(i)], at(30000, 100));
      const opened = R.recordEdges(h, P.padDown(live, p, 102, null, false), at(30000, 100));
      const late = R.recordEdges(h, P.padDown(live, pad({ id: 'q' }), 102, null, false), at(30000, 100));
      R.recordEdges(h, P.padUp(live, p, 104), at(30000, 100));
      check('recorder: a hold opened just under the cap still gets its release', opened === 'full' && late === 'full' && h.events.length === 4000
        && h.events[3999].kind === 'off' && h.events[3999].tMs === 32000, `${opened} ${late} ${h.events.length}`);
    }
  }

  // Songs.
  {
    const empty = { v: 1, songs: {} };
    const san = (v) => S.sanitizeSongs(v, ids);
    const doc = (trackId, over = {}) => ({
      v: 1, trackId, title: 'T', artist: 'A', durationMs: DUR, bpm: 120, beatPhaseMs: 0, sections: [{ tMs: 0, id: 'intro' }],
      takes: [], activeTakeId: null, playedAt: 0, ...over,
    });
    const norm = (events, d = DUR) => S.normalizeEvents(events, d, ids);
    check('songs: constants', S.SONGS_KEY === 'av.stage.songs.v1' && S.MAX_SONGS === 300 && S.MAX_EVENTS_PER_TAKE === 4000
      && S.MAX_TAKES_PER_SONG === 10 && S.DURATION_MATCH_MS === 2000 && S.SHOT_WINDOW_MS === 2200);
    {
      const garbage = ['x', 42, '{', [], { v: 2 }, { v: 1, songs: 'x' }, { v: 1, songs: [] }];
      check('songs: sanitize: garbage gives an empty store and a notice, and undefined gives no notice',
        garbage.every((v) => isDeepStrictEqual(san(v).store, empty) && typeof san(v).notice === 'string')
        && isDeepStrictEqual(san(undefined).store, empty) && san(undefined).notice === null && san(null).notice === null);
      const good = { v: 1, songs: { a: doc('a', { takes: [mkTake(EVENTS)], activeTakeId: 't1', playedAt: 5 }) } };
      check('songs: sanitize: a good store comes back deep-equal, with no notice', isDeepStrictEqual(san(good).store, good) && san(good).notice === null);
    }
    {
      const many = { v: 1, songs: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`t${i}`, doc(`t${i}`, { playedAt: (i * 7919 + 5) % 301 })])) };
      const oldest = Object.keys(many.songs).find((id) => many.songs[id].playedAt === 0);
      const m = san(many);
      check('songs: sanitize: 301 songs give 300, with the smallest playedAt dropped',
        Object.keys(m.store.songs).length === 300 && !(oldest in m.store.songs) && oldest !== 't0' && typeof m.notice === 'string', `${oldest} ${m.notice}`);
    }
    {
      const shots = Array.from({ length: 5000 }, (_, i) => ev(`s${i}`, i * 30, 'shot', 'co2'));
      const big = san({ v: 1, songs: { a: doc('a', { takes: [mkTake(shots)], activeTakeId: 't1' }) } });
      // One shot first puts the cap between an on and its off.
      const pairs = [ev('first', 0, 'shot', 'co2'), ...Array.from({ length: 2500 }, (_, i) => [ev(`p${i}`, i * 60 + 10, 'on', 'lasers'), ev(`p${i}`, i * 60 + 40, 'off', 'lasers')]).flat()];
      const pe = norm(pairs);
      check('songs: sanitize: 5000 events give 4000, and a cut never leaves an on without its off',
        big.store.songs.a.takes[0].events.length === 4000 && typeof big.notice === 'string'
        && pe.length === 3999 && pe.filter((e) => e.kind === 'on').length === 1999 && pe.filter((e) => e.kind === 'off').length === 1999,
        `${big.store.songs.a.takes[0].events.length} ${pe.length}`);
    }
    {
      const lone = norm([ev('a', 1000, 'on', 'lasers'), ev('b', 2000, 'off', 'beams')]);
      const viaStore = san({ v: 1, songs: { a: doc('a', { durationMs: 90000, takes: [mkTake([ev('a', 1000, 'on', 'lasers')])] }) } }).store.songs.a.takes[0].events;
      check('songs: sanitize: a lone on is closed at durationMs, and a lone off is dropped',
        lone.length === 2 && lone.every((e) => e.span === 'a') && lone[1].kind === 'off' && lone[1].tMs === DUR
        && viaStore.length === 2 && viaStore[1].tMs === 90000, JSON.stringify(lone.map((e) => `${e.span}${e.kind}@${e.tMs}`)));
      const shuffled = [EVENTS[3], EVENTS[0], EVENTS[6], EVENTS[2], EVENTS[1], EVENTS[5], EVENTS[4]];
      check('songs: sanitize: unsorted input comes back sorted', isDeepStrictEqual(norm(shuffled), EVENTS));
      const clamped = norm([ev('a', -500, 'on', 'lasers'), ev('a', 2000, 'off', 'lasers'), ev('b', DUR + 1000, 'shot', 'co2')]);
      check('songs: sanitize: times are clamped to the song, and their beats follow', clamped[0].tMs === 0 && clamped[0].beat === 0
        && clamped[2].tMs === DUR && clamped[2].beat === DUR / 500, JSON.stringify(clamped.map((e) => [e.tMs, e.beat])));
      const bad = norm([
        ev('ok', 1000, 'shot', 'co2'), { ...ev('lane', 2000, 'shot', 'co2'), cue: snap('nope') },
        ev('nan', NaN, 'shot', 'co2'), { ...ev('beat', 3000, 'shot', 'co2'), beat: Infinity }, ev('inf', Infinity, 'shot', 'co2'), 'x', null,
      ]);
      check('songs: sanitize: an unknown lane drops the event, and NaN times are dropped', spans(bad) === 'ok', spans(bad));
      const backwards = norm([ev('t', 5000, 'on', 'screens'), ev('t', 4000, 'off', 'screens')]);
      check('songs: sanitize: an off before its on (a toggle pressed twice before its start) closes the span where it began, not at the end',
        backwards.length === 2 && backwards[1].kind === 'off' && backwards[1].tMs === 5000, JSON.stringify(backwards.map((e) => [e.kind, e.tMs])));
    }
    {
      const t1 = mkTake([ev('a', 1000, 'shot', 'co2')], 'k1'), t2 = mkTake([ev('b', 2000, 'shot', 'co2')], 'k2');
      const act = (takes, activeTakeId) => san({ v: 1, songs: { a: doc('a', { takes, activeTakeId }) } }).store.songs.a.activeTakeId;
      check('songs: sanitize: an activeTakeId naming a missing take gives the first take, or null; null (no take) stays null',
        act([t1, t2], 'gone') === 'k1' && act([], 'gone') === null && act([t1, t2], 7) === 'k1' && act([t1, t2], 'k2') === 'k2' && act([t1, t2], null) === null);
      const eleven = Array.from({ length: 11 }, (_, i) => ({ ...mkTake([ev(`e${i}`, 1000, 'shot', 'co2')], `k${i}`), createdAt: i }));
      const capped = san({ v: 1, songs: { a: doc('a', { takes: eleven, activeTakeId: 'k0' }) } });
      check('songs: sanitize: more than 10 takes drops the oldest that is not active',
        capped.store.songs.a.takes.map((t) => t.id).join() === 'k0,k2,k3,k4,k5,k6,k7,k8,k9,k10' && typeof capped.notice === 'string',
        capped.store.songs.a.takes.map((t) => t.id).join());
    }
    {
      const d = doc('a');
      check('songs: takeMatches refuses a length more than 2 s off', S.takeMatches(d, DUR + 2000) && S.takeMatches(d, DUR - 2000)
        && !S.takeMatches(d, DUR + 2001) && !S.takeMatches(d, DUR - 2001));
    }
    {
      // R65: the song keeps the length of its first takes; a take recorded on a 185 s version carries its own.
      const takes = [mkTake([], 'old'), { ...mkTake([], 'new'), durationMs: 185000 }];
      const onNew = doc('a', { durationMs: 180000, takes, activeTakeId: 'new' });
      const onOld = { ...onNew, activeTakeId: 'old' };
      const kept = san({ v: 1, songs: { a: onNew } }).store.songs.a.takes;
      const bad = san({ v: 1, songs: { a: doc('a', { takes: [-5, 0, NaN, '185000'].map((x, i) => ({ ...mkTake([], `b${i}`), durationMs: x })) }) } }).store.songs.a.takes;
      check('songs: a take recorded on another version plays on that version',
        S.takeMatches(onNew, 185000) === true && S.takeMatches(onOld, 185000) === false && S.takeMatches(onOld, 180000) === true
        && kept[1].durationMs === 185000 && !('durationMs' in kept[0]) && bad.every((t) => !('durationMs' in t)),
        `${S.takeMatches(onNew, 185000)} ${S.takeMatches(onOld, 185000)} ${S.takeMatches(onOld, 180000)} ${kept[1].durationMs} ${bad.map((t) => t.durationMs).join()}`);
    }
    {
      const cases = [[0, 120, 0], [12345, 120, 250], [987654.321, 173.2, 431.7], [-200, 90, 300], [61000, 128.5, 12.25]];
      check('songs: trackBeat and beatMs round-trip within 1e-6',
        cases.every(([t, bpm, ph]) => Math.abs(S.beatMs(S.trackBeat(t, bpm, ph), bpm, ph) - t) < 1e-6)
        && S.trackBeat(30500, 120, 0) === 61 && S.trackBeat(12345, 120, 250) === (12345 - 250) * 120 / 60000);
    }
    {
      // ageS is reported for as long as the shot is in the air; `firing` itself is the first second of emission.
      const d = createDirector(), bpm = 124;
      const co2At = (ms) => unitsOf(frameAt(festival, { beat: (ms / 1000) * bpm / 60, bpm, d }), 'co2');
      const lit = co2At(0), inAir = co2At(S.SHOT_WINDOW_MS - 100), gone = co2At(S.SHOT_WINDOW_MS + 100);
      check("songs: SHOT_WINDOW_MS is the director's fire window",
        S.SHOT_WINDOW_MS === director.FIRE_WINDOW_S * 1000 && lit.every((u) => u.firing) && inAir.length === 6
        && inAir.every((u) => u.ageS !== null && Math.abs(u.ageS - 2.1) < 1e-9) && gone.every((u) => u.ageS === null),
        `${inAir.map((u) => u.ageS).join()} | ${gone.map((u) => u.ageS).join()}`);
    }
    {
      const H = ev('h', 1, 'shot', 'co2'), A = ev('a', 2, 'shot', 'co2', 'ai');
      check('songs: takeSource', S.takeSource([]) === 'human' && S.takeSource([H, H]) === 'human' && S.takeSource([A, A]) === 'ai' && S.takeSource([H, A]) === 'mix');
    }
    {
      const meta = { trackId: 'a', title: 'A', artist: 'X', durationMs: DUR };
      const st1 = S.touchSong(empty, meta, 100);
      const st2 = S.touchSong(st1, { trackId: 'a', title: 'Other', artist: 'Y', durationMs: DUR + 5000 }, 200);
      const c = st1.songs.a;
      check('songs: touchSong creates the doc, then moves only playedAt (a relinked length must not overwrite the one its takes were recorded on)',
        c.trackId === 'a' && c.title === 'A' && c.durationMs === DUR && c.bpm === null && c.beatPhaseMs === null && c.takes.length === 0
        && c.activeTakeId === null && c.playedAt === 100 && c.sections.length === 0
        && st2.songs.a.playedAt === 200 && st2.songs.a.durationMs === DUR && st2.songs.a.title === 'A' && st1.songs.a.playedAt === 100 && isDeepStrictEqual(empty, { v: 1, songs: {} }));
      const full = { v: 1, songs: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`t${i}`, doc(`t${i}`, { playedAt: 1000 + i })])) };
      const next = S.touchSong(full, { ...meta, trackId: 'new' }, 5);
      check('songs: touchSong caps at 300: the least recently played goes, never the song just touched',
        Object.keys(next.songs).length === 300 && 'new' in next.songs && !('t0' in next.songs) && 't1' in next.songs && S.capSongs(full) === full);
      const withTakes = doc('a', { takes: [mkTake([], 'k1'), mkTake([], 'k2')], activeTakeId: 'k2' });
      check('songs: activeTake', S.activeTake(withTakes).id === 'k2' && S.activeTake({ ...withTakes, activeTakeId: null }) === null
        && S.activeTake({ ...withTakes, activeTakeId: 'gone' }) === null);
    }
    // C1: the songs store shares its origin's ~10 MB with the main window's
    // settings and Spotify sign-in. Capped only by count, it filled the
    // origin, and then the main window's writes failed with nothing said.
    checkTry('songs: over the byte budget, takes go from the least recently played songs first, never a protected one, and the count is reported', () => {
      const N = 40, B = S.SONGS_BUDGET_CHARS;
      const takeOf = (song, id, createdAt) => ({
        ...mkTake(Array.from({ length: 130 }, (_, i) => ev(`${song}-${id}-${i}`, 1000 + i * 1000, 'shot', 'co2')), id), createdAt,
      });
      // playedAt is a shuffle of 0..39, so key order is not play order.
      const store = { v: 1, songs: {} };
      for (let i = 0; i < N; i++) {
        const id = `s${i}`;
        store.songs[id] = doc(id, { playedAt: (i * 17) % N, takes: [takeOf(id, 'x', 1), takeOf(id, 'y', 2)], activeTakeId: 'y' });
      }
      const byPlayed = Object.keys(store.songs).sort((a, b) => store.songs[a].playedAt - store.songs[b].playedAt);
      const oldest = byPlayed[0], second = byPlayed[1], newest = byPlayed[N - 1];
      const before = JSON.stringify(store);
      // The oldest song is the one the timeline shows; a take on the second was saved since the last write.
      const keep = { activeOf: [newest, oldest], fresh: [{ trackId: second, takeId: 'x' }] };
      const fit = S.fitSongsBudget(store, keep);
      // The size is counted, not re-measured per take: a budget of exactly the
      // result's length must stop on the same take, and one char less one take later.
      const exact = S.fitSongsBudget(store, keep, fit.json.length), tighter = S.fitSongsBudget(store, keep, fit.json.length - 1);
      const out = fit.store.songs;
      const lost = byPlayed.filter((id) => out[id].takes.length < 2);
      const lostTakes = byPlayed.reduce((n, id) => n + 2 - out[id].takes.length, 0);
      const plain = byPlayed.filter((id) => id !== oldest && id !== second);
      // LRU: every song that lost a take was played before every untouched one.
      const lruOk = plain.findIndex((id) => out[id].takes.length === 2) > 0
        && plain.every((id, i) => out[id].takes.length === 2 || plain.slice(0, i).every((p) => out[p].takes.length === 0));
      const small = S.fitSongsBudget({ v: 1, songs: { a: doc('a', { takes: [mkTake(EVENTS, 'k')], activeTakeId: 'k' }) } }, { activeOf: [], fresh: [] });
      const stuck = S.fitSongsBudget({ v: 1, songs: { a: doc('a', { takes: [mkTake(EVENTS, 'k')], activeTakeId: 'k' }) } }, { activeOf: ['a'], fresh: [] }, 100);
      const ok = before.length > B && fit.json.length <= B && fit.json === JSON.stringify(fit.store)
        && JSON.stringify(store) === before
        && lruOk
        && out[oldest].takes.map((t) => t.id).join() === 'y' && out[oldest].activeTakeId === 'y'
        && out[second].takes.some((t) => t.id === 'x')
        && out[newest].takes.length === 2
        && exact.json === fit.json && exact.takes === fit.takes && tighter.takes === fit.takes + 1
        && plain.filter((id) => out[id].takes.length === 0).every((id) => out[id].activeTakeId === null)
        && fit.takes === lostTakes && fit.songIds.length === lost.length && fit.songIds.every((id) => lost.includes(id))
        && S.evictionNotice(3, 7) === 'Storage was nearly full, so 7 takes from the 3 songs you played longest ago were removed.'
        && S.evictionNotice(1, 1) === 'Storage was nearly full, so 1 take from the song you played longest ago was removed.'
        && small.json.length <= B && small.takes === 0 && small.songIds.length === 0 && small.store.songs.a.takes.length === 1
        && stuck.json.length > 100 && stuck.takes === 0 && stuck.store.songs.a.takes.length === 1;
      return {
        ok,
        detail: `${before.length} -> ${fit.json.length} chars of ${B}; ${fit.takes} takes from ${fit.songIds.length} songs (counted ${lostTakes} from ${lost.length}); exact ${exact.takes}, one char less ${tighter.takes}; `
          + `oldest keeps ${out[oldest].takes.map((t) => t.id).join()}, fresh ${out[second].takes.map((t) => t.id).join()}, newest ${out[newest].takes.length}`,
      };
    });
    checkTry("songs: fitSongsBudget returns the input's own serialization when nothing is evicted", () => {
      // Over budget with only a protected take left: nothing can go, and a
      // second stringify of an identical store was paid on every save.
      const store = { v: 1, songs: { a: doc('a', { takes: [mkTake(EVENTS, 'k')], activeTakeId: 'k' }) } };
      const stuck = S.fitSongsBudget(store, { activeOf: ['a'], fresh: [] }, 100);
      return {
        ok: stuck.takes === 0 && stuck.store === store && stuck.json === JSON.stringify(store) && stuck.json.length > 100,
        detail: `${stuck.takes} evicted, same store ${stuck.store === store}`,
      };
    });
  }
}

// ── Take editing ─────────
// The timeline's every edit goes through takeEdit. The failures are silent: a
// drag that snaps to the wrong beat, a resize that leaves a hold shorter than
// a frame, an AI block that stays "AI" after a person moved it, a grid copy
// that has drifted from songs.trackBeat.
console.log('Take editing');
{
  const T = takeEdit;
  const G = { bpm: 120, beatPhaseMs: 0 };
  const cue = (lane) => ({ padId: null, name: lane, color: '#ffffff', target: { kind: 'lane', lane },
    look: { pat: 'fixture', pal: 'song', lvl: 1, content: 'fixture', speed: 1 } });
  const ev = (span, tMs, kind, lane, by = 'human') => ({ span, tMs, beat: tMs / 500, kind, by, cue: cue(lane) });
  const hold = (span, startMs, endMs, by = 'human') => ({ span, lane: 'lasers', startMs, endMs, shot: false, by, cue: cue('lasers') });
  const shot = (span, t, by = 'human') => ({ span, lane: 'co2', startMs: t, endMs: t, shot: true, by, cue: cue('co2') });
  const DUR = 10000;
  const ids = ['screens', 'lasers', 'beams', 'tubes', 'strobes', 'co2', 'flame', 'spark'];
  const only = (bs, span) => bs.find((b) => b.span === span);

  check('takeEdit: constants', T.TIMELINE_UNDO_LIMIT === 50 && T.MIN_BLOCK_MS === 50);
  check('takeEdit: clock text',
    T.formatClock(83456) === '01:23.456' && T.formatClock(0) === '00:00.000'
    && T.parseClock('01:23.456') === 83456 && T.parseClock('1:23.4') === 83400
    && T.parseClock('x') === null && T.parseClock('1:75.000') === null
    && T.parseClock('1:23') === 83000 && T.parseClock('1:23.45') === 83450 && T.parseClock('1:23.4567') === null && T.parseClock('') === null,
    `${T.formatClock(83456)} ${T.parseClock('1:23.4')}`);
  {
    const g = { bpm: 120, beatPhaseMs: 250 };
    check('takeEdit: bar.beat at 120 BPM',
      T.formatBarBeat(0, G) === '1.1' && T.formatBarBeat(500, G) === '1.2' && T.formatBarBeat(2000, G) === '2.1'
      && T.parseBarBeat('2.1', G) === 2000 && T.formatBarBeat(250, g) === '1.1'
      && T.parseBarBeat('1.5', G) === null && T.parseBarBeat('0.1', G) === null && T.parseBarBeat('x', G) === null,
      `${T.formatBarBeat(500, G)} ${T.formatBarBeat(2000, G)} ${T.parseBarBeat('2.1', G)}`);
  }
  check('takeEdit: snap at 120 BPM, phase 0',
    T.snapMs(740, 'beat', G) === 500 && T.snapMs(760, 'beat', G) === 1000
    && T.snapMs(2900, 'bar', G) === 2000 && T.snapMs(3100, 'bar', G) === 4000
    && T.snapMs(740, 'off', G) === 740 && T.snapMs(740, 'beat', null) === 740);
  {
    const m = T.moveBlock([hold('a', 1000, 3000)], 'a', 740, 'beat', G, DUR)[0];
    const past = T.moveBlock([hold('a', 1000, 3000)], 'a', 99999, 'off', null, DUR)[0];
    const before = T.moveBlock([hold('a', 1000, 3000)], 'a', -99999, 'off', null, DUR)[0];
    const s = T.moveBlock([shot('s', 9900)], 's', 500, 'off', null, DUR)[0];
    check('takeEdit: move', m.startMs === 1500 && m.endMs === 3500
      && past.startMs === 8000 && past.endMs === DUR && before.startMs === 0 && before.endMs === 2000
      && s.startMs === DUR && s.endMs === DUR, `${m.startMs},${m.endMs} ${past.startMs},${past.endMs}`);
  }
  {
    const base = [hold('a', 1000, 3000)];
    const e = T.resizeBlock(base, 'a', 'end', 2240, 'beat', G, DUR)[0];
    const back = T.resizeBlock(base, 'a', 'end', 200, 'off', null, DUR)[0];
    const s0 = T.resizeBlock(base, 'a', 'start', 5000, 'off', null, DUR)[0];
    const long = T.resizeBlock(base, 'a', 'end', 99999, 'off', null, DUR)[0];
    const sh = [shot('s', 500)];
    const rs = T.resizeBlock(sh, 's', 'end', 900, 'off', null, DUR);
    check('takeEdit: resize', e.endMs === 2000 && e.startMs === 1000
      && back.endMs === 1000 + T.MIN_BLOCK_MS && s0.startMs === 3000 - T.MIN_BLOCK_MS && s0.endMs === 3000
      && long.endMs === DUR && rs[0] === sh[0] && rs !== sh, `${e.endMs} ${back.endMs} ${s0.startMs}`);
  }
  {
    const norm = songs.normalizeEvents([
      ev('t', 1000, 'on', 'lasers'), ev('t', 3000, 'off', 'lasers'), ev('s', 2000, 'shot', 'co2', 'ai'),
      ev('u', 2500, 'on', 'beams'), ev('u', 6000, 'off', 'beams'),
    ], DUR, ids);
    const bs = T.takeBlocks(norm);
    check('takeEdit: blocks round-trip', isDeepStrictEqual(T.blocksToEvents(bs, null), norm)
      && bs.map((b) => b.span).join() === 't,s,u' && bs[1].shot && bs[1].endMs === bs[1].startMs && bs[1].by === 'ai' && bs[2].lane === 'beams',
      bs.map((b) => b.span).join());
    const g = { bpm: 120, beatPhaseMs: 250 };
    const withGrid = T.blocksToEvents(bs, g);
    check('takeEdit: blocksToEvents takes the beat from the grid', withGrid.every((e) => e.beat === (e.tMs - 250) * 120 / 60000));
  }
  {
    const bs = [hold('a', 1000, 3000, 'ai'), hold('b', 4000, 5000, 'ai'), shot('s', 6000, 'ai'), hold('c', 7000, 8000, 'ai')];
    const moved = T.moveBlock(bs, 'a', 100, 'off', null, DUR);
    const sized = T.resizeBlock(bs, 'b', 'end', 5500, 'off', null, DUR);
    const timed = T.setBlockTime(bs, 's', 6500, null, DUR);
    check('takeEdit: editing an AI block makes it yours',
      only(moved, 'a').by === 'human' && only(sized, 'b').by === 'human' && only(timed, 's').by === 'human'
      && only(moved, 'b').by === 'ai' && bs[0].by === 'ai' && only(moved, 'a') !== bs[0] && moved !== bs);
  }
  {
    const bs = [hold('a', 1000, 3000)];
    const keep = T.setBlockTime(bs, 'a', 2000, null, DUR)[0];
    const len = T.setBlockTime(bs, 'a', 2000, 500, DUR)[0];
    const out = T.setBlockTime(bs, 'a', 99999, null, DUR)[0];
    const neg = T.setBlockTime(bs, 'a', -5, 500, DUR)[0];
    const sh = T.setBlockTime([shot('s', 100)], 's', 700, 400, DUR)[0];
    const added = T.addBlock(bs, hold('z', 500, 800));
    const del = T.deleteBlock(added, 'a');
    check('takeEdit: setBlockTime, addBlock, deleteBlock',
      keep.startMs === 2000 && keep.endMs === 4000 && len.endMs === 2500 && out.endMs === DUR && out.startMs === DUR - 2000
      && neg.startMs === 0 && neg.endMs === 500 && sh.startMs === 700 && sh.endMs === 700
      && added.map((b) => b.span).join() === 'z,a' && bs.length === 1 && del.map((b) => b.span).join() === 'z');
  }
  {
    // The Inspector's length field hands setBlockTime whatever was typed: a 0
    // made a zero-length hold, which reads as a shot on the timeline.
    const bs = [hold('a', 1000, 3000)];
    const len = (b) => b.endMs - b.startMs;
    const zero = T.setBlockTime(bs, 'a', 1000, 0, DUR)[0];
    const neg = T.setBlockTime(bs, 'a', 1000, -40, DUR)[0];
    const tiny = T.setBlockTime(bs, 'a', 1000, 10, DUR)[0];
    const atEnd = T.setBlockTime(bs, 'a', DUR, 0, DUR)[0];
    const sh = T.setBlockTime([shot('s', 100)], 's', 700, 0, DUR)[0];
    check('takeEdit: a typed length never goes under MIN_BLOCK_MS',
      len(zero) === T.MIN_BLOCK_MS && len(neg) === T.MIN_BLOCK_MS && len(tiny) === T.MIN_BLOCK_MS
      && atEnd.endMs === DUR && len(atEnd) === T.MIN_BLOCK_MS && !zero.shot && sh.startMs === 700 && sh.endMs === 700,
      `${len(zero)} ${len(neg)} ${len(tiny)} ${atEnd.startMs},${atEnd.endMs}`);
  }
  {
    let st = [];
    for (let i = 0; i < 60; i++) st = T.pushUndo(st, i);
    const before = [1, 2];
    const after = T.pushUndo(before, 3);
    check('takeEdit: undo keeps 50', st.length === 50 && st[0] === 10 && st[49] === 59 && after !== before && before.length === 2, `${st.length} ${st[0]}`);
  }
  {
    // Copy rule: the grid formula is written in takeEdit as well as songs.
    const g = { bpm: 120, beatPhaseMs: 250 };
    const n = Math.floor(songs.trackBeat(12345, 120, 250));
    const want = `${Math.floor(n / 4) + 1}.${(n % 4) + 1}`;
    const bpmCases = [[0, 100, 0], [12345, 120, 250], [987654, 173.2, 431.7], [5000, 128.5, 12.25]];
    check('takeEdit: its grid agrees with songs.trackBeat', T.formatBarBeat(12345, g) === want
      && bpmCases.every(([t, bpm, ph]) => T.blocksToEvents([shot('s', t)], { bpm, beatPhaseMs: ph })[0].beat === songs.trackBeat(t, bpm, ph)),
      `${T.formatBarBeat(12345, g)} vs ${want}`);
  }
}

// ── Song map and the AI bake ─────────
// The learner keeps a song's tempo, beat phase and sections while it plays;
// the bake turns the AI director's show for the song into a take a person can
// edit. Every failure here is silent: a grid half a beat out, a seek that
// invents a section, a second drop baked as the first, a baked build whose
// strobe ramp went flat, or a baked take whose strobes break the 3-a-second cap.
console.log('Song map and the AI bake');
{
  const SM = songMap;
  const BPM = 124, PH = 180, BEAT_MS = 60000 / BPM, FRAME_MS = 1000 / 60;
  // The song in its own beats, as the section detector would report it.
  const MAP = [[0, 'intro'], [32, 'groove'], [64, 'build'], [96, 'drop'], [160, 'break'], [192, 'drop']];
  const END_BEAT = 224;
  const trueMs = (b) => songs.beatMs(b, BPM, PH);
  const secAt = (tb) => { let s = MAP[0]; for (const x of MAP) if (tb >= x[0]) s = x; return s; };
  const TRACK = (toMs = 0) => ({ kind: 'track', prevId: null, prevEnded: false, toMs });
  const circ = (a, b, p) => { const d = (((a - b) % p) + p) % p; return Math.min(d, p - d); };
  /**
   * Plays the song from `fromMs` to `toMs` at 60 fps, `jumps` on the first
   * frame. The clock's beat is the song's plus `offset` (the clock counts from
   * wherever it started), with up to ±`noise` beats of jitter. `section(tb)`
   * is what the detector says at song beat tb: [start in song beats, id].
   * Returns the next frame's wall clock.
   */
  const play = (st, { fromMs, toMs, tS0 = 0, offset = 0, ph = PH, jumps = [], section = secAt, noise = 0, locked = () => true, clockBpm = () => BPM, seed = 11 }) => {
    const rand = rng(seed), n = Math.max(1, Math.round((toMs - fromMs) / FRAME_MS));
    for (let k = 0; k <= n; k++) {
      const ms = fromMs + (toMs - fromMs) * k / n, tb = songs.trackBeat(ms, BPM, ph), [sb, id] = section(tb);
      SM.stepSongMap(st, {
        tS: tS0 + k / 60, trackMs: ms, isPlaying: true, beat: tb + offset + (rand() * 2 - 1) * noise,
        bpm: clockBpm(ms), locked: locked(ms), section: id, startBeat: sb + offset,
      }, k === 0 ? jumps : []);
    }
    return tS0 + (n + 1) / 60;
  };
  const idsOf = (r) => (r ? r.sections.map((x) => x.id).join() : 'null');
  /** The worst distance of each learned section from the song's own boundary at `beats[k]`. */
  const worstMs = (r, beats) => Math.max(...r.sections.map((x, k) => Math.abs(x.tMs - trueMs(beats[k]))));

  // Unlocked, at the clock's 120 default, for the first 60 s: more frames than
  // the locked 48 s after it, so a median that counted them would read 120.
  const learn = (ph) => {
    const st = SM.createSongMap('a');
    play(st, { fromMs: 0, toMs: songs.beatMs(END_BEAT, BPM, ph), ph, jumps: [TRACK(0)], noise: 0.01, locked: (ms) => ms >= 60000, clockBpm: (ms) => (ms >= 60000 ? BPM : 120) });
    return SM.songMapResult(st);
  };
  const r = learn(PH);
  // 480 ms is 4 ms short of a beat at 124: with 5 ms of jitter a tenth of the
  // frames wrap to the start of the beat, and a plain average lands near 430.
  const rWrap = learn(480);
  check('songMap: learns 124 ±0.5 BPM and the phase within 10 ms',
    r !== null && Math.abs(r.bpm - BPM) <= 0.5 && circ(r.beatPhaseMs, PH, BEAT_MS) <= 10
    && rWrap !== null && circ(rWrap.beatPhaseMs, 480, BEAT_MS) <= 10 && rWrap.beatPhaseMs >= 0 && rWrap.beatPhaseMs < BEAT_MS,
    r && rWrap && `${r.bpm} BPM, phase ${r.beatPhaseMs.toFixed(2)} ms; near the wrap ${rWrap.beatPhaseMs.toFixed(2)} ms`);
  check('songMap: section changes land within 17 ms of their true times',
    r !== null && idsOf(r) === 'intro,groove,build,drop,break,drop' && worstMs(r, MAP.map((x) => x[0])) <= 17
    && r.fromMs === 0 && Math.abs(r.toMs - trueMs(END_BEAT)) < 1e-6,
    r && `${idsOf(r)}, worst ${worstMs(r, MAP.map((x) => x[0])).toFixed(2)} ms, heard ${r.fromMs}..${r.toMs.toFixed(1)}`);

  {
    const st = SM.createSongMap('a');
    play(st, { fromMs: 0, toMs: trueMs(END_BEAT), jumps: [TRACK(0)], locked: () => false });
    const none = SM.songMapResult(st);
    // MIN_LOCKED_S counts locked frames in total: 7.88 s of them is not enough, 8.08 s is.
    const lockedFor = (ms) => {
      const s2 = SM.createSongMap('a');
      play(s2, { fromMs: 0, toMs: trueMs(END_BEAT), jumps: [TRACK(0)], locked: (t) => t < ms });
      return SM.songMapResult(s2)?.bpm;
    };
    const short = lockedFor(7900), enough = lockedFor(8100);
    check('songMap: an unlocked clock learns no bpm',
      none !== null && none.bpm === null && none.beatPhaseMs === null && idsOf(none) === 'intro,groove,build,drop,break,drop'
      && SM.MIN_LOCKED_S === 8 && short === null && enough === BPM,
      none && `bpm ${none.bpm}, ${idsOf(none)}; locked 7.9 s ${short}, 8.1 s ${enough}`);
  }

  {
    // Forward: heard to beat 100 (the first drop), then a seek to 120. The
    // clock runs on through a seek, so its beat goes on from 100; the
    // detector starts over, saying intro from the bar it came in on until the
    // song's next boundary. Back: the same, seeking to 40, over a build and a
    // drop already heard. Opened mid-song: the first jump is a track jump to 60 s.
    const seekRun = (toB, nextB) => {
      const st = SM.createSongMap('a');
      const tS = play(st, { fromMs: 0, toMs: trueMs(100), jumps: [TRACK(0)] });
      const offset = 100 - toB;
      const bar = Math.floor((toB + offset) / 4) * 4 - offset;
      play(st, {
        fromMs: trueMs(toB), toMs: trueMs(END_BEAT), tS0: tS, offset, jumps: [{ kind: 'seek', fromMs: trueMs(100), toMs: trueMs(toB) }],
        section: (tb) => (tb < nextB ? [bar, 'intro'] : secAt(tb)),
      });
      return SM.songMapResult(st);
    };
    const fwd = seekRun(120, 160), back = seekRun(40, 64);
    const st = SM.createSongMap('a');
    const midB = songs.trackBeat(60000, BPM, PH), midBar = Math.floor(midB / 4) * 4;
    play(st, { fromMs: 60000, toMs: trueMs(END_BEAT), jumps: [TRACK(60000)], section: (tb) => (tb < 160 ? [midBar, 'intro'] : secAt(tb)) });
    const mid = SM.songMapResult(st);
    const all = MAP.map((x) => x[0]);
    check('songMap: a seek invents no section',
      idsOf(fwd) === 'intro,groove,build,drop,break,drop' && worstMs(fwd, all) <= 17
      && idsOf(back) === 'intro,groove,build,drop,break,drop' && worstMs(back, all) <= 17
      && idsOf(mid) === 'break,drop' && worstMs(mid, [160, 192]) <= 17,
      `forward ${idsOf(fwd)} | back ${idsOf(back)} | opened mid-song ${idsOf(mid)}`);
  }

  {
    // 6 s heard, 10 s paused at 6 s while the clock runs on and the detector
    // moves to a break, then 1.5 s more. Locked throughout: 7.5 s of it heard.
    const st = SM.createSongMap('a');
    let tS = play(st, { fromMs: 0, toMs: 6000, jumps: [TRACK(0)] });
    const b0 = songs.trackBeat(6000, BPM, PH), breakAt = Math.ceil(b0 / 4) * 4 + 8;
    for (let k = 0; k < 600; k++, tS += 1 / 60) {
      const beat = b0 + (k + 1) / 60 * BPM / 60;
      SM.stepSongMap(st, { tS, trackMs: 6000, isPlaying: false, beat, bpm: BPM, locked: true, section: beat >= breakAt ? 'break' : 'intro', startBeat: beat >= breakAt ? breakAt : 0 }, []);
    }
    const offset = 10 * BPM / 60;
    play(st, { fromMs: 6000, toMs: 7500, tS0: tS, offset, section: () => [breakAt - offset, 'break'] });
    const p = SM.songMapResult(st);
    check('songMap: paused time adds nothing',
      // Heard before and after the pause, end to end: one stretch, not two.
      p !== null && p.bpm === null && idsOf(p) === 'intro' && p.fromMs === 0 && p.toMs === 7500 && isDeepStrictEqual(p.heard, [{ fromMs: 0, toMs: 7500 }]),
      p && `bpm ${p.bpm}, ${idsOf(p)}, heard ${p.fromMs}..${p.toMs}`);
  }

  {
    const before = SM.createSongMap('a');
    play(before, { fromMs: 0, toMs: 20000 });
    const idle = SM.createSongMap('a');
    play(idle, { fromMs: 0, toMs: 20000, jumps: [TRACK(0)], section: () => [0, 'idle'] });
    check('songMap: nothing counts before a track jump, or while idle',
      SM.songMapResult(before) === null && SM.songMapResult(idle) === null);
  }

  {
    const doc = {
      v: 1, trackId: 'a', title: 'T', artist: 'A', durationMs: 200000, bpm: 120, beatPhaseMs: 40,
      sections: [{ tMs: 0, id: 'intro' }, { tMs: 10000, id: 'groove' }, { tMs: 20000, id: 'build' }, { tMs: 30000, id: 'drop' }, { tMs: 40000, id: 'break' }],
      takes: [], activeTakeId: null, playedAt: 1,
    };
    const was = structuredClone(doc);
    const m = SM.mergeSongMap(doc, { bpm: 124, beatPhaseMs: 180, sections: [{ tMs: 31000, id: 'drop' }, { tMs: 22000, id: 'build' }], heard: [{ fromMs: 15000, toMs: 35000 }], fromMs: 15000, toMs: 35000 });
    const k = SM.mergeSongMap(doc, { bpm: null, beatPhaseMs: null, sections: [{ tMs: 52000, id: 'drop' }], heard: [{ fromMs: 50000, toMs: 60000 }], fromMs: 50000, toMs: 60000 });
    const txt = (d) => d.sections.map((x) => `${x.id}@${x.tMs}`).join();
    check('songMap: merge replaces only the heard range',
      txt(m) === 'intro@0,groove@10000,build@22000,drop@31000,break@40000' && m.bpm === 124 && m.beatPhaseMs === 180
      && txt(k) === 'intro@0,groove@10000,build@20000,drop@30000,break@40000,drop@52000' && k.bpm === 120 && k.beatPhaseMs === 40
      && isDeepStrictEqual(doc, was) && m.takes === doc.takes,
      `${txt(m)} | ${txt(k)}`);
  }

  {
    // Played whole once and saved. This time: 0-30 s, a seek to 150 s, and on
    // to 180 s. Nothing between 30 and 150 s was heard, so what was saved
    // there stays; one range from 0 to 180 s would have erased all of it.
    const saved = {
      v: 1, trackId: 'a', title: 'T', artist: 'A', durationMs: 200000, bpm: BPM, beatPhaseMs: PH,
      sections: [{ tMs: 0, id: 'intro' }, { tMs: 40000, id: 'groove' }, { tMs: 90000, id: 'build' }, { tMs: 140000, id: 'drop' }],
      takes: [], activeTakeId: null, playedAt: 1,
    };
    const st = SM.createSongMap('a');
    const tS = play(st, { fromMs: 0, toMs: 30000, jumps: [TRACK(0)] });
    const b30 = songs.trackBeat(30000, BPM, PH), b150 = songs.trackBeat(150000, BPM, PH);
    const offset = Math.round(b30 - b150), bar = Math.floor((b150 + offset) / 4) * 4 - offset;
    // After the seek the detector starts over at intro, then hears a break at beat 330 (about 159.9 s).
    play(st, {
      fromMs: 150000, toMs: 180000, tS0: tS, offset, jumps: [{ kind: 'seek', fromMs: 30000, toMs: 150000 }],
      section: (tb) => (tb < 330 ? [bar, 'intro'] : [330, 'break']),
    });
    const r = SM.songMapResult(st);
    const heard = r?.heard ?? [];
    const m = r ? SM.mergeSongMap(saved, r) : saved;
    const inHeard = (x) => heard.some((h) => x.tMs >= h.fromMs && x.tMs <= h.toMs);
    const has = (tMs, id) => m.sections.some((x) => x.tMs === tMs && x.id === id);
    const txt = (list) => list.map((x) => `${x.id}@${Math.round(x.tMs)}`).join();
    check('songMap: a forward seek keeps saved sections in the skipped stretch',
      r !== null && isDeepStrictEqual(heard, [{ fromMs: 0, toMs: 30000 }, { fromMs: 150000, toMs: 180000 }]) && r.fromMs === 0 && r.toMs === 180000
      && has(40000, 'groove') && has(90000, 'build') && has(140000, 'drop') && !has(0, 'intro')
      // The learner heard a section in each stretch, and inside them the merged doc has the learner's and nothing else.
      && r.sections.some((x) => x.tMs < 30000) && r.sections.some((x) => x.tMs > 150000)
      && isDeepStrictEqual(m.sections.filter(inHeard), r.sections)
      && m.sections.every((x, k) => k === 0 || m.sections[k - 1].tMs <= x.tMs),
      `heard ${heard.map((h) => `${h.fromMs}..${h.toMs}`).join(' + ') || 'none'}; merged ${txt(m.sections)}`);
  }

  // ── Bake ─────────
  const AI = {
    sectionCues, cueToLook,
    hitLanes: new Set(LANES.filter((l) => l.hit).map((l) => l.id)),
    co2CooldownBeats: director.CO2_COOLDOWN_BEATS,
    laneNames: Object.fromEntries(LANES.map((l) => [l.id, l.name])),
    laneColors: perform.LANE_COLORS,
  };
  const mkDoc = (o = {}) => ({
    v: 1, trackId: 'a', title: 'T', artist: 'A', durationMs: trueMs(END_BEAT), bpm: BPM, beatPhaseMs: PH,
    sections: MAP.map(([b, id]) => ({ tMs: trueMs(b), id })), takes: [], activeTakeId: null, playedAt: 1, ...o,
  });
  const IDS = { takeId: 't9', nowMs: 1234 };
  const doc = mkDoc();
  const take = SM.bakeAiTake(doc, AI, IDS);
  const evs = take ? take.events : [];
  const offOf = (t) => new Map(t.events.filter((e) => e.kind === 'off').map((e) => [e.span, e]));

  {
    // What the director would cue for each section, worked out here from
    // sectionCues itself, with the grid from songs.beatMs: that pins
    // songMap.ts's own copy of the grid formula as well.
    const want = [];
    const nDrops = doc.sections.filter((x) => x.id === 'drop').length;
    let drops = 0, lastCo2 = null;
    doc.sections.forEach((x, k) => {
      const endMs = k + 1 < doc.sections.length ? doc.sections[k + 1].tMs : doc.durationMs;
      const s = songs.trackBeat(x.tMs, BPM, PH), e = songs.trackBeat(endMs, BPM, PH);
      for (const c of sectionCues(x.id, s, e, drops, x.id === 'drop' && drops === nDrops - 1)) {
        if (c.lane === 'co2') {
          if (lastCo2 !== null && c.s - lastCo2 < director.CO2_COOLDOWN_BEATS) continue;
          lastCo2 = c.s;
        }
        if (AI.hitLanes.has(c.lane) && c.fire === 'once') want.push([c.lane, 'shot', songs.beatMs(c.s, BPM, PH)]);
        else want.push([c.lane, 'on', songs.beatMs(c.s, BPM, PH)], [c.lane, 'off', songs.beatMs(c.e, BPM, PH)]);
      }
      if (x.id === 'drop') drops++;
    });
    const got = evs.map((e) => [e.cue.target.lane, e.kind, e.tMs]);
    const order = (a, b) => a[2] - b[2] || a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]);
    want.sort(order);
    got.sort(order);
    const worst = got.length === want.length ? Math.max(...got.map((g, k) => (g[0] === want[k][0] && g[1] === want[k][1] ? Math.abs(g[2] - want[k][2]) : Infinity))) : Infinity;
    // The first drop is the director's drop 0 (flames, the song's palette); the second, drop 1 (sparks, its alternate).
    const startsAt = (lane, b) => evs.some((e) => e.cue.target.lane === lane && e.kind === 'on' && Math.abs(e.tMs - trueMs(b)) <= 1);
    const screenPal = (b) => evs.find((e) => e.cue.target.lane === 'screens' && e.kind === 'on' && Math.abs(e.tMs - trueMs(b)) <= 1)?.cue.look.pal;
    check("bake: on and off times equal sectionCues' beats in ms, within 1 ms",
      take !== null && want.length > 0 && worst <= 1
      && startsAt('flame', 96) && !startsAt('spark', 96) && startsAt('spark', 192) && !startsAt('flame', 192)
      && screenPal(96) === 'song' && screenPal(192) === 'songAlt',
      `${got.length} events, ${want.length} expected, worst ${worst} ms`);
  }

  {
    const norm = songs.normalizeEvents(evs, doc.durationMs, LANES.map((l) => l.id));
    const key = (e) => `${e.span}:${e.kind}`;
    const bySpan = (list) => [...list].sort((a, b) => key(a).localeCompare(key(b)));
    check("bake: every event is by 'ai' and the take's source is 'ai'",
      take !== null && evs.length > 0
      && evs.every((e) => e.by === 'ai' && e.cue.padId === null && e.cue.target.kind === 'lane' && e.span.startsWith('ai-t9-')
        && e.cue.color === perform.LANE_COLORS[e.cue.target.lane] && Math.abs(e.beat - songs.trackBeat(e.tMs, BPM, PH)) < 1e-9)
      && evs.every((e, k) => k === 0 || evs[k - 1].tMs <= e.tMs)
      && take.source === 'ai' && songs.takeSource(evs) === 'ai' && take.name === 'AI show' && take.id === 't9'
      && take.createdAt === 1234 && take.durationMs === doc.durationMs
      // Storage keeps all of it: a baked take that sanitize trims would change after a reload.
      && isDeepStrictEqual(bySpan(norm), bySpan(evs)),
      take && `${evs.length} events, source ${take.source}, ${norm.length} after normalize`);
  }

  {
    const dirCue = sectionCues('build', 64, 96, 0, false).find((c) => c.lane === 'strobes');
    const on = evs.find((e) => e.cue.target.lane === 'strobes' && e.kind === 'on' && Math.abs(e.tMs - trueMs(80)) <= 1);
    const off = on && offOf(take).get(on.span);
    const back = on && lookToCue('strobes', on.cue.look, dirCue.s, dirCue.e, false, dirCue.id);
    const strip = ({ id, speed, ...c }) => c;
    check('bake: a baked build keeps the strobe ramp',
      dirCue.rate === 'ramp' && on !== undefined && on.cue.look.pat === 'ramp' && back.rate === 'ramp'
      && isDeepStrictEqual(strip(back), strip(dirCue)) && Math.abs(off.tMs - trueMs(96)) <= 1,
      on ? `pat ${on.cue.look.pat}, rate ${back.rate}` : 'no strobes span at beat 80');
  }

  {
    // Drops at 0, 16, 40 and 72: the one at 16 is inside the cooldown, and 40 is
    // measured from 0 (the last let through), not from 16, so it fires.
    const d = mkDoc({
      durationMs: trueMs(96),
      sections: [[0, 'drop'], [8, 'break'], [16, 'drop'], [24, 'break'], [40, 'drop'], [56, 'break'], [72, 'drop'], [80, 'break']].map(([b, id]) => ({ tMs: trueMs(b), id })),
    });
    const t = SM.bakeAiTake(d, AI, IDS);
    const co2 = t ? t.events.filter((e) => e.cue.target.lane === 'co2') : [];
    const beats = co2.map((e) => Math.round(e.beat));
    check('bake: CO2 shots are at least 32 beats apart',
      beats.join() === '0,40,72' && co2.every((e) => e.kind === 'shot') && co2.every((e, k) => k === 0 || e.beat - co2[k - 1].beat >= 32 - 1e-9),
      `CO2 at beats ${beats.join()}`);
  }

  {
    // A build from 0 starts before beat 0; the last drop starts a beat before
    // the end, so its 4-beat strobe hit and 2-beat CO2 cue run past it.
    const d = mkDoc({ durationMs: trueMs(100), sections: [{ tMs: 0, id: 'build' }, { tMs: trueMs(99), id: 'drop' }] });
    const t = SM.bakeAiTake(d, AI, IDS);
    const offs = t ? offOf(t) : new Map();
    const hitOn = t && t.events.find((e) => e.cue.target.lane === 'strobes' && e.kind === 'on' && e.cue.look.pat === 'hit');
    check('bake: no event lies outside [0, durationMs]',
      t !== null && t.events.length > 0 && t.events.every((e) => e.tMs >= 0 && e.tMs <= d.durationMs)
      && t.events.filter((e) => e.kind === 'on').every((e) => offs.get(e.span).tMs > e.tMs)
      && hitOn !== undefined && offs.get(hitOn.span).tMs === d.durationMs && t.events.some((e) => e.tMs === 0),
      t && `${t.events.length} events from ${Math.min(...t.events.map((e) => e.tMs))} to ${Math.max(...t.events.map((e) => e.tMs))} of ${d.durationMs}`);
  }

  check('bake: no grid or no sections gives null',
    SM.bakeAiTake(mkDoc({ bpm: null }), AI, IDS) === null && SM.bakeAiTake(mkDoc({ beatPhaseMs: null }), AI, IDS) === null
    && SM.bakeAiTake(mkDoc({ sections: [] }), AI, IDS) === null);

  {
    // A take's spans as the mixer gets them on replay, at 174 BPM: the build's
    // strobe ramp runs into the drop's strobe hit. Every lane is the person's
    // (You), so the strobes on the frame are the take's alone.
    const B = 174, P = 100, at = (b) => songs.beatMs(b, B, P);
    const d = mkDoc({ bpm: B, beatPhaseMs: P, durationMs: at(160), sections: [[0, 'groove'], [32, 'build'], [64, 'drop'], [128, 'break']].map(([b, id]) => ({ tMs: at(b), id })) });
    const t = SM.bakeAiTake(d, AI, IDS);
    const offs = t ? offOf(t) : new Map();
    const cues = (t ? t.events : []).filter((e) => e.kind !== 'off').map((e) => {
      const startBeat = songs.trackBeat(e.tMs, B, P);
      return {
        key: e.span, source: 'take', padId: null, lane: e.cue.target.lane, itemIds: null, look: e.cue.look, shot: e.kind === 'shot',
        startBeat, endBeat: e.kind === 'shot' ? startBeat + SHOT_BEATS : songs.trackBeat(offs.get(e.span).tMs, B, P),
      };
    });
    const bakedStrobes = (fullStrobe) => {
      const HZ = 240, m = createMixer(mixDeps), ai = resolveLanes([], 0, B, false), toggles = { ...TOGGLES, fullStrobe };
      const series = new Map([['max', []], ['blinder', []], ['any', []]]);
      let f, prevBlind = 0, prevMax = 0;
      // The build and the drop's first 16 beats.
      const t0 = at(32) / 1000, n1 = Math.round((at(80) - at(32)) / 1000 * HZ);
      for (let n = 0; n <= n1; n++) {
        const tS = t0 + n / HZ, beat = songs.trackBeat(tS * 1000, B, P);
        const r = stepMixer(m, { tS, beat, bpm: B, ai, cues, modes: modesOf('you'), fullStrobe });
        f = computeFixtures(festival, { tS, beat, bpm: B, features: FEAT, lanes: r.lanes, overrides: r.overrides, palette: NEON, toggles }, f);
        let max = 0, blind = 0;
        for (const s of f.fixtures) {
          if (s.kind === 'strobe') for (const u of s.units) max = Math.max(max, u.dimmer);
          if (s.kind === 'blinder') for (const u of s.units) blind = Math.max(blind, u.dimmer);
        }
        series.get('max').push(max);
        const jump = blind - prevBlind >= 0.3 ? 1 : 0;
        series.get('blinder').push(jump);
        series.get('any').push(jump || (prevMax < 0.5 && max >= 0.5) ? 1 : 0);
        prevBlind = blind;
        prevMax = max;
      }
      return { worst: edgeStats(series, HZ).worst, flashes: edgeStats(new Map([['max', series.get('max')]]), HZ).fewest };
    };
    const capped = bakedStrobes(false), full = bakedStrobes(true);
    // Full-speed strobes is the control: the same take must exceed 3, or this measured nothing.
    check('bake: replayed through the mixer at 174 BPM, strobes stay at most 3 a second',
      t !== null && capped.worst <= 3 && capped.flashes >= 10 && full.worst > 3,
      `worst ${capped.worst}/s over ${capped.flashes} strobe flashes; ${full.worst}/s with Full-speed strobes`);
  }
}

// ── Sound: the acoustic model ─────────
// What the Sound tab will draw: a listener's level per band, who arrives
// first, the image, clarity and the delay-tower notes (D17). Every failure
// here is silent by construction: a sign slip in the yaw, a coverage term off
// by a factor of two, or subs summed in power instead of pressure all draw a
// plausible heatmap and a confident note. So each case puts its sources where
// the answer is known in closed form. The model is visual only: nothing here
// touches the app's real audio.
console.log('Sound');
{
  const { soundSources } = fixtures;
  const { hearAt, alignedDelayMs, alignDelays, heatmap, BANDS, MS_PER_M, EAR_HEIGHT_M } = acoustics;
  const EAR = 1.7;
  const AHEAD = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };
  // Hand-placed items at ear height, level and facing +z (one box, no delay)
  // unless a case says otherwise, resolved through soundSources as the Sound
  // tab will resolve them.
  const ON_AXIS = {
    speaker: { count: 1, aim: 0, coverage: 90, levelDb: 0, delayMs: 0 },
    sub: { count: 1, levelDb: 0, delayMs: 0, invert: false },
    delaytower: { aim: 0, coverage: 70, levelDb: -3, delayMs: 0 },
  };
  const place = (items) => ({
    ...festival, id: 'sound',
    items: items.map((o, i) => ({ id: `${o.kind}-${i + 1}`, name: o.kind === 'delaytower' ? 'Delay tower' : o.kind, x: 0, y: EAR, z: 0, yaw: 0, ...ON_AXIS[o.kind], ...o })),
  });
  const hear = (items, x, z) => hearAt(soundSources(place(items)), { x, z, y: EAR });
  const near = (a, b, eps) => Math.abs(a - b) <= eps;
  const f3 = (v) => (Number.isFinite(v) ? v.toFixed(3) : String(v));
  const MAIN = { kind: 'speaker' };
  // The plan's worked example: a main at z 0, a tower 7.2 m out, a listener 10 m behind the tower.
  const TOWER_AT = (delayMs, o = {}) => [MAIN, { kind: 'delaytower', z: 7.2, delayMs, ...o }];
  const towerNotes = (h) => h.notes.filter((n) => n.startsWith('Delay tower'));

  checkTry('acoustics: 2.915 ms per metre', () => {
    const ms = hear([MAIN], 0, 34.3).arrivals[0].ms;
    return { ok: near(MS_PER_M, 2.915, 0.001) && near(ms, 100, 0.01), detail: `${MS_PER_M} ms/m; 34.3 m arrives at ${f3(ms)} ms` };
  });

  checkTry('acoustics: inverse square', () => {
    const a = hear([MAIN], 0, 10).db.mid, b = hear([MAIN], 0, 20).db.mid;
    // A listener with no height stands at ear height.
    const src = soundSources(place([MAIN]));
    const ear = EAR_HEIGHT_M === 1.7 && isDeepStrictEqual(hearAt(src, { x: 0, z: 10 }), hearAt(src, { x: 0, z: 10, y: 1.7 }));
    return { ok: near(a - b, 6.02, 0.01) && ear, detail: `${f3(a - b)} dB; y defaults to ear height: ${ear}` };
  });

  checkTry('acoustics: air absorption on the high band only', () => {
    const a = hear([MAIN], 0, 10).db, b = hear([MAIN], 0, 20).db;
    const drop = Object.fromEntries(BANDS.map((k) => [k, a[k] - b[k]]));
    const ok = BANDS.join() === 'sub,low,mid,high' && near(drop.high, 7.02, 0.01) && ['sub', 'low', 'mid'].every((k) => near(drop[k], 6.02, 0.01));
    return { ok, detail: BANDS.map((k) => `${k} ${f3(drop[k])}`).join(', ') };
  });

  checkTry('acoustics: coverage edge at -6 dB', () => {
    const rad = Math.PI / 180;
    const at = (deg) => hear([MAIN], 10 * Math.sin(deg * rad), 10 * Math.cos(deg * rad)).db.mid;
    const on = at(0), half = on - at(45), full = on - at(90);
    // The turn and the aim are beamWorld's: yaw 90 faces +x, and a box aimed
    // 10° down is on axis for a listener 10° below it (124 dB at 1 m, less the distance).
    const turned = hear([{ kind: 'speaker', yaw: 90 }], 10, 0).db.mid;
    const down = hear([{ kind: 'speaker', y: EAR + 10 * Math.tan(10 * rad), aim: -10 }], 0, 10).db.mid;
    const downWant = 124 - 20 * Math.log10(10 / Math.cos(10 * rad));
    const ok = near(half, 6, 0.05) && near(full, 24, 0.05) && near(turned, on, 1e-9) && near(down, downWant, 1e-9);
    return { ok, detail: `half ${f3(half)} dB, full ${f3(full)} dB; yaw 90 at +x ${f3(turned)} vs ${f3(on)}; aimed down ${f3(down)} vs ${f3(downWant)}` };
  });

  checkTry('acoustics: subs are omnidirectional', () => {
    const ring = [[0, 10], [10, 0], [0, -10], [-10, 0]].map(([x, z]) => hear([{ kind: 'sub' }], x, z).db);
    const unitOmni = ring.every((db) => BANDS.every((k) => near(db[k], ring[0][k], 1e-9)));
    // A box's own sub band is omnidirectional too; its mid, 90° off axis, is the control.
    const front = hear([MAIN], 0, 10).db, side = hear([MAIN], 10, 0).db;
    const ok = unitOmni && near(front.sub, side.sub, 1e-9) && front.mid - side.mid > 20;
    return { ok, detail: `sub unit round a ring: ${ring.map((db) => f3(db.sub)).join(' ')}; a box's sub ${f3(front.sub)} vs ${f3(side.sub)}, mid ${f3(front.mid)} vs ${f3(side.mid)}` };
  });

  checkTry('acoustics: uncorrelated sources add in power', () => {
    const one = hear([{ kind: 'speaker', x: -5 }], 0, 10).db.mid;
    const two = hear([{ kind: 'speaker', x: -5 }, { kind: 'speaker', x: 5 }], 0, 10).db.mid;
    return { ok: near(two - one, 3.01, 0.01), detail: `+${f3(two - one)} dB` };
  });

  checkTry('acoustics: subs add coherently', () => {
    const L = { kind: 'sub', x: -3 }, R = { kind: 'sub', x: 3 };
    const one = hear([L], 0, 10).db.sub, pair = hear([L, R], 0, 10).db.sub;
    const flipped = hear([L, { ...R, invert: true }], 0, 10).db.sub;
    // Half a 60 Hz period late cancels too: delay is as honest a control as polarity.
    const late = hear([L, { ...R, delayMs: 1000 / 120 }], 0, 10).db.sub;
    const ok = near(pair - one, 6.02, 0.01) && one - flipped > 30 && one - late > 30;
    return { ok, detail: `pair +${f3(pair - one)} dB; one flipped ${f3(flipped - one)} dB; one half a period late ${f3(late - one)} dB` };
  });

  checkTry('acoustics: levelDb and delayMs add exactly', () => {
    const a = hear([MAIN], 3, 12), b = hear([{ kind: 'speaker', levelDb: 3.5, delayMs: 12.5 }], 3, 12);
    const ok = BANDS.every((k) => near(b.db[k] - a.db[k], 3.5, 1e-9)) && near(b.arrivals[0].ms - a.arrivals[0].ms, 12.5, 1e-9);
    return { ok, detail: `${BANDS.map((k) => f3(b.db[k] - a.db[k])).join(' ')} dB; +${f3(b.arrivals[0].ms - a.arrivals[0].ms)} ms` };
  });

  checkTry('acoustics: alignDelays', () => {
    // A second main, farther off, proves the nearest one is used.
    const st = place([MAIN, { kind: 'speaker', z: -30 }, { kind: 'delaytower', z: 40 }]);
    const src = soundSources(st), id = st.items[2].id;
    const ms = alignedDelayMs(src, id), set = alignDelays(st, src).items[2].delayMs;
    // A main that is itself delayed moves the tower with it, or Align would
    // leave the tower early and its note would ask for the value it already has.
    const late = place([{ kind: 'speaker', delayMs: 20 }, { kind: 'delaytower', z: 40 }]);
    const lateMs = alignedDelayMs(soundSources(late), late.items[1].id);
    // Out of the field's reach, a tower lands on the slider's end, not past it.
    const far = place([MAIN, { kind: 'delaytower', z: 120 }]);
    const clamped = alignDelays(far, soundSources(far)).items[1].delayMs;
    const max = FIELDS.delaytower?.find((f) => f.key === 'delayMs')?.max;
    const ok = near(ms, 126.6, 0.1) && set === ms && near(lateMs, 146.6, 0.1) && max === 300 && clamped === max &&
      alignedDelayMs(src, 'nope') === null && alignedDelayMs(soundSources(place([{ kind: 'delaytower', z: 40 }])), 'delaytower-1') === null;
    return { ok, detail: `${ms} ms, set ${set}; behind a 20 ms main ${lateMs}; 120 m out ${clamped} (field max ${max})` };
  });

  checkTry("acoustics: the spec's late-tower note", () => {
    const st = place(TOWER_AT(53)), src = soundSources(st);
    const before = hearAt(src, { x: 0, z: 17.2, y: EAR });
    const fixed = alignDelays(st, src);
    const after = hearAt(soundSources(fixed), { x: 0, z: 17.2, y: EAR });
    const msOf = (h, id) => h.arrivals.find((a) => a.itemId === id).ms;
    const delta = msOf(after, st.items[1].id) - msOf(after, st.items[0].id);
    const want = 'Delay tower arrives 22 ms late: set it to 31 ms.';
    const ok = before.notes.includes(want) && near(delta, 10, 0.1) && towerNotes(after).length === 0;
    return { ok, detail: `before ${JSON.stringify(before.notes)}; aligned to ${fixed.items[1].delayMs} ms, Δ ${f3(delta)} ms; after ${JSON.stringify(after.notes)}` };
  });

  checkTry('acoustics: early tower note', () => {
    const h = hear(TOWER_AT(0), 0, 17.2);
    const want = 'Delay tower arrives 21 ms before the stage, so the sound seems to come from it. Set it to 31 ms.';
    return { ok: h.notes.includes(want), detail: JSON.stringify(h.notes) };
  });

  checkTry('acoustics: image', () => {
    const pair = [{ kind: 'speaker', x: -20 }, { kind: 'speaker', x: 20 }];
    const mid = hear(pair, 0, 10), left = hear(pair, -10, 10), right = hear(pair, 10, 10);
    const side = (h) => h.notes.filter((n) => n.startsWith('You hear mostly'));
    const ok = Math.abs(mid.image) <= 1e-9 && left.image < 0 && right.image > 0 && side(mid).length === 0 &&
      side(left).join() === 'You hear mostly the left speakers here.' && side(right).join() === 'You hear mostly the right speakers here.';
    return { ok, detail: `centre ${mid.image}, 10 m left ${f3(left.image)}, 10 m right ${f3(right.image)}` };
  });

  checkTry('acoustics: clarity', () => {
    const one = hear([MAIN], 0, 10).clarity;
    const two = hear([{ kind: 'speaker', x: -5 }, { kind: 'speaker', x: 5, delayMs: 60 }], 0, 10).clarity;
    // A sub unit a metre away arrives 55 ms before the main, but its mid is
    // 28 dB under: it is masked, so it neither opens the D50 window nor counts
    // as first. Opened by it, the window would shut before the main arrived
    // and read the pit in front of every sub row as mud.
    const pit = hear([MAIN, { kind: 'sub', z: 21 }], 0, 20);
    const ok = near(one, 100, 1e-9) && near(two, 50, 0.5) && near(pit.clarity, 100, 1e-9) && pit.firstId === 'speaker-1' && pit.arrivals[0].itemId === 'sub-2';
    return { ok, detail: `one ${f3(one)}, two 60 ms apart ${f3(two)}; a sub beside the listener: ${f3(pit.clarity)}, first ${pit.firstId}` };
  });

  checkTry('acoustics: an inaudible tower gets no note', () => {
    // The late-tower layout with the tower turned away and turned down: still
    // 32 ms late, but about 40 dB under the main. The audible one is the control.
    const loud = towerNotes(hear(TOWER_AT(53), 0, 17.2));
    const quiet = hear(TOWER_AT(53, { yaw: 180, levelDb: -20 }), 0, 17.2);
    return { ok: loud.length === 1 && towerNotes(quiet).length === 0, detail: `audible: ${loud.length} note(s); turned away: ${JSON.stringify(quiet.notes)}` };
  });

  checkTry('acoustics: festival heatmap', () => {
    const src = soundSources(festival), bad = [], seen = [];
    for (const [mode, cells] of [['level', undefined], ['clarity', undefined], ['level', 16]]) {
      const h = heatmap(festival, src, mode, cells), n = cells ?? 64;
      if (!(h.cols >= 1 && h.rows >= 1 && h.cols <= n && h.rows <= n && h.values.length === h.cols * h.rows)) bad.push(`${mode}/${n}: ${h.cols}x${h.rows}, ${h.values.length} values`);
      if (!h.values.every(Number.isFinite)) bad.push(`${mode}/${n}: a value is not finite`);
      if (!(Number.isFinite(h.x0) && Number.isFinite(h.z0) && h.cellM > 0)) bad.push(`${mode}/${n}: grid ${h.x0} ${h.z0} ${h.cellM}`);
      seen.push(`${mode} ${h.cols}x${h.rows} ${f3(Math.min(...h.values))}..${f3(Math.max(...h.values))}`);
    }
    return { ok: bad.length === 0, detail: bad.join('; ') || seen.join('; ') };
  });

  checkTry("model: the festival's delay towers equal alignDelays(stage, soundSources(stage)) within 0.1 ms", () => {
    const towers = festival.items.filter((i) => i.kind === 'delaytower');
    const aligned = alignDelays(festival, soundSources(festival));
    const pairs = towers.map((t) => [t.delayMs, aligned.items.find((i) => i.id === t.id).delayMs]);
    // The plan's arithmetic, by hand: line array L (-21, 12.5, -15.5) to tower L (-10, 9, 12).
    const path = Math.hypot(-21 + 10, 12.5 - 9, -15.5 - 12), byHand = path * MS_PER_M + 10;
    const ok = towers.length === 2 && pairs.every(([a, b]) => near(a, b, 0.1)) && near(path, 29.82, 0.01) && near(byHand, 96.95, 0.01) && towers.every((t) => t.delayMs === 97);
    return { ok, detail: `${f3(path)} m, ${f3(path * MS_PER_M)} + 10 ms; ${pairs.map(([a, b]) => `${a} vs ${b}`).join(', ')}` };
  });

  checkTry('fixtures: soundSources puts each sub unit where beamWorld puts it', () => {
    const row = festival.items.find((i) => i.kind === 'sub');
    // Turned as well: the festival's row faces straight out, so x alone would pass a row that ignored yaw.
    const turned = { ...row, id: 'sub-turned', x: 4, z: -10, yaw: 30 };
    const bad = [];
    for (const it of [row, turned]) {
      const src = soundSources({ ...festival, items: [it] });
      if (src.length !== it.count) bad.push(`${it.id}: ${src.length} sources for ${it.count} subs`);
      src.forEach((s, u) => {
        const o = beamWorld(it, u, AHEAD).origin;
        if (!(s.kind === 'sub' && s.id === it.id && s.unit === u && near(s.x, o[0], 1e-9) && near(s.y, o[1], 1e-9) && near(s.z, o[2], 1e-9))) bad.push(`${it.id} unit ${u}`);
      });
    }
    const all = soundSources(festival);
    for (const it of festival.items.filter((i) => i.kind === 'speaker')) {
      const s = all.filter((x) => x.id === it.id);
      if (s.length !== 1 || s[0].boxes !== it.count) bad.push(`${it.id}: boxes ${s.map((x) => x.boxes).join()} for count ${it.count}`);
    }
    if (all.length !== 2 + row.count + 2) bad.push(`${all.length} festival sources`);
    return { ok: bad.length === 0, detail: bad.join('; ') || `${all.length} festival sources` };
  });

  // A front fill and a delay tower emit no light: a state for one would shift
  // every fixture after it out of the preview's index walk (draw.ts), as a
  // structure kind's would. Cleaned through sanitizeStage first, so they are
  // really on the stage.
  checkTry('fixtures: sound kinds stay out of the frame', () => {
    const taken = new Set(festival.items.map((i) => i.id));
    const withSound = sanitizeStage(JSON.parse(JSON.stringify({ ...festival, items: [...festival.items, newItem('frontfill', taken), newItem('delaytower', taken)] })));
    const soundIds = new Set(withSound.items.filter((i) => SOUND_KINDS.includes(i.kind)).map((i) => i.id));
    const lightsOnly = { ...festival, items: festival.items.filter((i) => !SOUND_KINDS.includes(i.kind)) };
    const f = frameAt(withSound, { beat: 10 }), n0 = frameAt(lightsOnly, { beat: 10 }).fixtures.length;
    const ok = withSound.items.filter((i) => i.kind === 'frontfill' || i.kind === 'delaytower').length === 4 &&
      f.fixtures.every((s) => !soundIds.has(s.id)) && f.fixtures.length === n0 && !fixtures.isFixture('frontfill') && !fixtures.isFixture('delaytower');
    return { ok, detail: `${soundIds.size} sound items; ${f.fixtures.length} vs ${n0} fixtures` };
  });

  checkTry('model: sound fields, defaults and Add equipment are the plan\'s, and soundSources fills a missing field the same way', () => {
    const want = {
      speaker: { name: 'Line array', x: -14, y: 9, z: -14, yaw: 0, count: 8, tilt: 8, aim: -5, coverage: 90, levelDb: 0, delayMs: 0 },
      sub: { name: 'Subs', x: 0, y: 0, z: -13.6, yaw: 0, count: 6, gap: 1.3, levelDb: 0, delayMs: 0, invert: false },
      frontfill: { name: 'Front fill', x: 0, y: 1.2, z: -13.6, yaw: 0, aim: -10, coverage: 90, levelDb: -6, delayMs: 0 },
      delaytower: { name: 'Delay tower', x: -10, y: 9, z: 12, yaw: 0, aim: -5, coverage: 70, levelDb: -3, delayMs: 0 },
    };
    const AIMED = 'aim Aim up or down -30..15/1°,coverage Coverage 30..120/5°,levelDb Level -20..6/0.5dB,delayMs Delay 0..300/0.1ms';
    const ranges = {
      speaker: 'count Boxes 1..16/1,tilt Curve 0..20/1°,' + AIMED,
      sub: 'count Subs 1..16/1,gap Gap 0.8..3/0.1m,levelDb Level -20..6/0.5dB,delayMs Delay 0..300/0.1ms,invert Flip polarity check',
      frontfill: AIMED,
      delaytower: AIMED,
    };
    const fmt = (k) => (FIELDS[k] ?? []).map((f) => (f.type === 'range' ? `${f.key} ${f.label} ${f.min}..${f.max}/${f.step}${f.unit.trim()}` : `${f.key} ${f.label} ${f.type}`)).join();
    const bad = [];
    for (const k of SOUND_KINDS) {
      if (!isDeepStrictEqual(DEF[k], want[k])) bad.push(`DEF.${k} ${JSON.stringify(DEF[k])}`);
      if (fmt(k) !== ranges[k]) bad.push(`${k}: ${fmt(k)}`);
      // An item that leaves the acoustic fields off is heard as its DEF says.
      const at0 = { id: 'a', name: 'a', x: 0, y: 0, z: 0, yaw: 0 };
      const [bare] = soundSources({ ...festival, items: [{ ...at0, kind: k }] });
      const [full] = soundSources({ ...festival, items: [{ ...newItem(k, new Set()), ...at0, count: 1 }] });
      for (const key of ['aimDeg', 'coverageDeg', 'levelDb', 'delayMs', 'invert', 'boxes']) if (bare?.[key] !== full?.[key]) bad.push(`${k}.${key}: ${bare?.[key]} vs ${full?.[key]}`);
    }
    const sound = (model.ADD_GROUPS.find(([g]) => g === 'Sound')?.[1] ?? []).map(([k, label]) => `${k}:${label}`).join();
    if (sound !== 'speaker:Line array,sub:Subs,frontfill:Front fill,delaytower:Delay tower') bad.push(`Sound offers ${sound}`);
    return { ok: bad.length === 0, detail: bad.join(' | ') };
  });

  // M4: every control has a visible one-line description. Curve most of all:
  // the acoustic model ignores it, beside an Aim that changes what you hear,
  // so with no line a person tunes the one that does nothing.
  checkTry('model: every sound field says what it does, and Curve says it is looks only', () => {
    const bare = SOUND_KINDS.flatMap((k) => (FIELDS[k] ?? []).filter((f) => !(typeof f.hint === 'string' && f.hint.trim())).map((f) => `${k}.${f.key}`));
    const curve = FIELDS.speaker?.find((f) => f.key === 'tilt')?.hint ?? '';
    const ok = bare.length === 0 && /look only/.test(curve) && /Aim/.test(curve);
    return { ok, detail: bare.length ? `no hint: ${bare.join(', ')}` : curve };
  });
}

cleanup();

console.log(
  failures === 0
    ? '\nAll stage checks passed.\n'
    : `\n${failures} stage check(s) FAILED.\n`,
);
process.exit(failures === 0 ? 0 : 1);

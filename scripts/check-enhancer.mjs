#!/usr/bin/env node
/**
 * Regression check for the AI Enhancer's DSP math.
 *
 * There is no test suite in this repo and `npm run typecheck` can't tell you
 * that a filter delivers the wrong curve. Every bug this file guards against
 * shipped silently once already:
 *
 *   - the target curve was pink noise, which asks for ~13 dB more 16 kHz than
 *     any real master has;
 *   - the solved band gains could exceed the enhancer's own ±12 dB clamp, so
 *     the curve delivered wasn't the curve requested;
 *   - a centres-only fit drove the shelf bands to twice the gain they needed,
 *     which the headroom trim then took straight back off the whole signal.
 *
 * It also checks `src/audio/loudness.ts` against the ITU-R BS.1770-4
 * coefficient tables and the EBU Tech 3341 compliance tones. Loudness is what
 * level-matches an A/B comparison, and an A/B that isn't level-matched only
 * ever learns "louder wins" — a silent failure that would poison every
 * preference judgement collected under it.
 *
 * `biquadResponse.ts`, `enhanceProfiles.ts`, `loudness.ts` and
 * `trackProfile.ts` have no
 * imports, so they compile standalone and run under plain node — no bundler,
 * no browser, no AudioContext.
 *
 *   npm run check:enhancer
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SAMPLE_RATE = 48000;

/** Must stay in step with TOTAL_CEILING in useAiEnhancer.ts. A solved gain
 *  past this gets clamped, and a clamped band is a curve we didn't intend. */
const DELTA_CLAMP_DB = 12;

/** The three shipped band layouts, mirroring state/eq.ts. */
const LAYOUTS = [
  {
    name: '10-band',
    freqs: [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    q: 1.41,
  },
  {
    name: '15-band',
    freqs: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000],
    q: 2.87,
  },
  {
    name: '31-band',
    freqs: [
      20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500,
      630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000,
      10000, 12500, 16000, 20000,
    ],
    q: 4.32,
  },
];

/** Quiet-listening curve from useAiEnhancer.ts — the largest shape the
 *  enhancer can stack on top of a match correction. */
const LOUDNESS = [4, 2.5, 1, -0.5, -1.5, -2, -2.5, -2, -0.5, 1.5];

/** Target curves spanning what the enhancer actually asks for, including the
 *  worst case (a full match correction plus quiet-listening comp). */
const CURVES = {
  'flat offset':        [3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5],
  'smooth correction':  [3, 2, 1, -1, -2, -1, 1, 2, 1, -2],
  'bass-heavy match':   [3.5, 3, 1.5, -0.5, -1.5, -1, -0.5, 0.5, 1.5, -3],
  'bright correction':  [-2, -1.5, 0, 1, 1.5, 1, 0.5, -0.5, -2, -3.5],
  'quiet listening':    LOUDNESS,
  'match + quiet':      [3, 2, 1, -1, -2, -1, 1, 2, 1, -2].map((v, i) => v + LOUDNESS[i]),
};

let failures = 0;

function check(label, ok, detail) {
  if (ok) {
    console.log(`  ok    ${label}${detail ? `  (${detail})` : ''}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? `  (${detail})` : ''}`);
  }
}

/** Compile the two dependency-free modules and import them. */
async function loadModules() {
  const out = mkdtempSync(join(tmpdir(), 'enhancer-check-'));
  execFileSync(
    'npx',
    [
      'tsc',
      'src/audio/biquadResponse.ts',
      'src/audio/enhanceProfiles.ts',
      'src/audio/loudness.ts',
      'src/audio/trackProfile.ts',
      'src/audio/musicalKey.ts',
      'src/audio/tempo.ts',
      'src/audio/mixCompatibility.ts',
      'src/dj/commentary.ts',
      'src/dj/intent.ts',
      'src/dj/learnPlan.ts',
      'src/dj/learnMachine.ts',
      'src/dj/autoDj.ts',
      'src/dj/transitions.ts',
      'src/dj/mixControls.ts',
      'src/dj/wheel.ts',
      'src/lyrics/parseLrc.ts',
      'src/lyrics/wordTiming.ts',
      '--outDir', out,
      // Pinned so the output tree is predictable. Without it tsc derives a
      // root from the common prefix of the inputs, so adding the first file
      // outside src/audio silently moved every other module down a level.
      '--rootDir', 'src',
      '--module', 'esnext',
      '--target', 'es2022',
      '--moduleResolution', 'bundler',
    ],
    { stdio: 'pipe' },
  );
  const biquad = await import(pathToFileURL(join(out, 'audio/biquadResponse.js')).href);
  const profiles = await import(pathToFileURL(join(out, 'audio/enhanceProfiles.js')).href);
  const track = await import(pathToFileURL(join(out, 'audio/trackProfile.js')).href);
  const key = await import(pathToFileURL(join(out, 'audio/musicalKey.js')).href);
  const tempo = await import(pathToFileURL(join(out, 'audio/tempo.js')).href);
  const mix = await import(pathToFileURL(join(out, 'audio/mixCompatibility.js')).href);
  // These live under src/dj, so tsc mirrors the tree rather than flattening.
  const commentary = await import(pathToFileURL(join(out, 'dj/commentary.js')).href);
  const intent = await import(pathToFileURL(join(out, 'dj/intent.js')).href);
  const plan = await import(pathToFileURL(join(out, 'dj/learnPlan.js')).href);
  const machine = await import(pathToFileURL(join(out, 'dj/learnMachine.js')).href);
  const autodj = await import(pathToFileURL(join(out, 'dj/autoDj.js')).href);
  const transitions = await import(pathToFileURL(join(out, 'dj/transitions.js')).href);
  const mixControls = await import(pathToFileURL(join(out, 'dj/mixControls.js')).href);
  const wheel = await import(pathToFileURL(join(out, 'dj/wheel.js')).href);
  const lrc = await import(pathToFileURL(join(out, 'lyrics/parseLrc.js')).href);
  const words = await import(pathToFileURL(join(out, 'lyrics/wordTiming.js')).href);
  const loudness = await import(pathToFileURL(join(out, 'audio/loudness.js')).href);
  return { biquad, profiles, loudness, track, key, tempo, mix, commentary, intent, plan, machine, autodj, transitions, mixControls, wheel, lrc, words, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

const { biquad, profiles, loudness, track, key, tempo, mix, commentary, intent, plan, machine, autodj, transitions, mixControls, wheel, lrc, words, cleanup } = await loadModules();
const { buildBandCoefs, responseCurveDb, buildCurveSolver, solveBandGains, logSpacedFrequencies } =
  biquad;
const { ENHANCE_PROFILES, ISO_10 } = profiles;
const { kWeightingStages, measureIntegratedLufs, matchGainDb } = loudness;

const PROBES = logSpacedFrequencies(96);

/** Sample a 10-band curve onto the probe grid, held flat past either end —
 *  the same interpretation buildCurveSolver fits against. */
function denseTarget(curve10) {
  const logIso = ISO_10.map(Math.log);
  return PROBES.map((f) => {
    const lf = Math.log(f);
    if (lf <= logIso[0]) return curve10[0];
    if (lf >= logIso[9]) return curve10[9];
    let k = 0;
    while (k < 8 && logIso[k + 1] < lf) k++;
    const t = (lf - logIso[k]) / (logIso[k + 1] - logIso[k]);
    return curve10[k] + t * (curve10[k + 1] - curve10[k]);
  });
}

function maxCurveError(gains, freqs, q, curve10) {
  const set = buildBandCoefs(gains, freqs, q, 0, 0, 0, 0, SAMPLE_RATE);
  const want = denseTarget(curve10);
  let err = 0;
  for (let i = 0; i < PROBES.length; i++) {
    err = Math.max(err, Math.abs(responseCurveDb(PROBES[i], set, SAMPLE_RATE) - want[i]));
  }
  return err;
}

console.log('\nProfile targets');
for (const [id, p] of Object.entries(ENHANCE_PROFILES)) {
  const mean = p.target10.reduce((a, b) => a + b, 0) / p.target10.length;
  // A target with a non-zero mean is a hidden level change: the enhancer
  // compares it against a mean-normalized measurement, so any offset becomes
  // a broadband gain that the headroom trim then has to undo.
  check(`${id}: target is mean-zero`, Math.abs(mean) < 1e-6, `mean ${mean.toFixed(9)} dB`);
  // Guards against anyone reintroducing a pink-ish curve. Mean-normalized
  // pink sits at -13.4 dB at 16 kHz; real masters are near -27.
  check(
    `${id}: top octave is master-like, not pink`,
    p.target10[9] < -20,
    `16 kHz ${p.target10[9].toFixed(1)} dB`,
  );
  check(
    `${id}: strength leaves the record recognisable`,
    p.strength > 0 && p.strength <= 0.7,
    `strength ${p.strength}`,
  );
}

for (const { name, freqs, q } of LAYOUTS) {
  console.log(`\n${name}`);
  const solver = buildCurveSolver(freqs, q, ISO_10, SAMPLE_RATE);
  check(`${name}: solver is non-singular`, solver !== null);
  if (!solver) continue;

  const gains = new Float64Array(freqs.length);
  let worstErr = 0;
  let worstErrCase = '';
  let worstGain = 0;
  let worstGainCase = '';
  let improvedEverywhere = true;

  for (const [caseName, curve10] of Object.entries(CURVES)) {
    solveBandGains(solver, curve10, gains, freqs.length, 10);
    const solved = Array.from(gains);

    if (solved.some((g) => !Number.isFinite(g))) {
      check(`${name} / ${caseName}: gains are finite`, false);
      continue;
    }

    const err = maxCurveError(solved, freqs, q, curve10);
    if (err > worstErr) {
      worstErr = err;
      worstErrCase = caseName;
    }
    const peak = Math.max(...solved.map(Math.abs));
    if (peak > worstGain) {
      worstGain = peak;
      worstGainCase = caseName;
    }

    // The old behaviour: write the requested curve straight to the filters.
    const naive = freqs.map((hz) => {
      const logIso = ISO_10.map(Math.log);
      const lf = Math.log(hz);
      if (lf <= logIso[0]) return curve10[0];
      if (lf >= logIso[9]) return curve10[9];
      let k = 0;
      while (k < 8 && logIso[k + 1] < lf) k++;
      const t = (lf - logIso[k]) / (logIso[k + 1] - logIso[k]);
      return curve10[k] + t * (curve10[k + 1] - curve10[k]);
    });
    if (err > maxCurveError(naive, freqs, q, curve10)) improvedEverywhere = false;
  }

  check(
    `${name}: delivered curve tracks the request`,
    worstErr < 2.0,
    `worst ${worstErr.toFixed(2)} dB on "${worstErrCase}"`,
  );
  check(
    `${name}: solved gains stay inside the ±${DELTA_CLAMP_DB} dB clamp`,
    worstGain < DELTA_CLAMP_DB,
    `worst ${worstGain.toFixed(1)} dB on "${worstGainCase}"`,
  );
  check(`${name}: compensation beats writing the curve raw`, improvedEverywhere);
}

console.log('\nMatch correction');
{
  const { matchCorrection } = profiles;
  const ref = ENHANCE_PROFILES.reference;
  const out = new Float64Array(10);
  const worst = () => Math.max(...Array.from(out, Math.abs));
  const ALL = new Array(10).fill(1);
  // Music already on the target, at an arbitrary absolute level.
  const onTarget = ref.target10.map((v) => v - 40);

  matchCorrection(ref.target10, onTarget, ALL, ref.strength, ref.ceilingDb, out);
  check('music on the target asks for nothing', worst() < 1e-9, `worst ${worst().toFixed(3)} dB`);

  // The case every Spotify stream is in: lowpassed around 16 kHz, so the top
  // band is empty and gated. The other nine are still exactly on target, so
  // they must still ask for nothing. Comparing a measurement levelled over
  // the active bands against a target levelled over all ten read them as
  // ~3 dB short and lifted every band ~1.5 dB.
  const lowpassed = onTarget.map((v, i) => (i === 9 ? -100 : v));
  const gated = ALL.map((v, i) => (i === 9 ? 0 : v));
  matchCorrection(ref.target10, lowpassed, gated, ref.strength, ref.ceilingDb, out);
  check('a gated top octave does not lift the rest', worst() < 1e-9, `worst ${worst().toFixed(3)} dB`);

  // Same, with the top two bands only partly active.
  const partial = ALL.map((v, i) => (i === 8 ? 0.4 : i === 9 ? 0.1 : v));
  matchCorrection(ref.target10, onTarget, partial, ref.strength, ref.ceilingDb, out);
  check('partly active bands do not shift the rest', worst() < 1e-9, `worst ${worst().toFixed(3)} dB`);

  // A real deviation is still corrected: a mean-zero tilt comes back halved
  // and inverted at strength 0.5, inside the ceiling.
  const tilt = [4, 3, 2, 1, 0, 0, -1, -2, -3, -4];
  matchCorrection(ref.target10, onTarget.map((v, i) => v + tilt[i]), ALL, ref.strength, ref.ceilingDb, out);
  const want = tilt.map((t) => -ref.strength * t);
  const err = Math.max(...want.map((w, i) => Math.abs(out[i] - w)));
  check('a tilt is corrected by strength', err < 1e-9, `worst error ${err.toFixed(3)} dB`);

  // The ceiling holds and an empty band is never touched.
  matchCorrection(ref.target10, onTarget.map((v, i) => v + tilt[i] * 5), gated, ref.strength, ref.ceilingDb, out);
  check('corrections stay inside the ceiling', worst() <= ref.ceilingDb + 1e-9, `worst ${worst().toFixed(2)} dB`);
  check('an empty band is left alone', out[9] === 0, `16 kHz ${out[9]} dB`);
}

console.log('\nEffects rack targets');
{
  const { effectTargetsFor } = profiles;
  // Correlation: 1 = mono, 0 = wide. Widening only ever opens, never narrows.
  const wideMix = effectTargetsFor(0.05, 15, 3.5, 1);
  const narrowMix = effectTargetsFor(0.9, 15, 3.5, 1);
  check(
    'never narrows below unity',
    wideMix.width >= 100 && narrowMix.width >= 100,
    `wide ${wideMix.width.toFixed(0)}, narrow ${narrowMix.width.toFixed(0)}`,
  );
  check(
    'a narrow image gets opened more than a wide one',
    narrowMix.width > wideMix.width,
    `${wideMix.width.toFixed(0)} → ${narrowMix.width.toFixed(0)}`,
  );
  // Width sits after the EQ's headroom trim, so its side boost reaches the
  // limiter uncompensated. Keep the worst case small enough to absorb.
  const worstSideBoostDb = 20 * Math.log10(narrowMix.width / 100);
  check(
    'worst-case width boost stays modest',
    worstSideBoostDb <= 2.5,
    `+${worstSideBoostDb.toFixed(1)} dB of side at width ${narrowMix.width.toFixed(0)}`,
  );

  // Exciter: only where there is real sub to work with.
  const noSub = effectTargetsFor(0.5, 2, 3.5, 1);
  const bassRecord = effectTargetsFor(0.5, 20, 3.5, 1);
  const subButSilent = effectTargetsFor(0.5, 20, 3.5, 0);
  check('no sub content → no exciter', noSub.exciter === 0, `${noSub.exciter.toFixed(1)}%`);
  check(
    'bass record → exciter engages but stays capped',
    bassRecord.exciter > 10 && bassRecord.exciter <= 35,
    `${bassRecord.exciter.toFixed(1)}%`,
  );
  check(
    'gated band → no exciter even with sub reading high',
    subButSilent.exciter === 0,
    'guards against exciting the noise floor',
  );

  // Crossover has to stay inside the rack's own 40-160 Hz range or the
  // effects graph would clamp it somewhere the UI never shows.
  let freqInRange = true;
  for (const tilt of [-40, -10, 0, 3.5, 10, 40]) {
    const { exciterFreq } = effectTargetsFor(0.5, 15, tilt, 1);
    if (exciterFreq < 40 || exciterFreq > 160) freqInRange = false;
  }
  check('crossover stays within the rack range', freqInRange, '40-160 Hz');
}

// ── BS.1770 loudness ─────────────────────────────────────────────────────

console.log('\nBS.1770 loudness');
{
  // BS.1770-4 tabulates K-weighting only at 48 kHz. We rebuild it per rate,
  // so the table is the one thing proving the rebuild is the same filter.
  const [shelf, hp] = kWeightingStages(48000);
  const near = (a, b) => Math.abs(a - b) < 1e-12;
  check(
    'K-weighting shelf matches the published 48 kHz table',
    near(shelf.b0, 1.53512485958697) &&
      near(shelf.b1, -2.69169618940638) &&
      near(shelf.b2, 1.19839281085285) &&
      near(shelf.a1, -1.69065929318241) &&
      near(shelf.a2, 0.73248077421585),
    'to 1e-12',
  );
  check(
    'K-weighting high-pass matches the published 48 kHz table',
    near(hp.b0, 1) &&
      near(hp.b1, -2) &&
      near(hp.b2, 1) &&
      near(hp.a1, -1.99004745483398) &&
      near(hp.a2, 0.99007225036621),
    'numerator stays unnormalised, as the standard tabulates it',
  );

  /** EBU Tech 3341 states its test tones by peak amplitude, not RMS. Reading
   *  them as RMS puts every case exactly 3.01 dB — 10log10(2) — off. */
  function sine(seconds, dbfsPeak, rate, hz = 1000) {
    const amp = Math.pow(10, dbfsPeak / 20);
    const n = Math.round(seconds * rate);
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
    return ch;
  }
  const stereo = (seconds, db, rate) => {
    const c = sine(seconds, db, rate);
    return [c, Float32Array.from(c)];
  };
  const concat = (parts) => [0, 1].map((ch) => {
    const total = parts.reduce((n, p) => n + p[ch].length, 0);
    const out = new Float32Array(total);
    let at = 0;
    for (const p of parts) { out.set(p[ch], at); at += p[ch].length; }
    return out;
  });

  // Tolerance is EBU's own: ±0.1 LU.
  const within = (got, want) => Math.abs(got - want) <= 0.1;
  const cases = [
    ['tone at -23 dBFS reads -23 LUFS', stereo(20, -23, 48000), -23],
    ['tone at -33 dBFS reads -33 LUFS', stereo(20, -33, 48000), -33],
    [
      'quiet head and tail are gated out',
      concat([stereo(10, -36, 48000), stereo(60, -23, 48000), stereo(10, -36, 48000)]),
      -23,
    ],
    [
      'near-silence is gated out too',
      concat([
        stereo(10, -72, 48000), stereo(10, -36, 48000), stereo(60, -23, 48000),
        stereo(10, -36, 48000), stereo(10, -72, 48000),
      ]),
      -23,
    ],
    [
      'relative gate holds with a loud centre section',
      concat([stereo(20, -26, 48000), stereo(20.1, -20, 48000), stereo(20, -26, 48000)]),
      -23,
    ],
  ];
  for (const [label, signal, want] of cases) {
    const got = measureIntegratedLufs(signal, 48000);
    check(label, within(got, want), `${got.toFixed(2)} LUFS`);
  }

  // A hardcoded 48 kHz table would sail through everything above and then be
  // wrong on every 44.1 kHz device.
  const at441 = measureIntegratedLufs(stereo(20, -23, 44100), 44100);
  check('same tone reads the same at 44.1 kHz', within(at441, -23), `${at441.toFixed(2)} LUFS`);

  // Level matching is the only reason any of this is here.
  const quiet = measureIntegratedLufs(stereo(20, -30, 48000), 48000);
  const gain = matchGainDb(quiet, -23);
  check(
    'match gain lines two takes up',
    Math.abs(quiet + gain - -23) < 1e-9,
    `${gain.toFixed(2)} dB to reach -23 LUFS`,
  );
  check('silence cannot produce a match gain', matchGainDb(-Infinity, -23) === 0);
}

console.log('\nTrack memory');
{
  const { foldMeasurement, meanZero, decodeProfile, encodeProfile, encodeStore, decodeStore, MAX_PRIOR_SECONDS } = track;

  // Only shape is stored. A curve and the same curve 12 dB louder describe
  // the same track, and absolute dBFS at the pre-EQ tap moves with the input
  // gain and the EQ's headroom trim between sessions.
  const curve = [6, 4, 2, 0, -1, -2, -3, -2, -1, 1];
  const louder = curve.map((v) => v + 12);
  const a = foldMeasurement(null, curve, 60, 1);
  const b = foldMeasurement(null, louder, 60, 1);
  check(
    'level is discarded, shape is kept',
    a.shape10.every((v, i) => Math.abs(v - b.shape10[i]) < 1e-9),
    'same track at two input gains stores identically',
  );
  check(
    'stored shape is mean-zero',
    Math.abs(a.shape10.reduce((x, y) => x + y, 0)) < 0.05,
    `mean ${(a.shape10.reduce((x, y) => x + y, 0) / 10).toFixed(4)} dB`,
  );

  // Repeated folds must not walk the mean away from zero: the value is
  // persisted and re-folded every play, so any drift compounds forever
  // rather than washing out.
  // Through encode/decode, because that is the real cycle: every play reads
  // the rounded value back off disk and folds into it.
  let drifting = foldMeasurement(null, curve, 60, 1);
  for (let i = 0; i < 500; i++) {
    drifting = decodeProfile(encodeProfile(drifting));
    drifting = foldMeasurement(drifting, curve, 60, (i + 2) * 60_000);
  }
  const drift = Math.abs(drifting.shape10.reduce((x, y) => x + y, 0) / 10);
  check('500 persist+fold cycles do not accumulate drift', drift < 0.05, `mean ${drift.toFixed(6)} dB`);
  check(
    'a repeated identical play leaves the shape alone',
    drifting.shape10.every((v, i) => Math.abs(v - meanZero(curve)[i]) < 0.02),
  );

  // The prior is capped so a re-mastered or re-encoded track can be relearned
  // at all. What matters is that it CONVERGES: without the cap, `seconds`
  // grows without bound and a track played enough times could never be
  // relearned, because each new play would weigh essentially nothing.
  const changed = [-4, -3, -1, 0, 1, 2, 3, 2, 1, -1];
  const target = meanZero(changed);
  const gapAfter = (plays) => {
    // A huge prior, i.e. a track played many times already.
    let p = { shape10: meanZero(curve), seconds: 100000, updated: 1, lufs: null, keyConfidence: 0, key: null, bpm: null, bpmConfidence: 0, learnVersion: 0 };
    for (let i = 0; i < plays; i++) p = foldMeasurement(p, changed, 180, i + 2);
    return p.shape10.reduce((m, v, i) => Math.max(m, Math.abs(v - target[i])), 0);
  };
  const gap0 = curve.reduce((m, _, i) => Math.max(m, Math.abs(meanZero(curve)[i] - target[i])), 0);
  const gap1 = gapAfter(1);
  check(
    'each play closes a real share of the gap',
    gap1 < gap0 * 0.85,
    `${gap0.toFixed(1)} → ${gap1.toFixed(1)} dB in one play`,
  );
  check(
    'a changed track is fully relearned',
    gapAfter(10) < 1.5,
    `within ${gapAfter(10).toFixed(2)} dB after 10 plays (prior capped at ${MAX_PRIOR_SECONDS}s)`,
  );
  check(
    'stability is preferred over chasing one play',
    gap1 > gap0 * 0.5,
    'one odd play cannot redefine a known track',
  );

  // localStorage survives downgrades and hand-editing; a malformed shape
  // would be seeded straight into the EQ.
  check('rejects a short shape', decodeProfile({ s: [1, 2], n: 5, u: 1 }) === null);
  check('rejects NaN in a shape', decodeProfile({ s: Array(10).fill(NaN), n: 5, u: 1 }) === null);
  check('rejects a zero-second profile', decodeProfile({ s: Array(10).fill(0), n: 0, u: 1 }) === null);
  check('rejects the readable form as stored data', decodeProfile(a) === null);
  const round = decodeProfile(encodeProfile(a));
  check(
    'a profile survives the round trip',
    round !== null && round.shape10.every((v, i) => Math.abs(v - a.shape10[i]) <= 0.05),
    'shape preserved to 0.1 dB',
  );

  // The store is written on every track change and read whole at startup, so
  // its size is a real cost the user is shown in Settings. Assert the budget
  // rather than trusting the encoding to stay terse.
  //
  // There is no cap on entries any more, so what this bounds is the cost of
  // each one, measured over a sample of 1000 realistic entries: ~147 B each,
  // ~143 KB per 1000. The sample entries carry the overnight learner's run
  // marker (`r`), the worst case. The 150 KB bound below is therefore about
  // 4.5% of headroom — deliberately tight. Another stored field will trip it, which is the point: the store
  // is written synchronously on the main thread once per track, so growth
  // here is a decision, not a detail.
  const SAMPLE_TRACKS = 1000;
  const big = {};
  for (let i = 0; i < SAMPLE_TRACKS; i++) {
    // Realistic ids: Spotify's are 22 base62 characters.
    const id = `t${String(i).padStart(21, '0')}`;
    // Fully populated: a real entry carries loudness and a key, and a
    // budget measured on bare shapes would understate it by a tenth.
    big[id] = track.withLearnVersion(foldMeasurement(
      null,
      curve.map((v) => v + (i % 7) * 0.3),
      180 + i,
      i * 60_000,
      -14 - (i % 60) / 10,
      i % 24,
      0.5 + (i % 40) / 100,
      // Fractional, because encodeProfile stores BPM at 0.1 and real
      // detection almost never lands on a whole number. Integer BPMs here
      // made every entry two characters shorter than a real one and
      // understated the whole store by ~15%, against a budget with only a
      // few percent of headroom — so the generator's easy setting was
      // quietly buying the assertion its margin.
      90 + (i % 50) + (i % 10) / 10,
      0.4 + (i % 50) / 100,
    ), 1);
  }
  const serialized = encodeStore(big);
  const perTrack = serialized.length / SAMPLE_TRACKS;
  check(
    'each stored track stays small',
    serialized.length < 150 * 1024,
    `${SAMPLE_TRACKS} tracks = ${(serialized.length / 1024).toFixed(0)} KB (${perTrack.toFixed(0)} B each)`,
  );
  const reread = decodeStore(serialized);
  check(
    'a full store reloads intact',
    Object.keys(reread).length === SAMPLE_TRACKS,
    `${Object.keys(reread).length} of ${SAMPLE_TRACKS}`,
  );
  check(
    'one corrupt entry does not lose the rest',
    Object.keys(decodeStore(JSON.stringify({ ...JSON.parse(serialized), bad: { s: [1] } }))).length
      === SAMPLE_TRACKS,
  );

  const marked = track.withLearnVersion(track.foldMeasurement(null, curve, 180, 1000), 1);
  check('the run marker survives the round trip', track.decodeProfile(track.encodeProfile(marked)).learnVersion === 1);
  check('an unmarked track stores no marker', track.encodeProfile(track.foldMeasurement(null, curve, 180, 1000)).r === undefined);
  check('a normal play keeps the marker', track.foldMeasurement(marked, curve, 60, 2000).learnVersion === 1);
  check('old stored entries decode unmarked', track.decodeProfile({ s: Array(10).fill(0), n: 5, u: 1 }).learnVersion === 0);

  // Loudness is the one stored value that IS a level. It is measured
  // upstream of everything the app does, so it describes the track rather
  // than our processing — that is what makes it comparable between sessions
  // and usable for levelling one track against another.
  const withL = foldMeasurement(null, curve, 180, 1000, -14.2);
  check('loudness is kept when measured', withL.lufs === -14.2, `${withL.lufs} LUFS`);
  check(
    'loudness survives the round trip',
    Math.abs(decodeProfile(encodeProfile(withL)).lufs - -14.2) < 0.05,
  );
  check(
    'an unmeasured track stores no loudness',
    foldMeasurement(null, curve, 180, 1000).lufs === null &&
      encodeProfile(foldMeasurement(null, curve, 180, 1000)).l === undefined,
    'omitted rather than null — most of the store predates the meter',
  );
  check(
    'a silent play cannot erase a known loudness',
    foldMeasurement(withL, curve, 180, 2000, -Infinity).lufs === -14.2,
    'gated-out play leaves the figure alone',
  );
  // A partial play measures a real but unrepresentative slice, so it should
  // move the figure without redefining it.
  const nudged = foldMeasurement(withL, curve, 30, 3000, -20);
  check(
    'a partial play nudges loudness rather than replacing it',
    nudged.lufs < -14.2 && nudged.lufs > -16,
    `${nudged.lufs.toFixed(2)} LUFS after a 30 s play at -20`,
  );

  // Key is the one field that must NOT be averaged — there is no meaningful
  // midpoint between two keys, and a track has one.
  const keyed = foldMeasurement(null, curve, 180, 1000, -14, 7, 0.8);
  check('a key is kept when detected', keyed.key === 7 && keyed.keyConfidence === 0.8);
  const vague = foldMeasurement(keyed, curve, 180, 2000, -14, 2, 0.3);
  check(
    'a vaguer later reading cannot overwrite a clear one',
    vague.key === 7 && vague.keyConfidence === 0.8,
    `kept ${vague.key} at ${vague.keyConfidence}`,
  );
  const clearer = foldMeasurement(keyed, curve, 180, 3000, 2, 2, 0.95);
  check('a clearer reading does replace it', clearer.key === 2 && clearer.keyConfidence === 0.95);
  check(
    'an untonal play leaves a known key alone',
    foldMeasurement(keyed, curve, 180, 4000, -14, null, 0).key === 7,
  );
  const keyRound = decodeProfile(encodeProfile(keyed));
  check(
    'key survives the round trip',
    keyRound.key === 7 && Math.abs(keyRound.keyConfidence - 0.8) < 0.01,
  );
  check('an out-of-range key code is rejected', decodeProfile({ s: Array(10).fill(0), n: 5, u: 1, k: 99 }).key === null);

  // Tempo behaves like the key: one value per track, clearest reading wins.
  const tempoed = foldMeasurement(null, curve, 180, 1000, -14, 7, 0.8, 128.4, 0.7);
  check('a tempo is kept when detected', tempoed.bpm === 128.4 && tempoed.bpmConfidence === 0.7);
  check(
    'a vaguer tempo cannot overwrite a clear one',
    foldMeasurement(tempoed, curve, 180, 2000, -14, 7, 0.8, 96, 0.2).bpm === 128.4,
  );
  const tRound = decodeProfile(encodeProfile(tempoed));
  check(
    'tempo survives the round trip',
    Math.abs(tRound.bpm - 128.4) < 0.05 && Math.abs(tRound.bpmConfidence - 0.7) < 0.01,
  );
  check(
    'an absurd stored tempo is rejected',
    decodeProfile({ s: Array(10).fill(0), n: 5, u: 1, b: 9000 }).bpm === null,
  );
}

console.log('\nMusical key');
{
  const { accumulateChroma, estimateKey, camelotFor, PITCH_CLASSES } = key;
  const SR = 48000;
  const FFT = 8192;
  const BINS = FFT / 2;
  const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  /** A spectrum holding the given pitches, with harmonics — real
   *  instruments are not sine waves and the folding has to survive their
   *  overtones landing in other pitch classes.
   *
   *  `harmonics` and `rolloff` are parameters because the DEFAULTS here were
   *  hiding the bug this file is supposed to catch. Three harmonics at 1/h^2
   *  is a very gentle source: its third harmonic, the one that lands a fifth
   *  up, carries a ninth of the fundamental. A sawtooth — which is what a
   *  bowed, plucked or reeded instrument actually looks like — carries a
   *  third of it, and that is enough to pull the whole answer one step round
   *  the Camelot wheel. Measured against 189 passages of real recorded audio
   *  with published key metadata, the version of this file that only ever
   *  tested the gentle case was getting 45% of them right. */
  function spectrumOf(midiNotes, harmonics = 3, rolloff = 2) {
    const mags = new Float32Array(BINS);
    const binHz = SR / FFT;
    for (const m of midiNotes) {
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      for (let h = 1; h <= harmonics; h++) {
        const bin = Math.round((f0 * h) / binHz);
        if (bin > 0 && bin < BINS) mags[bin] += Math.pow(h, -rolloff);
      }
    }
    return mags;
  }

  /** A diatonic scale plus its tonic triad, weighted toward the tonic the
   *  way real music is — which is exactly what the profiles encode. */
  function chromaForKey(tonicPc, mode, triadReps = 4, harmonics = 3, rolloff = 2) {
    const steps = mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
    const triad = mode === 'major' ? [0, 4, 7] : [0, 3, 7];
    const chroma = new Float64Array(PITCH_CLASSES);
    const note = (pc) => spectrumOf([60 + pc], harmonics, rolloff);
    for (const st of steps) accumulateChroma(note(tonicPc + st), SR, FFT, chroma);
    // Tonal music dwells on the tonic triad rather than giving every scale
    // degree equal time. triadReps = 0 is the ambiguous case: a bare scale,
    // which genuinely cannot tell you major from its relative minor.
    for (let rep = 0; rep < triadReps; rep++) {
      for (const st of triad) accumulateChroma(note(tonicPc + st), SR, FFT, chroma);
    }
    return chroma;
  }

  let majorHits = 0;
  let minorHits = 0;
  const misses = [];
  for (let pc = 0; pc < PITCH_CLASSES; pc++) {
    const maj = estimateKey(chromaForKey(pc, 'major'));
    if (maj && maj.tonic === pc && maj.mode === 'major') majorHits++;
    else misses.push(`${NOTES[pc]} major -> ${maj ? maj.label : 'null'}`);
    const min = estimateKey(chromaForKey(pc, 'minor'));
    if (min && min.tonic === pc && min.mode === 'minor') minorHits++;
    else misses.push(`${NOTES[pc]}m -> ${min ? min.label : 'null'}`);
  }
  check('all 12 major keys identified from their own scale', majorHits === 12, `${majorHits}/12`);
  check('all 12 minor keys identified from their own scale', minorHits === 12, `${minorHits}/12`);
  if (misses.length) console.log(`        misses: ${misses.slice(0, 6).join(', ')}`);

  /* The same 24 keys, played on something with a real harmonic series.
   *
   * This is the assertion that would have caught the bug. Every note's third
   * harmonic lands an octave and a FIFTH above it, and its sixth lands there
   * again, so a chroma measured from real instruments has the fifth inflated
   * — and a profile that knows nothing about overtones then prefers the key
   * whose tonic IS that fifth. One step clockwise on the wheel, every time,
   * which would have made every harmonic mix suggestion wrong in the same
   * direction.
   *
   * A sawtooth (1/h amplitude) is the textbook harmonic source and the
   * gentlest thing that exposes this. The profiles are convolved with the
   * same series before correlating, which is what makes this pass. */
  let richMajor = 0;
  let richMinor = 0;
  const richMisses = [];
  for (let pc = 0; pc < PITCH_CLASSES; pc++) {
    const maj = estimateKey(chromaForKey(pc, 'major', 4, 8, 1));
    if (maj && maj.tonic === pc && maj.mode === 'major') richMajor++;
    else richMisses.push(`${NOTES[pc]} major -> ${maj ? maj.label : 'null'}`);
    const min = estimateKey(chromaForKey(pc, 'minor', 4, 8, 1));
    if (min && min.tonic === pc && min.mode === 'minor') richMinor++;
    else richMisses.push(`${NOTES[pc]}m -> ${min ? min.label : 'null'}`);
  }
  check(
    'all 24 keys survive a harmonically rich source (sawtooth, 8 harmonics)',
    richMajor === 12 && richMinor === 12,
    `${richMajor}/12 major, ${richMinor}/12 minor${richMisses.length ? ' — ' + richMisses.slice(0, 4).join(', ') : ''}`,
  );

  /* And specifically: not a fifth up. Stated separately from the count above
   * because the DIRECTION is the diagnosis — a scattering of wrong answers is
   * a weak detector, but a consistent one step clockwise is this bug back. */
  let fifthUp = 0;
  for (let pc = 0; pc < PITCH_CLASSES; pc++) {
    const maj = estimateKey(chromaForKey(pc, 'major', 4, 8, 1));
    if (maj && maj.mode === 'major' && maj.tonic === (pc + 7) % PITCH_CLASSES) fifthUp++;
  }
  check('a harmonic series does not drag the answer a fifth up', fifthUp === 0, `${fifthUp}/12 read as their own dominant`);

  // Silence has a maximum correlation too. Reporting it as C major is the
  // failure this guards.
  check('an empty chroma yields no key', estimateKey(new Float64Array(PITCH_CLASSES)) === null);
  check(
    'a negative or NaN chroma yields no key',
    estimateKey(Float64Array.from({ length: 12 }, (_, i) => (i === 3 ? NaN : 1))) === null,
  );

  // Ambiguous material should say so rather than pick confidently.
  const flat = Float64Array.from({ length: 12 }, () => 1);
  const flatKey = estimateKey(flat);
  check(
    'a flat chroma reports low confidence',
    flatKey !== null && flatKey.confidence < 0.2,
    flatKey ? `${flatKey.label} at ${(flatKey.confidence * 100).toFixed(0)}%` : 'null',
  );
  /* Both confidences are asserted RELATIVELY, not against thresholds.
   *
   * How far apart the 24 candidates land depends on the material, and the
   * only material available here is synthetic — picking an absolute cutoff
   * from it would be fitting the test to its own input. What can be
   * asserted honestly is the ordering: more tonal input must read as more
   * confident than less. Absolute calibration needs real music, and until
   * that happens these numbers are comparative, not a probability. */
  const decisive = estimateKey(chromaForKey(0, 'major', 4));
  const bareScale = estimateKey(chromaForKey(0, 'major', 0));
  check(
    'tonal material is more confident of the wheel position than noise',
    decisive !== null && flatKey !== null && decisive.confidence > flatKey.confidence + 0.1,
    `${decisive.camelot} at ${(decisive.confidence * 100).toFixed(0)}% vs flat ${(flatKey.confidence * 100).toFixed(0)}%`,
  );
  check(
    'dwelling on the major triad settles major vs minor',
    decisive !== null && bareScale !== null && decisive.modeConfidence > bareScale.modeConfidence,
    `triad ${(decisive.modeConfidence * 100).toFixed(0)}% vs bare scale ${(bareScale.modeConfidence * 100).toFixed(0)}%`,
  );
  check(
    'a bare scale does not claim certainty about the mode',
    bareScale !== null && bareScale.modeConfidence < 0.9,
    `${(bareScale.modeConfidence * 100).toFixed(0)}%`,
  );
  check(
    'both confidences stay inside 0..1',
    [decisive, bareScale, flatKey].every(
      (k) => k !== null && k.confidence >= 0 && k.confidence <= 1 && k.modeConfidence >= 0 && k.modeConfidence <= 1,
    ),
  );

  // The Camelot wheel: relative keys share a number, and a fifth is one
  // step round. Getting this wrong makes every harmonic suggestion wrong.
  check('C major is 8B', camelotFor(0, 'major') === '8B', camelotFor(0, 'major'));
  check('A minor is 8A', camelotFor(9, 'minor') === '8A', camelotFor(9, 'minor'));
  let relativesAgree = true;
  let fifthsStep = true;
  for (let pc = 0; pc < PITCH_CLASSES; pc++) {
    const maj = camelotFor(pc, 'major');
    const rel = camelotFor((pc + 9) % PITCH_CLASSES, 'minor');
    if (maj.slice(0, -1) !== rel.slice(0, -1)) relativesAgree = false;
    const up = camelotFor((pc + 7) % PITCH_CLASSES, 'major');
    const expected = (parseInt(maj, 10) % 12) + 1;
    if (parseInt(up, 10) !== expected) fifthsStep = false;
  }
  check('every relative major/minor pair shares its number', relativesAgree);
  check('a fifth up is one step clockwise, all the way round', fifthsStep);
  check(
    'all 24 Camelot codes are distinct',
    new Set(
      [...Array(12).keys()].flatMap((pc) => [camelotFor(pc, 'major'), camelotFor(pc, 'minor')]),
    ).size === 24,
  );
}

console.log('\nTempo');
{
  const { estimateTempo, foldTempo, tempoPrior, PRIOR_CENTRE_BPM, MIN_BPM, MAX_BPM } = tempo;
  const HZ = 93.75; // 512-sample hop at 48 kHz, what the worklet emits.

  /** An envelope with a dotted-eighth figure over the beat — the pattern
   *  that was defeating the estimator on real music.
   *
   *  `dotted` is how strong the three-sixteenth pulse is relative to the
   *  beat. Hip hop is full of this, and a plain autocorrelation cannot tell
   *  it from a beat: both repeat perfectly. It locks onto 4/3 of the true
   *  tempo, which is precisely where the misses clustered over 189 passages
   *  of real audio — 51% of them were within 1 BPM before combing over the
   *  bar, 69% after. */
  function dottedEnvelope(bpm, seconds, dotted = 0.9, seed = 11) {
    const n = Math.round(seconds * HZ);
    const out = new Float64Array(n);
    let rnd = seed;
    const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) out[i] = 0.15 * rand();
    const beat = (60 / bpm) * HZ;
    const sixteenth = beat / 4;
    const hit = (at, amp) => {
      const k = Math.round(at);
      for (let d = 0; d < 4 && k + d < n; d++) if (k + d >= 0) out[k + d] += amp * Math.exp(-d * 0.9);
    };
    // Tresillo, twice a bar: sixteenths 0 3 6 | 8 11 14. Spacings of three
    // sixteenths — three quarters of a beat — with the figure resetting on
    // the bar, which is how the pattern is actually played. A dotted pulse
    // running unbroken through the whole track at higher amplitude than the
    // beat would not be a trap, it would just be the tempo.
    for (let bar = 0; bar * beat * 4 < n; bar++) {
      const barStart = bar * beat * 4;
      for (let b = 0; b < 4; b++) hit(barStart + b * beat, 1);
      for (const st of [0, 3, 6, 8, 11, 14]) hit(barStart + st * sixteenth, dotted);
    }
    return out;
  }

  /** An onset envelope: a spike per beat, decaying, over a noise floor.
   *  `swing` displaces alternate beats to check the estimator does not need
   *  a metronome, and `noise` is how much of it is not the beat at all. */
  function envelope(bpm, seconds, { noise = 0, jitter = 0, seed = 7, decay = 1 / 0.9 } = {}) {
    const n = Math.round(seconds * HZ);
    const out = new Float64Array(n);
    let rnd = seed;
    const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) out[i] = noise * rand();
    const period = (60 / bpm) * HZ;
    const width = Math.ceil(decay * 4);
    for (let b = 0; b * period < n; b++) {
      // Jitter is a human drummer, not a systematic groove: each beat is
      // independently early or late. Systematic displacement of alternate
      // beats is a different problem (it genuinely restructures the metre)
      // and this does not claim to solve it.
      const drift = jitter === 0 ? 0 : (rand() * 2 - 1) * jitter * period;
      const at = b * period + drift;
      for (let d = 0; d < width; d++) {
        // Split each sample across its two neighbours rather than snapping to
        // one. Snapping makes the envelope depend on where inside a hop the
        // beat fell, and at some tempos that sub-sample phase repeats every
        // few beats — which correlates those beats far more strongly than
        // adjacent ones, for reasons that have nothing to do with the music.
        const x = at + d;
        const amp = Math.exp(-d / decay);
        const i = Math.floor(x);
        const frac = x - i;
        if (i >= 0 && i < n) out[i] += amp * (1 - frac);
        if (i + 1 >= 0 && i + 1 < n) out[i + 1] += amp * frac;
      }
    }
    return out;
  }

  const within = (got, want, tol) => Math.abs(got - want) <= tol;

  let hits = 0;
  const tried = [72, 88, 100, 112, 120, 128, 134];
  const off = [];
  for (const bpm of tried) {
    const est = estimateTempo(envelope(bpm, 12), HZ);
    if (est && within(est.bpm, bpm, 1)) hits++;
    else off.push(`${bpm} -> ${est ? est.bpm.toFixed(1) : 'null'}`);
  }
  check('clean click trains are read to within 1 BPM', hits === tried.length, `${hits}/${tried.length}${off.length ? ' — ' + off.join(', ') : ''}`);

  // Sub-lag precision is the whole reason for the parabolic fit: adjacent
  // integer lags near 120 BPM are ~2.5 BPM apart, which would be useless
  // for deciding whether two tracks can be mixed.
  const odd = estimateTempo(envelope(123.7, 14), HZ);
  check(
    'a tempo between two lags is interpolated, not snapped',
    odd !== null && within(odd.bpm, 123.7, 1),
    odd ? `${odd.bpm.toFixed(2)} BPM for 123.7` : 'null',
  );

  const noisy = estimateTempo(envelope(126, 14, { noise: 0.6 }), HZ);
  check(
    'survives a noisy envelope',
    noisy !== null && within(noisy.bpm, 126, 1.5),
    noisy ? `${noisy.bpm.toFixed(1)} BPM under heavy noise` : 'null',
  );
  const human = estimateTempo(envelope(120, 14, { jitter: 0.04 }), HZ);
  check(
    'tolerates a human drummer rather than needing a metronome',
    human !== null && within(human.bpm, 120, 2),
    human ? `${human.bpm.toFixed(1)} BPM with +-4% timing jitter` : 'null',
  );

  // Nothing periodic must produce no answer rather than a confident guess.
  const noiseOnly = estimateTempo(envelope(0.0001, 14, { noise: 1 }), HZ);
  const flat = estimateTempo(new Float64Array(1400), HZ);
  check('silence yields no tempo', flat === null);
  check(
    'unstructured noise is not confident',
    noiseOnly === null || noiseOnly.confidence < 0.5,
    noiseOnly ? `${noiseOnly.confidence.toFixed(2)}` : 'null',
  );
  const clean = estimateTempo(envelope(128, 14), HZ);
  check(
    'a clear beat is more confident than noise',
    clean !== null && (noiseOnly === null || clean.confidence > noiseOnly.confidence),
    clean ? `clean ${clean.confidence.toFixed(2)} vs noise ${noiseOnly ? noiseOnly.confidence.toFixed(2) : 'n/a'}` : 'null',
  );
  check('too little audio yields no tempo', estimateTempo(envelope(120, 1), HZ) === null);

  /* ── The dotted-subdivision trap ───────────────────────────────────────
   *
   * The failure that dominated real music. A dotted-eighth figure repeats as
   * cleanly as a beat, so a single-lag autocorrelation has no way to prefer
   * the beat — it just takes whichever peak the prior happens to favour, and
   * on anything slow the prior favours the wrong one. What separates them is
   * that a beat divides the bar and a dotted eighth does not, which is what
   * combing over four beats measures. */
  /** Same tempo, allowing for register: 70 and 140 are one answer, and which
   *  one gets reported is the prior's business rather than the grid's. */
  const sameTempo = (got, want, tolBpm = 2) => {
    if (!Number.isFinite(got) || got <= 0) return false;
    const octaves = Math.abs(Math.log2(got / want) % 1);
    const distance = Math.min(octaves, 1 - octaves);
    return distance < Math.abs(Math.log2(1 + tolBpm / want));
  };

  let dottedHits = 0;
  const dottedOff = [];
  for (const bpm of [70, 82, 90, 96, 120]) {
    const est = estimateTempo(dottedEnvelope(bpm, 14), HZ);
    if (est && sameTempo(est.bpm, bpm)) dottedHits++;
    else dottedOff.push(`${bpm} -> ${est ? est.bpm.toFixed(1) : 'null'}`);
  }
  check(
    'a dotted-eighth figure does not capture the beat',
    dottedHits === 5,
    `${dottedHits}/5${dottedOff.length ? ' — ' + dottedOff.join(', ') : ''}`,
  );

  /* A beat well outside the reported range must still be FOUND, then folded.
   * The grid is searched over 55..220 BPM for this reason: the old estimator
   * searched only the range it reports in, which left the prior as the only
   * thing separating candidates inside it. */
  /* `decay` is loosened from the default because a drum hit that rises and
   * falls inside a single envelope sample is not a thing the worklet can
   * produce: one sample is 512 audio frames, about 11 ms, and no attack is
   * that short. A sharper-than-possible impulse makes this particular tempo
   * fail for a sampling reason rather than a musical one. */
  const fast = estimateTempo(envelope(174, 14, { decay: 1.6 }), HZ);
  check(
    'a tempo above the reported range is found and folded, not missed',
    fast !== null && Math.abs(fast.bpm - 87) <= 1.5,
    fast ? `174 BPM read as ${fast.bpm.toFixed(1)} (87 is 174 halved)` : 'null',
  );

  /* Confidence has to carry information, which peak-versus-mean did not: on
   * real audio right and wrong answers both averaged 0.44, so any threshold
   * built on it was decoration. The margin over the best METRICALLY
   * UNRELATED reading does separate them. */
  const clear = estimateTempo(envelope(128, 14), HZ);
  const ambiguous = estimateTempo(dottedEnvelope(70, 14, 1.6), HZ);
  check(
    'a clean beat is more confident than an ambiguous one',
    clear !== null && ambiguous !== null && clear.confidence > ambiguous.confidence,
    clear && ambiguous ? `clean ${clear.confidence.toFixed(2)} vs ambiguous ${ambiguous.confidence.toFixed(2)}` : 'null',
  );
  check(
    'half time is not counted as a rival to itself',
    clear !== null && clear.confidence > 0.3,
    clear ? `${clear.confidence.toFixed(2)} on a metronomic 128 BPM` : 'null',
  );

  // The prior is what decides the octave. Without it a strong four-to-the-
  // floor kick reads as the bar, not the beat.
  check(
    'the prior peaks in the middle of the range',
    tempoPrior(115) > tempoPrior(70) && tempoPrior(115) > tempoPrior(140),
  );
  check(
    'the prior is symmetric in octaves',
    [1.25, 1.5, 2].every(
      (f) => Math.abs(tempoPrior(PRIOR_CENTRE_BPM * f) - tempoPrior(PRIOR_CENTRE_BPM / f)) < 1e-9,
    ),
    'equal weight a given number of octaves either side of the centre',
  );

  // Folding: 75 and 150 are the same tempo for mixing.
  check('folding brings a half-time reading into range', within(foldTempo(65), 130, 1e-9));
  check('folding brings a double-time reading into range', within(foldTempo(260), 130, 1e-9));
  check(
    'everything folds inside the search range',
    [40, 65, 90, 128, 175, 300].every((b) => foldTempo(b) >= MIN_BPM - 1e-9 && foldTempo(b) <= MAX_BPM + 1e-9),
  );
}

console.log('\nMix compatibility');
{
  const { scoreTransition, rankTransitions, fifthsBetween, wheelStepsBetween, tempoDistancePercent, brightnessDb } = mix;

  /** A candidate built from named musical facts rather than magic numbers. */
  const candidate = ({ tonic = 0, minor = false, bpm = 120, lufs = -14, tilt = 0, keyConf = 1, bpmConf = 1 } = {}) => ({
    key: tonic === null ? null : tonic + (minor ? 12 : 0),
    keyConfidence: keyConf,
    bpm,
    bpmConfidence: bpmConf,
    lufs,
    // A straight ramp across the ten bands gives a tilt of `tilt` dB from
    // the low group to the high group, and is already mean-zero.
    shape10: Array.from({ length: 10 }, (_, i) => ((i - 4.5) / 9) * tilt * (9 / 6)),
  });

  // ── The wheel, from fifths alone ──
  check('a key is zero steps from itself', fifthsBetween(0, 0) === 0);
  check('a fifth up is one step clockwise', fifthsBetween(0, 7) === 1, `C -> G = ${fifthsBetween(0, 7)}`);
  check('a fifth down is one step anticlockwise', fifthsBetween(0, 5) === -1, `C -> F = ${fifthsBetween(0, 5)}`);
  check('a tritone is the far side of the wheel', Math.abs(fifthsBetween(0, 6)) === 6, `C -> F# = ${fifthsBetween(0, 6)}`);
  let wheelConsistent = true;
  for (let pc = 0; pc < 12; pc++) {
    // Twelve fifths returns to the start, and the step count must agree with
    // the labelling musicalKey does independently.
    if (fifthsBetween(pc, (pc + 7) % 12) !== 1) wheelConsistent = false;
    const here = parseInt(key.camelotFor(pc, 'major'), 10);
    const up = parseInt(key.camelotFor((pc + 7) % 12, 'major'), 10);
    if (((up - here + 12) % 12) !== 1) wheelConsistent = false;
  }
  check('stepping in fifths agrees with the Camelot numbers musicalKey assigns', wheelConsistent);

  /* A minor key sits at its RELATIVE MAJOR's place on the wheel, not its
   * own tonic's. A minor is three semitones under C major and shares its
   * number, but three semitones down is three steps round the circle of
   * fifths — so measuring between the raw tonics reports the single most
   * compatible move in harmonic mixing as a clash. It did, until
   * wheelStepsBetween existed. */
  check(
    'a relative minor sits at the same place on the wheel as its major',
    wheelStepsBetween(0, 9 + 12) === 0,
    `C major -> A minor = ${wheelStepsBetween(0, 9 + 12)} steps`,
  );
  let relativesAlign = true;
  let minorFifthsStep = true;
  for (let pc = 0; pc < 12; pc++) {
    if (wheelStepsBetween(pc, ((pc + 9) % 12) + 12) !== 0) relativesAlign = false;
    // Minor keys step in fifths among themselves the same way majors do.
    if (wheelStepsBetween(pc + 12, ((pc + 7) % 12) + 12) !== 1) minorFifthsStep = false;
  }
  check('every major and its relative minor share a wheel position', relativesAlign);
  check('minor keys step round the wheel in fifths too', minorFifthsStep);
  let agreesWithLabels = true;
  for (let code = 0; code < 24; code++) {
    const tonic = code % 12;
    const mode = code >= 12 ? 'minor' : 'major';
    // The number musicalKey prints must be the number the steps imply.
    const expected = ((parseInt(key.camelotFor(0, 'major'), 10) - 1 + wheelStepsBetween(0, code) + 12) % 12) + 1;
    if (parseInt(key.camelotFor(tonic, mode), 10) !== expected) agreesWithLabels = false;
  }
  check('wheel steps agree with every Camelot number musicalKey prints', agreesWithLabels);

  // ── Tempo distance across the fold ──
  check('the same tempo is zero percent apart', Math.abs(tempoDistancePercent(128, 128)) < 1e-9);
  check(
    'four BPM up from 120 is about three percent',
    Math.abs(tempoDistancePercent(120, 124) - 3.333) < 0.01,
    `${tempoDistancePercent(120, 124).toFixed(2)}%`,
  );
  check(
    'half time is not a hundred percent away',
    Math.abs(tempoDistancePercent(140, 70)) < 1e-9,
    `140 vs 70 = ${tempoDistancePercent(140, 70).toFixed(2)}%`,
  );
  /* The edge of the fold. Stored tempos live in 70..140, so two tracks a
   * hair either side of the boundary are a hair apart musically and sixty
   * eight apart numerically. Comparing in BPM would call the easiest
   * transition in the list the worst one. */
  check(
    'tempos either side of the fold boundary are close, not far',
    Math.abs(tempoDistancePercent(139, 71)) < 3,
    `139 vs 71 = ${tempoDistancePercent(139, 71).toFixed(2)}%`,
  );

  check('a flat shape has no tilt', Math.abs(brightnessDb(new Array(10).fill(0))) < 1e-9);
  check(
    'a rising shape reads as brighter',
    brightnessDb(candidate({ tilt: 6 }).shape10) > 5.5,
    `${brightnessDb(candidate({ tilt: 6 }).shape10).toFixed(2)} dB`,
  );

  // ── The scoring itself ──
  const self = candidate();
  const toSelf = scoreTransition(self, self);
  check('a track against itself scores perfectly', toSelf.score > 0.99, toSelf.score.toFixed(3));
  check('and reports the relation as the same key', toSelf.harmonic.relation === 'same', toSelf.harmonic.relation);

  const tritone = scoreTransition(self, candidate({ tonic: 6 }));
  check(
    'a tritone away is reported as a clash',
    tritone.harmonic.relation === 'clash' && tritone.harmonic.score < 0.1,
    `${tritone.harmonic.relation}, harmonic term ${tritone.harmonic.score.toFixed(3)}`,
  );
  check(
    'and scores far below the same key even with the tempo identical',
    toSelf.score - tritone.score > 0.3,
    `${toSelf.score.toFixed(3)} vs ${tritone.score.toFixed(3)}`,
  );

  const relative = scoreTransition(self, candidate({ tonic: 9, minor: true }));
  check(
    'the relative minor is a compatible move',
    relative.harmonic.relation === 'relative' && relative.score > 0.85,
    `C -> Am: ${relative.harmonic.relation}, ${relative.score.toFixed(3)}`,
  );
  const neighbour = scoreTransition(self, candidate({ tonic: 7 }));
  check(
    'a fifth up is a compatible move',
    neighbour.harmonic.relation === 'neighbour' && neighbour.score > 0.8,
    `C -> G: ${neighbour.harmonic.relation}, ${neighbour.score.toFixed(3)}`,
  );

  /* Ordering is the only thing the score is ever used for, so it is the
   * thing worth asserting. The absolute numbers above are a ranking, not a
   * probability, and nothing should ever compare one against a threshold. */
  const ladder = [0, 7, 2, 9, 4, 6].map((tonic) => scoreTransition(self, candidate({ tonic })).score);
  let descends = true;
  for (let i = 1; i < ladder.length; i++) if (ladder[i] > ladder[i - 1] + 1e-9) descends = false;
  check(
    'scores fall as the key walks round the wheel',
    descends,
    ladder.map((v) => v.toFixed(2)).join(' > '),
  );

  const nearTempo = scoreTransition(self, candidate({ bpm: 124 }));
  const farTempo = scoreTransition(self, candidate({ bpm: 140 }));
  check(
    'a small tempo step costs little and a large one costs a lot',
    nearTempo.score > 0.9 && farTempo.score < nearTempo.score - 0.15,
    `+4 BPM ${nearTempo.score.toFixed(3)} vs +20 BPM ${farTempo.score.toFixed(3)}`,
  );
  check(
    'the tempo difference is reported as a percentage and in BPM',
    Math.abs(nearTempo.tempo.percent - 3.333) < 0.01 && Math.abs(nearTempo.tempo.deltaBpm - 4) < 0.01,
    `${nearTempo.tempo.percent.toFixed(2)}%, ${nearTempo.tempo.deltaBpm.toFixed(2)} BPM`,
  );

  /* An unheard track is an unknown, not a clash. Scoring a missing key as
   * zero would bury exactly the tracks the app most needs to go and listen
   * to, and the list would never grow past what it already knew. */
  const noKey = scoreTransition(self, candidate({ tonic: null }));
  check(
    'an unknown key is not scored as a clash',
    noKey.harmonic.relation === 'unknown' && noKey.score > tritone.score,
    `unknown ${noKey.score.toFixed(3)} vs tritone ${tritone.score.toFixed(3)}`,
  );
  /* And the other way. Dropping the unknown term instead of neutralising it
   * let a track nobody has ever heard score a perfect 1.00 — above every
   * real match — because the terms that remained were the whole score. */
  check(
    'an unknown key does not outrank a known compatible one',
    noKey.score < neighbour.score && noKey.score < toSelf.score,
    `unknown ${noKey.score.toFixed(3)} vs fifth ${neighbour.score.toFixed(3)} vs same ${toSelf.score.toFixed(3)}`,
  );
  check(
    'and says which terms it actually had evidence for',
    noKey.known.harmonic === false && noKey.known.tempo === true,
    JSON.stringify(noKey.known),
  );

  /* A shaky reading should not outvote a solid one. Both confidences are
   * comparative rather than calibrated, so they temper a term toward neutral
   * rather than gating it. */
  const unsure = scoreTransition(self, candidate({ tonic: 6, keyConf: 0.1 }));
  check(
    'a barely-detected clash is treated as less certain than a confident one',
    unsure.score > tritone.score,
    `unsure ${unsure.score.toFixed(3)} vs confident ${tritone.score.toFixed(3)}`,
  );
  const unsureMatch = scoreTransition(self, candidate({ keyConf: 0.1 }));
  check(
    'and a barely-detected match claims less than a confident one',
    unsureMatch.score < toSelf.score,
    `unsure ${unsureMatch.score.toFixed(3)} vs confident ${toSelf.score.toFixed(3)}`,
  );

  // ── Ranking ──
  const pool = [
    { id: 'tritone', profile: candidate({ tonic: 6 }) },
    { id: 'same', profile: candidate() },
    { id: 'fifth', profile: candidate({ tonic: 7 }) },
    { id: 'relative', profile: candidate({ tonic: 9, minor: true }) },
  ];
  const ranked = rankTransitions(self, pool);
  check(
    'ranking puts the same key first and the tritone last',
    ranked[0].item.id === 'same' && ranked[ranked.length - 1].item.id === 'tritone',
    ranked.map((r) => r.item.id).join(' > '),
  );
  const again = rankTransitions(self, [...pool].reverse());
  check(
    'ranking is stable regardless of input order',
    ranked.map((r) => r.item.id).join() === again.map((r) => r.item.id).join(),
    again.map((r) => r.item.id).join(' > '),
  );
  const tied = rankTransitions(self, [
    { id: 'bravo', profile: candidate({ tonic: 7 }) },
    { id: 'alpha', profile: candidate({ tonic: 7 }) },
  ]);
  check(
    'exact ties break by id rather than by input order',
    tied[0].item.id === 'alpha',
    tied.map((r) => r.item.id).join(' > '),
  );
  check(
    'every score stays inside 0..1',
    [toSelf, tritone, relative, neighbour, nearTempo, farTempo, noKey, unsure].every(
      (r) => r.score >= 0 && r.score <= 1,
    ),
  );
}

console.log('\nCommentary');
{
  const { describeTransition, summariseTransition } = commentary;
  const { scoreTransition } = mix;
  const candidate = ({ tonic = 0, minor = false, bpm = 120, lufs = -14, tilt = 0 } = {}) => ({
    key: tonic === null ? null : tonic + (minor ? 12 : 0),
    keyConfidence: 1,
    bpm,
    bpmConfidence: 1,
    lufs,
    shape10: Array.from({ length: 10 }, (_, i) => ((i - 4.5) / 9) * tilt * (9 / 6)),
  });
  const playing = candidate();

  /* The sentence from the handoff, built from nothing but measurements:
   * one step round the wheel and four BPM up. */
  const lift = describeTransition(
    scoreTransition(playing, candidate({ tonic: 7, bpm: 124 })),
    { camelot: '9B', key: 7, bpm: 124 },
  );
  check(
    'a fifth up and four BPM faster reads as a sentence',
    lift.sentence.includes('9B') &&
      lift.sentence.includes('one step round the wheel') &&
      lift.sentence.includes('four BPM up') &&
      // "four BPMs up" is how you can tell a sentence was assembled.
      !lift.sentence.includes('BPMs'),
    lift.sentence,
  );
  check('the sentence is one sentence', (lift.sentence.match(/\./g) || []).length === 1, lift.sentence);

  const same = describeTransition(scoreTransition(playing, playing), { camelot: '8B', key: 0, bpm: 120 });
  check(
    'an identical track reads as the same key and the same tempo',
    same.sentence.includes('same key') && same.sentence.includes('the same tempo'),
    same.sentence,
  );

  /* Numbers are spelled out because this is read aloud. "4 BPM" becomes
   * "four b p m" only if the four is already a word. */
  check('small numbers are words, not digits', !/\b\d+ BPM/.test(lift.sentence), lift.sentence);

  const blind = describeTransition(
    scoreTransition(playing, candidate({ tonic: null, bpm: null })),
    { camelot: null, key: null, bpm: null },
  );
  check(
    'a track we have not measured says so rather than inventing a reason',
    blind.sentence.includes("haven't heard its key") && blind.sentence.includes('no tempo'),
    blind.sentence,
  );

  const clash = describeTransition(
    scoreTransition(playing, candidate({ tonic: 6 })),
    { camelot: '2B', key: 6, bpm: 120 },
  );
  check(
    'a bad pick is not oversold',
    clash.sentence.startsWith('Not a clean match') && clash.sentence.includes('fight'),
    clash.sentence,
  );
  check(
    'and a good pick is not undersold',
    same.sentence.startsWith('Next up'),
    same.sentence,
  );

  const relative = describeTransition(
    scoreTransition(playing, candidate({ tonic: 9, minor: true })),
    { camelot: '8A', key: 9 + 12, bpm: 120 },
  );
  check(
    'the relative minor is named as such',
    relative.sentence.includes('relative minor'),
    relative.sentence,
  );

  const row = summariseTransition(
    scoreTransition(playing, candidate({ tonic: 7, bpm: 124 })),
    { camelot: '9B', key: 7, bpm: 124 },
  );
  check(
    'the list row carries both deciding facts, not a truncated sentence',
    row.includes('9B') && row.includes('one step') && row.includes('124 BPM') && row.includes('+4'),
    row,
  );
  const blindRow = summariseTransition(
    scoreTransition(playing, candidate({ tonic: null, bpm: null })),
    { camelot: null, key: null, bpm: null },
  );
  check('and says unknown where it is unknown', blindRow.includes('key unknown') && blindRow.includes('tempo unknown'), blindRow);
}

console.log('\nChat intent');
{
  const { parseIntent, applyIntent, describeIntent } = intent;
  const { scoreTransition } = mix;
  const candidate = ({ tonic = 0, bpm = 120, lufs = -14, tilt = 0 } = {}) => ({
    key: tonic === null ? null : tonic,
    keyConfidence: 1,
    bpm,
    bpmConfidence: 1,
    lufs,
    shape10: Array.from({ length: 10 }, (_, i) => ((i - 4.5) / 9) * tilt * (9 / 6)),
  });
  const playing = candidate();

  check('empty text asks for nothing', parseIntent('').empty && parseIntent('   ').empty);
  check('unrecognised text asks for nothing rather than guessing', parseIntent('play the good one').empty);
  check('faster is understood', parseIntent('something faster').tempo === 'up');
  check('slower is understood', parseIntent('a bit slower please').tempo === 'down');
  check(
    'chill means both softer and slower',
    parseIntent('something chill').energy === 'down' && parseIntent('something chill').tempo === 'down',
  );
  check('pick up the energy is understood', parseIntent('pick up the energy').energy === 'up');
  check('keep it in this key is understood', parseIntent('keep it in this key').holdKey === true);
  check('punctuation and case do not matter', parseIntent('FASTER!!!').tempo === 'up');

  /* Longest match wins. "chill out" is only about energy; reading it as
   * "chill" would also drag the tempo down, which is not what was asked. */
  const chillOut = parseIntent('chill out for a bit');
  check(
    'a longer phrase beats a word inside it',
    chillOut.energy === 'down' && chillOut.tempo === null,
    JSON.stringify({ energy: chillOut.energy, tempo: chillOut.tempo, matched: chillOut.matched }),
  );

  // Biasing.
  const faster = parseIntent('faster');
  const up = scoreTransition(playing, candidate({ bpm: 130 }));
  const down = scoreTransition(playing, candidate({ bpm: 110 }));
  check(
    'asking for faster promotes the faster track over the slower one',
    applyIntent(up, faster).score > applyIntent(down, faster).score,
    `${applyIntent(up, faster).score.toFixed(3)} vs ${applyIntent(down, faster).score.toFixed(3)}`,
  );
  check(
    'and leaves the unbiased ranking alone when nothing was asked',
    applyIntent(up, parseIntent('')).score === up.score,
  );

  /* A request biases the ranking; it does not override it. Asking for
   * something faster must not promote a track whose key clashes over one
   * that works — that would be the app doing as it is told rather than
   * doing its job. */
  const clashButFaster = scoreTransition(playing, candidate({ tonic: 6, bpm: 130 }));
  const worksButSlower = scoreTransition(playing, candidate({ tonic: 7, bpm: 118 }));
  check(
    'a request cannot promote a clash over a compatible track',
    applyIntent(clashButFaster, faster).score < applyIntent(worksButSlower, faster).score,
    `clash+faster ${applyIntent(clashButFaster, faster).score.toFixed(3)} vs works+slower ${applyIntent(worksButSlower, faster).score.toFixed(3)}`,
  );

  /* A track with no stored tempo cannot answer "faster". It must not be
   * scored as though it had, and the caller has to be able to tell. */
  const unknownTempo = scoreTransition(playing, candidate({ bpm: null }));
  check(
    'a track with no tempo is not judged against a tempo request',
    applyIntent(unknownTempo, faster).satisfied === null,
    JSON.stringify(applyIntent(unknownTempo, faster)),
  );

  check(
    'what was understood can be read back to the user',
    describeIntent(parseIntent('something chill')).includes('slower') &&
      describeIntent(parseIntent('')).includes('compatibility alone'),
    `${describeIntent(parseIntent('something chill'))} / ${describeIntent(parseIntent(''))}`,
  );
  check(
    'every biased score stays inside 0..1',
    [up, down, clashButFaster, worksButSlower].every((r) => {
      const v = applyIntent(r, parseIntent('faster more energy brighter in key')).score;
      return v >= 0 && v <= 1;
    }),
  );
}

console.log('\nOvernight learner: plan');
{
  const w = plan.sectionWindows(240_000);
  check('a 4-minute song gets three slices', w.length === 3 &&
    w[0].startMs === 0 && w[0].listenMs === 15_000 && w[0].mode === 'key-tempo' &&
    w[1].startMs === 96_000 && w[1].listenMs === 30_000 && w[1].mode === 'all' &&
    w[2].startMs === 225_000 && w[2].listenMs === 15_000 && w[2].mode === 'key-tempo', JSON.stringify(w));
  check('a middle that would overlap the outro is centred', plan.sectionWindows(70_000)[1].startMs === 20_000);
  check('a song under 60 s is heard whole', (() => { const s = plan.sectionWindows(45_000); return s.length === 1 && s[0].name === 'whole' && s[0].listenMs === 45_000 && s[0].mode === 'all'; })());
  const prof = (o) => ({ shape10: Array(10).fill(0), seconds: 60, updated: 0, lufs: null, key: null, keyConfidence: 0, bpm: null, bpmConfidence: 0, learnVersion: 0, ...o });
  check('a run marker at the current version means learned', plan.isLearned(prof({ learnVersion: 1 })) && !plan.isLearned(prof({})) && !plan.isLearned(null));
  check('priority: missing data, then weak tempo, then the rest',
    plan.learnPriority(null) === 0 && plan.learnPriority(prof({ key: 3, bpm: null })) === 0 &&
    plan.learnPriority(prof({ key: 3, bpm: 120, bpmConfidence: 0.4 })) === 1 &&
    plan.learnPriority(prof({ key: 3, bpm: 120, bpmConfidence: 0.7 })) === 2);
  const c = (id, o = {}) => ({ id, uri: `spotify:track:${id}`, name: id, artists: 'x', durationMs: 200_000, isLocal: false, ...o });
  const recall = (id) => ({ good: prof({ key: 1, bpm: 120, bpmConfidence: 0.9 }), weak: prof({ key: 1, bpm: 120, bpmConfidence: 0.3 }), done: prof({ learnVersion: 1 }) })[id] ?? null;
  const p = plan.planRun([c('good'), c('weak'), c('new'), c('new'), c('done'), c('loc', { isLocal: true }), c('ep', { uri: 'spotify:episode:ep' }), c('tiny', { durationMs: 15_000 })], recall);
  check('the queue is deduplicated, filtered and ordered', p.queue.map((q) => q.id).join() === 'new,weak,good', p.queue.map((q) => q.id).join());
  check('every skip says why', JSON.stringify(p.skipped.map((s) => [s.candidate.id, s.reason])) ===
    JSON.stringify([['new', 'duplicate'], ['done', 'already-learned'], ['loc', 'local-file'], ['ep', 'not-a-track'], ['tiny', 'too-short']]));
  check('queue items carry their slices', p.queue[0].windows.length === 3);
  check('a song in two playlists is played inside the first one it was found in', (() => {
    const q = plan.planRun([c('a', { contextUri: 'spotify:playlist:p1' }), c('a', { contextUri: 'spotify:playlist:p2' })], () => null).queue;
    return q.length === 1 && q[0].contextUri === 'spotify:playlist:p1';
  })());
  check('300 songs is about six and a quarter hours', plan.estimateRunMs(300) === 22_500_000);
}

console.log('\nOvernight learner: run');
{
  const c = (id, o = {}) => ({ id, uri: `spotify:track:${id}`, name: id, artists: 'x', durationMs: 200_000, isLocal: false, ...o });
  const one = plan.planRun([c('a')], () => null);
  const run = (events) => {
    let state = { kind: 'idle' };
    const effects = [];
    for (const e of events) {
      const r = machine.learnStep(state, e);
      state = r.state;
      effects.push(...r.effects);
    }
    return { state, effects };
  };
  check('the learnable minimum is the commit minimum plus a 10 s margin', plan.MIN_LEARNABLE_MS === track.MIN_COMMIT_SECONDS * 1000 + 10_000);
  const happy = run([{ kind: 'start', plan: one }, ...[0, 1, 2].flatMap(() => [{ kind: 'confirmed' }, { kind: 'section-elapsed' }]), { kind: 'committed' }, { kind: 'spotify-paused' }]);
  check('a full song ends learned and unmuted', happy.state.kind === 'done' && happy.state.reason === 'finished' && happy.state.tally.learned === 1 && happy.state.muted === false);
  // The coverage bar's total. Without it in the tally, a finished or ending
  // run has no queue left to divide by and the bar vanished at the end.
  check('the tally keeps the number of songs queued through to done', happy.state.tally.queued === 1 &&
    run([{ kind: 'start', plan: plan.planRun([c('a'), c('b')], () => null) }, { kind: 'stop' }, { kind: 'pause-failed' }]).state.tally.queued === 2);
  check('muting starts the run and keeps the Mac awake', JSON.stringify(happy.effects.slice(0, 2)) === JSON.stringify([{ kind: 'keep-awake', on: true }, { kind: 'mute', on: true }]));
  check('measure modes follow the slices', happy.effects.filter((e) => e.kind === 'measure').map((e) => e.mode + ':' + e.trackId).join() ===
    'none:a,key-tempo:a,none:a,none:a,all:a,none:a,none:a,key-tempo:a,none:a,none:null');
  check('loudness is reset and read around the middle only', happy.effects.filter((e) => e.kind === 'reset-loudness' || e.kind === 'snapshot-loudness').map((e) => e.kind).join() === 'reset-loudness,snapshot-loudness');
  check('the intro plays, the other slices seek', happy.effects.filter((e) => e.kind === 'play' || e.kind === 'seek').map((e) => e.kind + '@' + e.positionMs).join() === 'play@0,seek@80000,seek@185000');
  check('the song is marked only after the commit settles', happy.effects.findIndex((e) => e.kind === 'mark-learned') > happy.effects.findIndex((e) => e.kind === 'wait' && e.then === 'committed'));
  check('unmute comes only after Spotify is paused', (() => { const i = happy.effects.findIndex((e) => e.kind === 'mute' && !e.on); return i > happy.effects.findIndex((e) => e.kind === 'pause-spotify'); })());
  const failedPause = run([{ kind: 'start', plan: one }, { kind: 'stop' }, { kind: 'pause-failed' }]);
  check('a pause that fails leaves the app muted', failedPause.state.kind === 'done' && failedPause.state.muted === true && !failedPause.effects.some((e) => e.kind === 'mute' && !e.on));
  const timeouts = run([{ kind: 'start', plan: one }, { kind: 'confirm-timeout' }, { kind: 'confirm-timeout' }]);
  check('two confirm timeouts fail the song with a reason', timeouts.state.kind === 'ending' && timeouts.state.tally.failed[0]?.reason === 'Spotify did not start playback');
  const lost = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'input-lost', now: 0 }]);
  check('a lost input pauses without touching Spotify', lost.state.kind === 'paused' && lost.state.reason === 'input-lost' && !lost.effects.some((e) => e.kind === 'pause-spotify'));
  check('the input coming back restarts the song from its intro', run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'input-lost', now: 0 }, { kind: 'input-back' }]).effects.filter((e) => e.kind === 'play').length === 2);
  // A bare uri can make the desktop client replay the track it is on: in a
  // real run song 2 answered 204 and the client restarted song 1.
  const inPlaylist = plan.planRun([c('a', { contextUri: 'spotify:playlist:p1' })], () => null);
  const plays = run([{ kind: 'start', plan: inPlaylist }, { kind: 'confirm-timeout' }, { kind: 'confirmed' }, { kind: 'input-lost', now: 0 }, { kind: 'input-back' }])
    .effects.filter((e) => e.kind === 'play');
  check('every play, first, retried or restarted, carries the song\'s playlist', plays.length === 3 &&
    plays.every((e) => e.contextUri === 'spotify:playlist:p1' && e.uri === 'spotify:track:a'), JSON.stringify(plays));
  check('a song with no known playlist plays by its uri alone',
    run([{ kind: 'start', plan: plan.planRun([c('a', { contextUri: null })], () => null) }]).effects.find((e) => e.kind === 'play')?.contextUri === null);
  check('ten minutes without input ends the run', run([{ kind: 'start', plan: one }, { kind: 'input-lost', now: 0 }, { kind: 'tick', now: 600_000 }]).state.kind === 'ending');
  check('silence pauses Spotify at once', run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'silence' }]).effects.at(-2)?.kind === 'pause-spotify');
  const taken = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'takeover' }]);
  check('a takeover never pauses or unmutes', taken.state.kind === 'paused' && !taken.effects.some((e) => e.kind === 'pause-spotify' || (e.kind === 'mute' && !e.on)));
  check('stopping after a takeover hands playback back unmuted', (() => { const r = run([{ kind: 'start', plan: one }, { kind: 'takeover' }, { kind: 'stop' }]); return r.state.kind === 'done' && r.state.muted === false && !r.effects.some((e) => e.kind === 'pause-spotify'); })());
  // A gone device is not someone else's playback: the desktop client can
  // leave Connect and carry on playing from its buffer into a sink at 100%.
  const goneStop = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'device-lost' }, { kind: 'stop' }]);
  check('stopping after the device is lost pauses Spotify first and stays muted', goneStop.state.kind === 'ending' &&
    JSON.stringify(goneStop.effects.slice(-2)) === JSON.stringify([{ kind: 'measure', trackId: null, mode: 'none' }, { kind: 'pause-spotify' }]) &&
    !goneStop.effects.some((e) => e.kind === 'mute' && !e.on));
  check('a lost device that never confirms the pause leaves the app muted', (() => {
    const r = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'device-lost' }, { kind: 'stop' }, { kind: 'pause-failed' }]);
    return r.state.kind === 'done' && r.state.muted === true && !r.effects.some((e) => e.kind === 'mute' && !e.on);
  })());
  // The strip shows Resume only where it does something.
  check('Resume is offered exactly where the machine acts on it', ['input-lost', 'silence', 'takeover', 'device-lost'].every((reason) => {
    const s = { kind: 'paused', reason, queue: one.queue, index: 0, since: 0, tally: { learned: 0, skipped: 0, failed: [], queued: 1 } };
    return (machine.learnStep(s, { kind: 'resume' }).state !== s) === machine.canResume(reason);
  }));
  check('an empty plan never mutes', (() => { const r = run([{ kind: 'start', plan: { queue: [], skipped: [] } }]); return r.state.kind === 'done' && r.effects.length === 0; })());
  const asked = { id: 'a', name: 'a', durationMs: 200_000 };
  check('a relinked track still confirms', machine.playerMatches({ itemId: 'm', linkedFromId: 'a', itemName: null, itemDurationMs: null, isPlaying: true, progressMs: 500 }, asked, 0, 15_000));
  check('a paused player does not confirm', !machine.playerMatches({ itemId: 'a', linkedFromId: null, itemName: null, itemDurationMs: null, isPlaying: false, progressMs: 500 }, asked, 0, 15_000));
  // The first real run: Spotify played every song as its market's copy, under
  // another id, and since February 2026 a development-mode app gets no
  // linked_from to say so. Every song failed "Spotify did not start playback"
  // while it played. These ids are that run's.
  const solas = { id: '78jQYTgFXWFCP43dKBHhaU', name: 'Solas - Piano Version', durationMs: 200_000 };
  const relinked = (o = {}) => ({
    itemId: '1IdNIqCq0a6DsBuzk1skrE', linkedFromId: null, itemName: '  solas - PIANO version ', itemDurationMs: 201_500,
    isPlaying: true, progressMs: 500, ...o,
  });
  check('a relinked track with no linked_from confirms by name and length', machine.playerMatches(relinked(), solas, 0, 15_000));
  check('a relinked read with a different name does not confirm', !machine.playerMatches(relinked({ itemName: 'Solas' }), solas, 0, 15_000));
  check('a relinked read 5 s longer does not confirm', !machine.playerMatches(relinked({ itemDurationMs: 205_000 }), solas, 0, 15_000));
  check('a relinked read that is not playing does not confirm', !machine.playerMatches(relinked({ isPlaying: false }), solas, 0, 15_000));

  // Fuzz: the one unrecoverable mistake is unmuting while Spotify might still
  // be playing, so every unmute must trace to a pause report that ends a run,
  // or a person's Stop on playback that was taken over. Stop after a lost
  // device is neither: nothing says the desktop client stopped playing.
  const mulberry32 = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rnd = mulberry32(0x1437);
  const two = plan.planRun([c('a'), c('b')], () => null);
  let badUnmute = 0;
  let badState = 0;
  let badMuted = 0;
  const seen = { marked: 0, endingUnmute: 0, takeoverUnmute: 0, deviceStop: 0, steps: 0, settling: 0, lateSection: 0 };
  for (let r = 0; r < 500; r++) {
    let state = { kind: 'idle' };
    let now = 0;
    let muted = false;
    for (let i = 0; i < 60; i++) {
      // A finished run would absorb every later event, so start another.
      if (state.kind === 'done') { state = { kind: 'idle' }; muted = false; }
      now += 1 + Math.floor(rnd() * 400_000);
      // Half the draws advance the run the way the hook would, otherwise the
      // deep states (later sections, settling, commit) are almost never reached.
      const progress = state.kind === 'running'
        ? { starting: { kind: 'confirmed' }, listening: { kind: 'section-elapsed' }, settling: { kind: 'committed' } }[state.step]
        : null;
      if (state.kind === 'running') {
        seen.steps++;
        if (state.step === 'settling') seen.settling++;
        if (state.section === 2) seen.lateSection++;
      }
      const events = [
        { kind: 'start', plan: rnd() < 0.5 ? one : two }, { kind: 'confirmed' }, { kind: 'confirm-timeout' },
        { kind: 'section-elapsed' }, { kind: 'committed' }, { kind: 'input-lost', now }, { kind: 'input-back' },
        { kind: 'silence' }, { kind: 'takeover' }, { kind: 'device-lost' }, { kind: 'resume' }, { kind: 'stop' },
        { kind: 'signed-out' }, { kind: 'tick', now }, { kind: 'spotify-paused' }, { kind: 'pause-failed' },
      ];
      const e = progress && rnd() < 0.5 ? progress : events[Math.floor(rnd() * events.length)];
      const before = state;
      const res = machine.learnStep(state, e);
      if (!res.state || typeof res.state.kind !== 'string') badState++;
      const unmutes = res.effects.some((x) => x.kind === 'mute' && !x.on);
      const reportedPaused = e.kind === 'spotify-paused' && before.kind === 'ending';
      const handedBack = e.kind === 'stop' && before.kind === 'paused' && before.reason === 'takeover';
      if (unmutes && !(reportedPaused || handedBack)) badUnmute++;
      if (res.effects.some((x) => x.kind === 'mark-learned')) seen.marked++;
      if (unmutes && reportedPaused) seen.endingUnmute++;
      if (unmutes && handedBack) seen.takeoverUnmute++;
      if (e.kind === 'stop' && before.kind === 'paused' && before.reason === 'device-lost') seen.deviceStop++;
      // Walk the effect stream: audio only moves while muted, and an unmute
      // always lands the run in done.
      for (const x of res.effects) {
        if (x.kind === 'mute') {
          if (!x.on && res.state.kind !== 'done') badMuted++;
          muted = x.on;
        }
        if ((x.kind === 'play' || x.kind === 'seek') && !muted) badMuted++;
      }
      state = res.state;
    }
  }
  check('fuzz: an unmute only follows a pause report while ending, or Stop after a takeover', badUnmute === 0, `${badUnmute} bad`);
  check('fuzz: every step returns a state with a kind', badState === 0, `${badState} bad`);
  check('fuzz: playback only moves while muted, and every unmute ends the run', badMuted === 0, `${badMuted} bad`);
  // deviceStop: the invariant above is only worth something if the fuzz
  // actually presses Stop after a lost device.
  check('fuzz: it reaches commits, both unmute paths, and Stop after a lost device',
    seen.marked > 0 && seen.endingUnmute > 0 && seen.takeoverUnmute > 0 && seen.deviceStop > 0 && seen.settling > 0 && seen.lateSection > 0,
    JSON.stringify(seen));

  // A takeover that lands while we are paused for another reason must not
  // leave a later timeout or Stop pausing what is now the person's playback.
  const heldThenTaken = (first, second) => run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, first, second]);
  for (const [label, pause, take] of [
    ['input-lost then takeover', { kind: 'input-lost', now: 0 }, { kind: 'takeover' }],
    ['silence then takeover', { kind: 'silence' }, { kind: 'takeover' }],
    ['input-lost then device-lost', { kind: 'input-lost', now: 0 }, { kind: 'device-lost' }],
  ]) {
    const base = heldThenTaken(pause, take);
    const marker = base.effects.length;
    const ticked = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, pause, take, { kind: 'tick', now: 700_000 }]);
    check(`${label}: no effects, and the input timeout changes nothing`, base.state.kind === 'paused' && base.state.reason === take.kind &&
      ticked.state.kind === 'paused' && ticked.effects.length === marker);
    const stopped = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, pause, take, { kind: 'stop' }]);
    const tail = stopped.effects.slice(marker);
    if (take.kind === 'takeover') {
      check(`${label}: Stop hands playback back unmuted without pausing it`, stopped.state.kind === 'done' && stopped.state.muted === false &&
        !tail.some((e) => e.kind === 'pause-spotify') && tail.some((e) => e.kind === 'mute' && !e.on));
    } else {
      check(`${label}: Stop pauses Spotify and waits muted for it to report paused`, stopped.state.kind === 'ending' &&
        tail.some((e) => e.kind === 'pause-spotify') && !tail.some((e) => e.kind === 'mute' && !e.on));
    }
  }
  check('a retry after a confirm timeout plays the section start rather than seeking', (() => {
    const r = run([{ kind: 'start', plan: one }, { kind: 'confirmed' }, { kind: 'section-elapsed' }, { kind: 'confirm-timeout' }]);
    const last = r.effects.filter((e) => e.kind === 'play' || e.kind === 'seek').at(-1);
    return last?.kind === 'play' && last.positionMs === 80_000 && r.state.kind === 'running' && r.state.attempt === 1;
  })());
}

console.log('\nOvernight learner: reading the player');
{
  // What the hook's polls conclude from GET /me/player. A wrong "paused"
  // unmutes into a song at night; a wrong "takeover" lets Stop do the same.
  const read = (o = {}) => ({ itemId: 'a', linkedFromId: null, itemName: null, itemDurationMs: null, isPlaying: false, progressMs: 1000, deviceId: 'mac', ...o });
  const playing = (o = {}) => read({ isPlaying: true, ...o });
  const A = { id: 'a', name: 'A', durationMs: 200_000 };
  const confirmPause = (reads) => {
    let since = null;
    let verdict = null;
    for (const [atMs, r] of reads) ({ verdict, notPlayingSinceMs: since } = machine.pauseConfirmVerdict(r, 'mac', atMs, since));
    return verdict;
  };
  check('pause: a 204 never confirms, however long it lasts', confirmPause([[0, null], [1000, null], [60_000, null]]) === 'gone-keep-waiting');
  check('pause: one not-playing read does not confirm', confirmPause([[0, read()]]) === 'not-yet');
  check('pause: two not-playing reads under a second apart do not confirm', confirmPause([[0, read()], [999, read()]]) === 'not-yet');
  check('pause: two not-playing reads a second apart confirm', confirmPause([[0, read()], [1000, read()]]) === 'paused');
  check('pause: a playing read in between starts the count again', confirmPause([[0, read()], [500, playing()], [1000, read()]]) === 'not-yet');
  check('pause: a 204 in between starts the count again', confirmPause([[0, read()], [500, null], [1000, read()]]) === 'not-yet');
  check('pause: a different device never confirms', confirmPause([[0, read({ deviceId: 'phone' })], [5000, read({ deviceId: 'phone' })]]) === 'not-yet');

  const verdictOf = (watch, r, atMs = 0) => machine.takeoverVerdict(watch, r, 'mac', atMs, null).verdict;
  const afterNulls = (watch, reads) => {
    let since = null;
    let verdict = null;
    for (const [atMs, r] of reads) ({ verdict, nullSinceMs: since } = machine.takeoverVerdict(watch, r, 'mac', atMs, since));
    return verdict;
  };
  const listening = { kind: 'listening', track: A, playedId: 'a', endsAtMs: null };
  check('takeover: one 204 is a blip', afterNulls(listening, [[0, null]]) === null);
  check('takeover: two 204s under a second apart are still a blip', afterNulls(listening, [[0, null], [999, null]]) === null);
  check('takeover: two 204s a second apart are a lost device', afterNulls(listening, [[0, null], [1000, null]]) === 'device-lost');
  check('takeover: a read in between clears the 204 count', afterNulls(listening, [[0, null], [500, playing()], [1000, null]]) === null);
  check('takeover: two 204s are a lost device while paused or confirming too',
    afterNulls({ kind: 'paused-silence', track: A, playedId: 'a', pauseLanded: false }, [[0, null], [1000, null]]) === 'device-lost' &&
    afterNulls({ kind: 'confirming', track: A, lastConfirmedId: null, before: null, endsAtMs: null }, [[0, null], [1000, null]]) === 'device-lost');

  check('listening: our song playing on our device is ours', verdictOf(listening, playing()) === null);
  check('listening: a relinked copy of our song is ours', verdictOf(listening, playing({ itemId: 'm', linkedFromId: 'a' })) === null);
  check('listening: a pause, another song or another device is a takeover',
    verdictOf(listening, read()) === 'takeover' && verdictOf(listening, playing({ itemId: 'z' })) === 'takeover' &&
    verdictOf(listening, playing({ deviceId: 'phone' })) === 'takeover');

  const silent = (pauseLanded) => ({ kind: 'paused-silence', track: A, playedId: 'a', pauseLanded });
  check('paused for silence: before our pause lands, playing is our song winding down',
    verdictOf(silent(false), playing()) === null && verdictOf(silent(false), playing({ itemId: 'z', deviceId: 'phone' })) === null);
  check('paused for silence: once it lands, any playing is a takeover', verdictOf(silent(true), playing()) === 'takeover');
  check('paused for silence: once it lands, our song staying paused is nothing', verdictOf(silent(true), read()) === null);
  check('paused for silence: once it lands, another song or device is a takeover',
    verdictOf(silent(true), read({ itemId: 'z' })) === 'takeover' && verdictOf(silent(true), read({ deviceId: 'phone' })) === 'takeover');

  // Confirmed 80 s into a 200 s song at t=0: it can end at 120 s at the earliest.
  const inputLost = { kind: 'paused-input-lost', track: A, playedId: 'a', endsAtMs: 120_000 };
  check('paused for input: before the song ends, our song playing on is ours', verdictOf(inputLost, playing(), 60_000) === null);
  check('paused for input: before the song ends, a pause, another song or device is a takeover',
    verdictOf(inputLost, read(), 60_000) === 'takeover' && verdictOf(inputLost, playing({ itemId: 'z' }), 60_000) === 'takeover' &&
    verdictOf(inputLost, playing({ deviceId: 'phone' }), 60_000) === 'takeover' && verdictOf(inputLost, read({ itemId: 'z' }), 119_999) === 'takeover');
  // Nothing pauses Spotify for a lost input, so the playlist plays on. Judged
  // from the latest guess at the end plus 3 s, a poll in the gap read the
  // playlist's next track as a takeover and killed the give-up.
  check('paused for input: from the earliest end, stopping or the playlist moving on is the song finishing',
    verdictOf(inputLost, read(), 120_000) === null && verdictOf(inputLost, playing({ itemId: 'z' }), 120_000) === null &&
    verdictOf(inputLost, playing({ itemId: 'z2', progressMs: 200_000 }), 400_000) === null);
  check('paused for input: after the song ends, another device or a song resumed part-way is a takeover',
    verdictOf(inputLost, playing({ deviceId: 'phone' }), 123_000) === 'takeover' &&
    verdictOf(inputLost, playing({ itemId: 'z', progressMs: 60_000 }), 123_000) === 'takeover');
  check('paused for input: with no confirmation of this song, its end is never assumed',
    verdictOf({ ...inputLost, endsAtMs: null }, read(), 500_000) === 'takeover');

  // Requesting b; the run last confirmed a; the player showed y on the Mac
  // when the command went out.
  const confirming = (o = {}) => ({ kind: 'confirming', track: { id: 'b', name: 'B', durationMs: 200_000 }, lastConfirmedId: 'a', before: { itemId: 'y', deviceId: 'mac' }, endsAtMs: null, ...o });
  check('confirming: nothing is judged before the run first confirms',
    verdictOf(confirming({ lastConfirmedId: null }), playing({ itemId: 'z', deviceId: 'phone' })) === null);
  check('confirming: another device is a takeover', verdictOf(confirming(), playing({ itemId: 'b', deviceId: 'phone' })) === 'takeover' &&
    verdictOf(confirming({ before: null }), playing({ itemId: 'b', deviceId: 'phone' })) === 'takeover');
  check('confirming: the device shown before our command is the player lagging',
    verdictOf(confirming({ before: { itemId: 'y', deviceId: 'phone' } }), playing({ itemId: 'y', deviceId: 'phone' })) === null);
  check('confirming: the requested, previous or before song is the player lagging',
    verdictOf(confirming(), read({ itemId: 'b' })) === null && verdictOf(confirming(), playing({ itemId: 'a' })) === null &&
    verdictOf(confirming(), playing({ itemId: 'y' })) === null && verdictOf(confirming(), playing({ itemId: 'm', linkedFromId: 'b' })) === null);
  check('confirming: a song that is none of those is a takeover', verdictOf(confirming(), playing({ itemId: 'z' })) === 'takeover');
  check('confirming: a player with no item yet is not judged', verdictOf(confirming(), read({ itemId: null })) === null);

  // A relinked song plays under an id the playlist never names. Once a
  // confirmation has seen it, that id is the song; before one, its name and
  // length are. Read as another item, it paused the run as a takeover.
  const heardAs = { kind: 'listening', track: A, playedId: 'a2', endsAtMs: null };
  check('listening: the id the player reported at confirmation is ours', verdictOf(heardAs, playing({ itemId: 'a2' })) === null);
  check('listening: any other item is still a takeover', verdictOf(heardAs, playing({ itemId: 'z' })) === 'takeover');
  check('confirming: a relinked copy of the requested song is the player lagging',
    verdictOf({ kind: 'confirming', track: A, lastConfirmedId: 'p2', before: { itemId: 'p2', deviceId: 'mac' }, endsAtMs: null },
      read({ itemId: 'a2', itemName: 'a ', itemDurationMs: 201_000 })) === null);
  check('paused for input: before its first confirmation, a relinked copy of the song is ours',
    verdictOf({ kind: 'paused-input-lost', track: A, playedId: null, endsAtMs: null },
      playing({ itemId: 'a2', itemName: 'A', itemDurationMs: 200_000 }), 1_000) === null);
  check('paused for input: the song\'s end is judged from the id the player reported',
    verdictOf({ kind: 'paused-input-lost', track: A, playedId: 'a2', endsAtMs: 120_000 },
      playing({ itemId: 'z' }), 123_000) === null);

  // A run plays each song inside its playlist, so at the end of a song
  // Spotify moves on to the playlist's next track by itself. A real run timed
  // its outro from progress_ms, ran past the end, read that as a takeover and
  // parked the night on its first song.
  // An outro of a 200 s song: seek to 185 s sent at t=0, confirmed at 2 s.
  const end = (o = {}) => machine.earliestEndAtMs({ nowMs: 2_000, sentAtMs: 0, startMs: 185_000, progressMs: 185_000, durationMs: 200_000, playerDurationMs: 200_000, ...o });
  // Spotify moves on to the next track about 2 s before duration_ms runs out
  // (measured 2.0-2.2 s), so every end comes ADVANCES_EARLY_MS (3 s) early.
  check('end: Spotify moving on early is allowed for', machine.ADVANCES_EARLY_MS === 3_000);
  check('end: a progress reading behind the playhead cannot push the end later than the send allows', end() === 12_000);
  check('end: a progress reading ahead of the send is believed', end({ progressMs: 190_000 }) === 9_000);
  check('end: a relinked copy shorter than the playlist\'s ends with its own length', end({ playerDurationMs: 198_500 }) === 10_500);
  check('end: the playlist\'s length when the player does not say', end({ playerDurationMs: null }) === 12_000);
  check('end: from progress alone when the send time is unknown', end({ sentAtMs: null, progressMs: 186_000 }) === 13_000);

  const ending = { kind: 'listening', track: A, playedId: 'a', endsAtMs: 15_000 };
  check('listening: before the song can have ended, another song or a stop on our device is a takeover',
    verdictOf(ending, playing({ itemId: 'z' }), 14_999) === 'takeover' && verdictOf(ending, read(), 14_999) === 'takeover');
  check('listening: once it can have ended, the playlist moving on or stopping is the song finishing',
    verdictOf(ending, playing({ itemId: 'z' }), 15_000) === null && verdictOf(ending, read({ itemId: 'z' }), 15_000) === null);
  check('listening: once it can have ended, our song stopped at its end is the song finishing', verdictOf(ending, read(), 15_000) === null);
  check('listening: once it can have ended, another device or a song resumed part-way is still a takeover',
    verdictOf(ending, playing({ itemId: 'z', deviceId: 'phone' }), 15_000) === 'takeover' &&
    verdictOf(ending, playing({ itemId: 'z', progressMs: 60_000 }), 20_000) === 'takeover');
  check('confirming: before the last song can have ended, an unknown song is still a takeover',
    verdictOf(confirming({ endsAtMs: 15_000 }), playing({ itemId: 'z' }), 14_999) === 'takeover');
  check('confirming: once the last song can have ended, whatever the playlist moved on to is not judged',
    verdictOf(confirming({ endsAtMs: 15_000 }), playing({ itemId: 'z' }), 15_000) === null);
  // Any error in the end shifts every read of the next track by the same
  // amount: with 1 s of slack, an end worked out 2 s late read the playlist's
  // next track as a takeover for as long as it played.
  check('moved on: an end worked out 3 s late still lets the playlist\'s next track pass, for as long as it plays',
    verdictOf(ending, playing({ itemId: 'z', progressMs: 8_000 }), 20_000) === null &&
    verdictOf({ kind: 'paused-input-lost', track: A, playedId: 'a', endsAtMs: 15_000 }, playing({ itemId: 'z', progressMs: 588_000 }), 600_000) === null);
  check('moved on: further in than the slack allows is a takeover',
    verdictOf(ending, playing({ itemId: 'z', progressMs: 10_001 }), 20_000) === 'takeover');
  check('confirming: once the last song can have ended, a song resumed part-way is still a takeover',
    verdictOf(confirming({ endsAtMs: 15_000 }), playing({ itemId: 'z', progressMs: 60_000 }), 20_000) === 'takeover');
  check('confirming: once the last song can have ended, a new device is still a takeover',
    verdictOf(confirming({ endsAtMs: 15_000 }), playing({ itemId: 'z', deviceId: 'phone' }), 15_000) === 'takeover');
}

console.log('\nAuto DJ');
{
  const { autoStep, msUntilQueue, firstAllowed, PICK_AFTER_MS, QUEUE_BEFORE_END_MS } = autodj;
  const tick = (o = {}) => autoStep({ progressMs: 0, durationMs: 240_000, hasPick: false, queued: false, ...o });

  // Choose early, queue late: Spotify cannot take a queued song back.
  check('auto: no pick before it has listened for long enough', tick({ progressMs: PICK_AFTER_MS - 1 }) === 'wait');
  check('auto: picks once it has listened', tick({ progressMs: PICK_AFTER_MS }) === 'pick');
  check('auto: holds a pick mid-song rather than queuing it', tick({ progressMs: 100_000, hasPick: true }) === 'wait');
  check('auto: queues the pick once the queue window opens',
    tick({ progressMs: 240_000 - QUEUE_BEFORE_END_MS, hasPick: true }) === 'queue');
  check('auto: never queues twice', tick({ progressMs: 235_000, hasPick: true, queued: true }) === 'wait');
  // A one-minute interlude: the queue window opens before 20 s of listening.
  check('auto: a song too short to listen first is picked when the queue window opens',
    tick({ progressMs: 15_000, durationMs: 45_000 }) === 'pick');
  check('auto: an unknown length does nothing', tick({ progressMs: 50_000, durationMs: 0 }) === 'wait');
  check('auto: the countdown to queuing', msUntilQueue(100_000, 200_000) === 200_000 - QUEUE_BEFORE_END_MS - 100_000);
  check('auto: no countdown once queuing is due', msUntilQueue(180_000, 200_000) === null);
  check('auto: the queue window is well clear of Spotify moving on early', QUEUE_BEFORE_END_MS >= 10_000);

  // A skip before the hand-off would play the playlist's next song over the
  // queue the listener set. Only a mid-song jump onto exactly Spotify's
  // predicted next song is one; going back, or picking a song, is left alone.
  const { skipLandedOnSpotifyNext: skipped } = autodj;
  const skip = (o = {}) => skipped({ prevRemainingMs: 120_000, newTrackId: 'x', predictedNextId: 'x', handedOff: false, ...o });
  check('skip: a mid-song jump onto Spotify\'s next song is a skip', skip() === true);
  check('skip: going back a song is not', skip({ newTrackId: 'prev' }) === false);
  check('skip: picking some other song is not', skip({ newTrackId: 'chosen' }) === false);
  check('skip: a song that ran to its end is not', skip({ prevRemainingMs: 1_500 }) === false);
  check('skip: inside the hand-off window is not, the queue already has it', skip({ prevRemainingMs: QUEUE_BEFORE_END_MS }) === false);
  check('skip: once the app has handed its song over, Spotify plays it anyway', skip({ handedOff: true }) === false);
  check('skip: with no reading of Spotify\'s queue, nothing is assumed', skip({ predictedNextId: null }) === false);

  const ranked = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  check('auto: a played or swapped song is passed over', firstAllowed(ranked, new Set(['a']))?.id === 'b');
  check('auto: nothing allowed is null, not the best excluded one', firstAllowed(ranked, new Set(['a', 'b', 'c'])) === null);
}

console.log('\nTransitions');
{
  const {
    switchInMs, chooseStyle, planSeam, leadMs, styleLabel,
    SPOTIFY_EARLY_MS, VOICE_GAP_MS, FILTER_REST_HZ, ECHO_FEEDBACK, ECHO_DELAY_MAX_S, ECHO_MAX_TEMPO_PERCENT,
  } = transitions;

  check('seam: Spotify moves on about 2 s early, as measured', SPOTIFY_EARLY_MS >= 2_000 && SPOTIFY_EARLY_MS <= 2_200);
  check('seam: the switch is predicted that early', switchInMs(100_000, 200_000) === 100_000 - SPOTIFY_EARLY_MS);

  const pair = (o = {}) => ({ bpm: 124, tempoPercent: 2, relation: 'same', ...o });
  check('seam: off is a straight cut', chooseStyle('off', pair()) === null);
  check('seam: keys that fight get the filter, which drains the outgoing song first',
    chooseStyle('auto', pair({ relation: 'clash' })) === 'filter');
  check('seam: a key never heard is treated like a clash', chooseStyle('auto', pair({ relation: 'unknown' })) === 'filter');
  check('seam: a close tempo gets the echo', chooseStyle('auto', pair({ tempoPercent: ECHO_MAX_TEMPO_PERCENT })) === 'echo');
  check('seam: a big tempo step fades instead of echoing off the beat',
    chooseStyle('auto', pair({ tempoPercent: ECHO_MAX_TEMPO_PERCENT + 4 })) === 'fade');
  check('seam: no tempo, no echo', chooseStyle('auto', pair({ bpm: null })) === 'fade');
  check('seam: an echo asked for by name without a tempo falls back to a fade', chooseStyle('echo', pair({ bpm: null })) === 'fade');
  check('seam: a style asked for by name is honoured', chooseStyle('filter', pair()) === 'filter');

  const echo120 = planSeam('echo', 120);
  check('seam: the echo repeats on the beat', Math.abs(echo120.echoDelayS - 0.5) < 1e-9, echo120.echoDelayS);
  check('seam: the echo outro is one bar', echo120.outroMs === 2_000, echo120.outroMs);
  check('seam: a slow tempo cannot stretch the outro past its cap', planSeam('echo', 60).outroMs === 3_500);
  check('seam: a fast tempo cannot shrink it below its floor', planSeam('echo', 200).outroMs === 1_500);
  check('seam: the repeat never outgrows the delay line', planSeam('echo', 30).echoDelayS <= ECHO_DELAY_MAX_S);
  check('seam: fades and sweeps have no echo', planSeam('fade', 120).echoDelayS === null && planSeam('filter', 120).echoDelayS === null);

  const fade = planSeam('fade', 120);
  check('seam: a short line fits inside the outro', leadMs(fade, 3_000) === fade.outroMs);
  check('seam: a long line starts early enough to finish before the switch', leadMs(fade, 8_000) === 8_000 + VOICE_GAP_MS);
  check('seam: a straight cut still leaves room for the line', leadMs(null, 2_000) === 2_000 + VOICE_GAP_MS);
  check('seam: nothing to do, no lead', leadMs(null, null) === 0);
  check('seam: a straight cut is named as one', styleLabel(null) === 'Straight cut');

  // The stage is in the signal path all the time, so at rest it must be
  // inaudible. 2nd-order Butterworth high-pass magnitude at 20 Hz:
  const hpDb = (f) => -10 * Math.log10(1 + (FILTER_REST_HZ / f) ** 4);
  check('seam: the resting high-pass is transparent at 20 Hz', hpDb(20) > -0.05, `${hpDb(20).toFixed(3)} dB`);
  // Six repeats to below -36 dB: heard under the next song, gone within its first bars.
  check('seam: the echo tail dies within about six beats', ECHO_FEEDBACK ** 6 < 10 ** (-36 / 20) && ECHO_FEEDBACK ** 2 > 10 ** (-20 / 20),
    `${(20 * Math.log10(ECHO_FEEDBACK)).toFixed(1)} dB per repeat`);

  // The Mix deck draws these lanes, so they must be what scheduleSeam
  // schedules: both sample equalPowerAt.
  const { equalPowerAt, plannedLaneValues, REST_LANES, FILTER_SWEPT_HZ } = transitions;
  check('curve: out starts at from and ends at to', equalPowerAt(1, 0, 'out', 0) === 1 && Math.abs(equalPowerAt(1, 0, 'out', 1)) < 1e-12);
  check('curve: equal power through the middle', Math.abs(equalPowerAt(1, 0, 'out', 0.5) - Math.SQRT1_2) < 1e-9);
  check('curve: in mirrors out', Math.abs(equalPowerAt(0, 1, 'in', 0.5) - Math.SQRT1_2) < 1e-9);
  check('curve: x is clamped to 0..1', equalPowerAt(1, 0, 'out', -3) === 1 && Math.abs(equalPowerAt(1, 0, 'out', 9)) < 1e-12);
  const f = planSeam('fade', 120), fl = planSeam('filter', 120), e = planSeam('echo', 120);
  const eqL = (a, b) => Math.abs(a.dry - b.dry) < 1e-6 && Math.abs(a.cutoffHz - b.cutoffHz) < 1e-3 && Math.abs(a.send - b.send) < 1e-6;
  check('lanes: at rest before the outro', eqL(plannedLaneValues(f, -f.outroMs / 1000 - 1), REST_LANES));
  check('lanes: a fade is silent at the switch', plannedLaneValues(f, -1e-6).dry < 1e-3);
  check('lanes: a filter is fully swept at the switch', Math.abs(plannedLaneValues(fl, -1e-6).cutoffHz - FILTER_SWEPT_HZ) < 1);
  check('lanes: the filter sweep is exponential', Math.abs(plannedLaneValues(fl, -fl.outroMs / 2000).cutoffHz - Math.sqrt(FILTER_REST_HZ * FILTER_SWEPT_HZ)) < 0.5);
  check('lanes: the echo send is open a beat into the outro', Math.abs(plannedLaneValues(e, -e.outroMs / 1000 + 0.5).send - 0.8) < 1e-6);
  check('lanes: back at rest once the intro ends', eqL(plannedLaneValues(fl, fl.introMs / 1000 + 0.01), REST_LANES));
  check('lanes: a filter only takes the dry down to 0.55', Math.abs(plannedLaneValues(fl, -1e-6).dry - 0.55) < 1e-3);
  check('lanes: an echo takes the dry all the way down', plannedLaneValues(e, -1e-6).dry < 1e-3);
  check('lanes: the echo send is shut 40 ms after the switch', plannedLaneValues(e, 0.04).send === 0);

  // The handover view draws the seam on the stage through seamLanesAt. An
  // AI seam must come out exactly as plannedLaneValues, and a Mix now seam,
  // whose intro waits on Spotify, must hold the outro's end until it starts:
  // drawn from the switch, the song would come back up while it is silent.
  const { seamLanesAt, INTRO_GAP_S } = transitions;
  const SW = 100;
  let autoOff = 0;
  for (const p of [f, fl, e]) {
    const auto = { plan: p, switchAt: SW, introAt: SW + INTRO_GAP_S };
    for (let i = -2000; i <= 1000; i++) {
      const t = SW + i / 100;
      if (!eqL(seamLanesAt(auto, t), plannedLaneValues(p, t - SW))) autoOff++;
    }
  }
  check('handover: an AI seam is drawn as planned, 20 s either side of the switch', autoOff === 0, `${autoOff} samples off`);
  // The one place it is not: the 1 ms between an AI seam's switch and its
  // intro holds the sweep, where the stage has already begun to bring it
  // back. Bounded here so a change that widened the gap shows up.
  const gapMid = { plan: fl, switchAt: SW, introAt: SW + INTRO_GAP_S };
  const gapHz = Math.abs(seamLanesAt(gapMid, SW + INTRO_GAP_S / 2).cutoffHz - plannedLaneValues(fl, INTRO_GAP_S / 2).cutoffHz);
  check('handover: inside the AI seam\'s 1 ms intro gap the sweep is off by under 1.5 Hz', INTRO_GAP_S <= 0.001 && gapHz < 1.5, `${gapHz.toFixed(3)} Hz`);
  const late = { plan: fl, switchAt: SW, introAt: SW + 2 };
  const endFl = plannedLaneValues(fl, -1e-6);
  const held = [0.001, 0.5, 1.999].every((d) => {
    const v = seamLanesAt(late, SW + d);
    return v.dry === endFl.dry && v.cutoffHz === endFl.cutoffHz;
  });
  check('handover: a Mix now seam holds the dry and the sweep until its intro', held);
  const lateEcho = { plan: e, switchAt: SW, introAt: SW + 2 };
  check('handover: the echo send still closes at the switch while the intro waits',
    Math.abs(seamLanesAt(lateEcho, SW).send - 0.8) < 1e-6
    && seamLanesAt(lateEcho, SW + 0.015).send > 0 && seamLanesAt(lateEcho, SW + 0.015).send < 0.8
    && seamLanesAt(lateEcho, SW + 0.04).send === 0 && seamLanesAt(lateEcho, SW + 1).send === 0);
  let introWorst = 0;
  for (let d = 0; d <= 4; d += 0.01) {
    const a = seamLanesAt(late, SW + 2 + d), b = plannedLaneValues(fl, d + INTRO_GAP_S);
    introWorst = Math.max(introWorst, Math.abs(a.dry - b.dry), Math.abs(a.cutoffHz - b.cutoffHz));
  }
  check('handover: the intro is drawn from when it started, not from the switch', introWorst < 1e-9, introWorst);
  // The new song arriving before the predicted switch starts the intro then
  // (startIntroNow, or a Mix now whose song changed mid-outro). Drawing the
  // outro on down to the switch would show the song leaving as it came back.
  // startIntroNow ramps from what the stage held at that moment, which is
  // what `introFrom` records; the plan's intro starts from the outro's floor,
  // and this case used to pin that: a fade 5.5 s into its 7 s outro sits at
  // about 0.33, and the drawing started its intro from 0.
  const { equalPowerAt: epa, drawnSwitchAt, AFTER_HOLD_S } = transitions;
  const fromF = { dry: plannedLaneValues(f, -1.5).dry, cutoffHz: FILTER_REST_HZ };
  const early = { plan: f, switchAt: SW, introAt: SW - 1.5, introFrom: fromF };
  const fIntroS = f.introMs / 1000;
  check('handover: an intro pulled in before the switch is drawn from when it started, from where the stage was',
    eqL(seamLanesAt(early, SW - 1), { dry: epa(fromF.dry, 1, 'in', (0.5 - AFTER_HOLD_S) / fIntroS), cutoffHz: FILTER_REST_HZ, send: 0 })
    && eqL(seamLanesAt(early, SW - 2), plannedLaneValues(f, -2))
    && fromF.dry > 0.3 && seamLanesAt(early, SW - 1.5 + 0.001).dry >= fromF.dry - 1e-9,
    `from ${fromF.dry.toFixed(3)}, 0.5 s in ${seamLanesAt(early, SW - 1).dry.toFixed(3)}`);
  // Mix now pressed 2 s into the AI's 9 s filter outro (skipNow), or a skip
  // landing there: the stage holds about 0.98 and 17 Hz, and the intro ramps
  // from those. Drawn from the plan it dived to 0.55 and jumped to 1.2 kHz
  // at the now line while the sound barely moved.
  const atMid = SW - 7;
  const fromMid = { dry: plannedLaneValues(fl, atMid - SW).dry, cutoffHz: plannedLaneValues(fl, atMid - SW).cutoffHz };
  const mid = { plan: fl, switchAt: SW, introAt: atMid, introFrom: fromMid };
  const flIntroS = fl.introMs / 1000;
  let midJump = 0;
  let midWorst = 0;
  for (let d = 0; d <= flIntroS + 0.5; d += 0.01) {
    const v = seamLanesAt(mid, atMid + d);
    const want = {
      dry: epa(fromMid.dry, 1, 'in', (d - AFTER_HOLD_S) / flIntroS),
      cutoffHz: fromMid.cutoffHz * (FILTER_REST_HZ / fromMid.cutoffHz) ** Math.min(1, d / flIntroS),
      send: 0,
    };
    midWorst = Math.max(midWorst, Math.abs(v.dry - want.dry), Math.abs(v.cutoffHz - want.cutoffHz));
  }
  {
    const before = seamLanesAt(mid, atMid - 1e-6);
    const after = seamLanesAt(mid, atMid);
    midJump = Math.max(Math.abs(before.dry - after.dry), Math.abs(before.cutoffHz - after.cutoffHz));
  }
  check('handover: an intro started mid-outro is drawn as startIntroNow plays it', midWorst < 1e-9, midWorst);
  check('handover: and it carries on from the outro at the now line, with no jump',
    fromMid.dry > 0.9 && fromMid.cutoffHz < 40 && midJump < 1e-3,
    `from ${fromMid.dry.toFixed(3)} / ${fromMid.cutoffHz.toFixed(1)} Hz, jump ${midJump.toExponential(1)}`);
  check('handover: it never dips to the plan\'s floor nor jumps to the sweep',
    [0, 0.5, 1, 2, 2.9].every((d) => { const v = seamLanesAt(mid, atMid + d); return v.dry >= fromMid.dry - 1e-9 && v.cutoffHz <= fromMid.cutoffHz + 1e-9; }));
  check('handover: back at rest once that intro has run', eqL(seamLanesAt(mid, atMid + flIntroS + 0.01), REST_LANES));
  // Mix now's own intro from a finished outro starts where the plan ends, so
  // recording what the stage held draws the same curve the plan does.
  const endAt = { dry: plannedLaneValues(fl, -1e-6).dry, cutoffHz: plannedLaneValues(fl, -1e-6).cutoffHz };
  let sameWorst = 0;
  for (let d = 0.01; d <= flIntroS; d += 0.01) {
    const a = seamLanesAt({ plan: fl, switchAt: SW, introAt: SW + 2, introFrom: endAt }, SW + 2 + d);
    const b = seamLanesAt(late, SW + 2 + d);
    sameWorst = Math.max(sameWorst, Math.abs(a.dry - b.dry), Math.abs(a.cutoffHz - b.cutoffHz) / b.cutoffHz);
  }
  check('handover: an intro from the outro\'s end draws as the plan does, within its 5 ms hold', sameWorst < 0.01, sameWorst.toFixed(5));
  check('handover: the switch is drawn where an early intro started, else where it was planned',
    drawnSwitchAt(early) === SW - 1.5 && drawnSwitchAt(mid) === atMid
    && drawnSwitchAt(late) === SW && drawnSwitchAt({ plan: f, switchAt: SW, introAt: SW + INTRO_GAP_S, introFrom: null }) === SW
    && drawnSwitchAt({ plan: f, switchAt: null, introAt: null, introFrom: null }) === null);
  const waiting = { plan: f, switchAt: SW, introAt: null };
  const endF = plannedLaneValues(f, -1e-6);
  check('handover: with no intro yet the outro end is held indefinitely',
    [0.5, 10, 600].every((d) => eqL(seamLanesAt(waiting, SW + d), { ...endF, send: 0 })));
  // Who owns a lane decides what is drawn ahead on it. A pad held when the
  // seam was scheduled is skipped by it, and let go mid-outro it is idle:
  // the plan's sweep on it is not scheduled, so drawing it would show a
  // sweep the stage never plays.
  const { laneAhead } = transitions;
  const skipped = { plan: fl, switchAt: SW, introAt: SW + INTRO_GAP_S };
  const midOutro = seamLanesAt(skipped, SW - 3);
  const echoMid = seamLanesAt({ plan: e, switchAt: SW, introAt: SW + INTRO_GAP_S }, SW - 0.5);
  check('handover: the plan really sweeps where these are taken', midOutro.cutoffHz > 100 && echoMid.send > 0.5,
    `${midOutro.cutoffHz.toFixed(0)} Hz, send ${echoMid.send}`);
  check('handover: a skipped pad lane, let go, draws at rest',
    laneAhead('filter', 'idle', midOutro, 640) === FILTER_REST_HZ && laneAhead('echo', 'idle', echoMid, 0.3) === 0);
  check('handover: a lane the AI owns draws the plan',
    laneAhead('filter', 'ai', midOutro, 640) === midOutro.cutoffHz && laneAhead('echo', 'ai', echoMid, 0.3) === echoMid.send);
  check('handover: a lane the hand owns draws where the hand has it',
    laneAhead('filter', 'hand', midOutro, 640) === 640 && laneAhead('echo', 'hand', echoMid, 0.3) === 0.3);
  check('handover: the volume lane is the plan whoever owns it',
    ['idle', 'ai', 'hand'].every((o) => laneAhead('volume', o, midOutro, 0.9) === midOutro.dry));
  check('handover: nothing on the stage draws at rest',
    eqL(seamLanesAt(null, SW), REST_LANES) && eqL(seamLanesAt({ plan: f, switchAt: null, introAt: null }, SW), REST_LANES)
    && eqL(seamLanesAt({ plan: null, switchAt: SW, introAt: null }, SW), REST_LANES));
}

console.log('\nThe changeover line');
{
  const { announce, spokenTitle } = commentary;
  const { scoreTransition } = mix;
  const candidate = ({ tonic = 0, minor = false, bpm = 120 } = {}) => ({
    key: tonic + (minor ? 12 : 0), keyConfidence: 1, bpm, bpmConfidence: 1, lufs: -14,
    shape10: new Array(10).fill(0),
  });
  check('line: a mix credit is not read out', spokenTitle('Need To Feel Loved - Adam K & Soha Vocal Mix') === 'Need To Feel Loved');
  check('line: nor a bracketed one', spokenTitle('Innerbloom (What So Not Remix)') === 'Innerbloom');
  check('line: a hyphen inside a word stays', spokenTitle('Run-DMC') === 'Run-DMC');
  check('line: a plain title is untouched', spokenTitle('blanc') === 'blanc');

  const line = announce(
    scoreTransition(candidate(), candidate({ bpm: 113 })),
    { camelot: '8B', key: 0, bpm: 113 },
    'Fade - Original Mix',
    'Alex Lustig',
  );
  check('line: names the song and its artist', line.startsWith('Next, Fade by Alex Lustig'), line);
  check('line: gives the key and tempo facts', line.includes('same key') && line.includes('seven BPM down'), line);
  check('line: is one sentence', (line.match(/\./g) || []).length === 1 && line.endsWith('.'), line);
}

// ── Key wheel ────────────────────────────────────────────────────────────
{
  const { parseCamelot, wheelAngleRad, wheelPath, wheelPulseLevel, RELATION_RUNGS, relationAlpha } = wheel;
  const P = (c) => parseCamelot(c);
  const names = (path) => (path ? path.map((p) => `${p.num}${p.letter}`) : null);
  const pathIs = (a, b, want) => {
    const got = names(wheelPath(P(a), P(b)));
    return JSON.stringify(got) === JSON.stringify(want);
  };
  const pathOf = (a, b) => JSON.stringify(names(wheelPath(P(a), P(b))));

  const p11 = P('11A');
  check('wheel: parses 11A', p11 && p11.num === 11 && p11.letter === 'A');
  check('wheel: parses 1B and 12B', P('1B')?.num === 1 && P('12B')?.letter === 'B');
  check('wheel: rejects 13A', parseCamelot('13A') === null);
  check('wheel: rejects 0A, 11C, empty, 1.5A, 11a, 01A',
    ['0A', '11C', '', '1.5A', '11a', '01A'].every((c) => parseCamelot(c) === null));
  check('wheel: rejects a non-string', parseCamelot(null) === null && parseCamelot(8) === null);

  check('wheel: 12 is at the top', wheelAngleRad(12) === -Math.PI / 2);
  check('wheel: 3 is at the right and 6 at the bottom (clockwise)',
    Math.abs(wheelAngleRad(3)) < 1e-12 && Math.abs(wheelAngleRad(6) - Math.PI / 2) < 1e-12);

  check('wheel: one step clockwise', pathIs('11A', '12A', ['11A', '12A']), pathOf('11A', '12A'));
  check('wheel: wraps past 12', pathIs('12A', '1A', ['12A', '1A']), pathOf('12A', '1A'));
  check('wheel: the relative key is one letter change', pathIs('8A', '8B', ['8A', '8B']), pathOf('8A', '8B'));
  check('wheel: the relative key the other way', pathIs('8B', '8A', ['8B', '8A']), pathOf('8B', '8A'));
  check('wheel: the same key is that key alone', pathIs('5B', '5B', ['5B']), pathOf('5B', '5B'));
  check('wheel: a tie goes clockwise 3A to 9A',
    pathIs('3A', '9A', ['3A', '4A', '5A', '6A', '7A', '8A', '9A']), pathOf('3A', '9A'));
  check('wheel: a tie goes clockwise 9A to 3A, across 12',
    pathIs('9A', '3A', ['9A', '10A', '11A', '12A', '1A', '2A', '3A']), pathOf('9A', '3A'));
  check('wheel: counter-clockwise when shorter', pathIs('3A', '1A', ['3A', '2A', '1A']), pathOf('3A', '1A'));
  check('wheel: counter-clockwise across 12', pathIs('2B', '11B', ['2B', '1B', '12B', '11B']), pathOf('2B', '11B'));
  check('wheel: steps then the letter', pathIs('11A', '1B', ['11A', '12A', '1A', '1B']), pathOf('11A', '1B'));
  check('wheel: letter change keeps the walk on the first ring',
    pathIs('11B', '1A', ['11B', '12B', '1B', '1A']), pathOf('11B', '1A'));
  check('wheel: path is never longer than 7 numbers plus a letter step', (() => {
    for (let a = 1; a <= 12; a++) for (let b = 1; b <= 12; b++)
      if (wheelPath({ num: a, letter: 'A' }, { num: b, letter: 'B' }).length > 8) return false;
    return true;
  })());

  const ramp = new Float64Array(100).map((_, i) => (i % 10 === 0 ? 4 : 0.2));
  const spiking = Float64Array.from(ramp); spiking.fill(0.1, 95); spiking[99] = 4;
  const lateQuiet = Float64Array.from(ramp); lateQuiet.fill(0.1, 90);
  check('wheel pulse: null envelope is no pulse', wheelPulseLevel(null) === null);
  check('wheel pulse: a silent buffer is no pulse', wheelPulseLevel(new Float64Array(50)) === null);
  check('wheel pulse: a fresh onset reads full', wheelPulseLevel(spiking) === 1);
  check('wheel pulse: a decayed tail reads low', wheelPulseLevel(lateQuiet) < 0.05, String(wheelPulseLevel(lateQuiet)));
  check('wheel pulse: an empty array is no pulse', wheelPulseLevel(new Float64Array(0)) === null);

  check('wheel: rung counts are the row ladder\'s',
    RELATION_RUNGS.same === 4 && RELATION_RUNGS.relative === 4 && RELATION_RUNGS.neighbour === 3
    && RELATION_RUNGS.near === 2 && RELATION_RUNGS.clash === 1 && RELATION_RUNGS.unknown === 0);
  check('wheel: closer relations are brighter and a clash is dimmest placed',
    relationAlpha('same') > relationAlpha('neighbour') && relationAlpha('neighbour') > relationAlpha('near')
    && relationAlpha('near') > relationAlpha('clash') && relationAlpha('clash') > 0);
}

// ── Mix controls ─────────────────────────────────────────────────────────
{
  const {
    INITIAL_MIX, mixReduce, handLanes, anyLatched, lanesForStyle,
    mixNowBlock, mixNowMode, mixNowSchedule, mixNowStep, overlayMayClose, upNextPick, mixQueueFacts,
    appQueuedAdd, appQueuedAhead, appQueuedAfterRead, APP_QUEUED_SETTLE_MS,
  } = mixControls;
  const run = (events, from = INITIAL_MIX) => events.reduce(mixReduce, from);
  const ev = {
    ai: (...lanes) => ({ kind: 'aiScheduled', lanes }),
    down: (lane) => ({ kind: 'padDown', lane }),
    up: (lane) => ({ kind: 'padUp', lane }),
    intro: (endsAt) => ({ kind: 'introStarted', endsAt }),
    tick: (now) => ({ kind: 'tick', now }),
    kill: (band) => ({ kind: 'toggleKill', band }),
  };
  const noKills = { low: false, mid: false, high: false };

  check('mix: the AI takes idle lanes', run([ev.ai('filter')]).lanes.filter.kind === 'ai');
  {
    const s = run([ev.down('filter'), ev.ai('filter')]);
    check('mix: the AI never takes a held lane',
      s.lanes.filter.kind === 'hand' && s.lanes.filter.held === true && handLanes(s).has('filter'));
  }
  {
    const s = run([ev.ai('echo'), ev.down('echo')]);
    check('mix: grabbing an AI lane makes it yours',
      s.lanes.echo.kind === 'hand' && s.lanes.echo.held === true && s.lanes.echo.fromAi === true);
    const u = mixReduce(mixReduce(s, ev.intro(10)), ev.up('echo'));
    check('mix: released mid-handover it stays yours',
      u.lanes.echo.kind === 'hand' && u.lanes.echo.held === false && handLanes(u).has('echo'));
  }
  check('mix: released with no handover it goes idle',
    run([ev.down('filter'), ev.up('filter')]).lanes.filter.kind === 'idle');
  check('mix: a pad on an idle lane released during a seam goes idle',
    run([ev.intro(10), ev.down('filter'), ev.up('filter')]).lanes.filter.kind === 'idle'
    && run([{ kind: 'aiScheduled', lanes: [] }, ev.down('filter'), ev.up('filter')]).lanes.filter.kind === 'idle');
  {
    // A released hand lane (fromAi) and an AI lane and a held lane going into the intro.
    const base = run([ev.ai('echo', 'filter'), ev.down('echo'), ev.intro(10)]);
    const ended = mixReduce(base, ev.tick(10.01));
    check('mix: the end of the intro hands everything back',
      ended.lanes.filter.kind === 'idle' && ended.seam.kind === 'none'
      && ended.lanes.echo.kind === 'hand' && ended.lanes.echo.held === true);
    const rel = run([ev.up('echo'), ev.tick(10.01)], base);
    check('mix: the end of the intro idles a released hand lane', rel.lanes.echo.kind === 'idle' && rel.seam.kind === 'none');
    check('mix: tick at exactly endsAt ends the intro', mixReduce(base, ev.tick(10)).seam.kind === 'none');
    check('mix: tick before endsAt changes nothing', mixReduce(base, ev.tick(9.99)).seam.kind === 'intro');
    const sched = run([ev.ai('filter')]);
    check('mix: tick with a scheduled or absent seam is a no-op',
      mixReduce(sched, ev.tick(99)).lanes.filter.kind === 'ai' && mixReduce(sched, ev.tick(99)).seam.kind === 'scheduled'
      && mixReduce(INITIAL_MIX, ev.tick(99)).seam.kind === 'none');
    const cancelled = mixReduce(run([ev.ai('filter', 'echo'), ev.down('echo'), ev.up('echo')]), { kind: 'aiCancelled' });
    check('mix: a cancelled handover hands back too',
      cancelled.lanes.filter.kind === 'idle' && cancelled.lanes.echo.kind === 'idle' && cancelled.seam.kind === 'none');
    const heldCancel = run([ev.ai('echo'), ev.down('echo'), { kind: 'aiCancelled' }]);
    check('mix: a cancel leaves a held pad', heldCancel.lanes.echo.kind === 'hand' && heldCancel.lanes.echo.held === true);
    const bare = mixReduce(INITIAL_MIX, { kind: 'aiCancelled' });
    check('mix: a cancel with no seam is a no-op', bare.seam.kind === 'none' && bare.lanes.filter.kind === 'idle');
    check('mix: a cancel still releases a stale released hand lane',
      mixReduce({ ...INITIAL_MIX, lanes: { ...INITIAL_MIX.lanes, filter: { kind: 'hand', held: false, fromAi: true } } }, { kind: 'aiCancelled' }).lanes.filter.kind === 'idle');
  }
  check('mix: introStarted from none sets the intro',
    (() => { const s = mixReduce(INITIAL_MIX, ev.intro(7)); return s.seam.kind === 'intro' && s.seam.endsAt === 7; })());
  {
    // The path that depends on fromAi: a pad held across the whole seam.
    const s = run([ev.ai('echo'), ev.down('echo'), ev.intro(10), ev.tick(10.5)]);
    check('mix: a pad held across the seam stays held after the intro',
      s.lanes.echo.kind === 'hand' && s.lanes.echo.held === true && s.seam.kind === 'none');
    const u = mixReduce(s, ev.up('echo'));
    check('mix: and goes idle on release once the seam is over', u.lanes.echo.kind === 'idle');
  }
  check('mix: aiScheduled leaves a released hand lane yours',
    run([ev.ai('echo'), ev.down('echo'), ev.intro(10), ev.up('echo'), ev.ai('echo')]).lanes.echo.kind === 'hand');
  check('mix: aiScheduled leaves an older ai lane outside its list alone',
    run([ev.ai('filter'), ev.ai('echo')]).lanes.filter.kind === 'ai');
  check('mix: padUp on an idle lane is a no-op', mixReduce(INITIAL_MIX, ev.up('echo')).lanes.echo.kind === 'idle');
  {
    const on = mixReduce(INITIAL_MIX, ev.kill('low'));
    check('mix: kills latch', on.kills.low === true && mixReduce(on, ev.kill('low')).kills.low === false);
  }
  check('mix: a song change clears every kill, only the kills',
    (() => {
      const s = run([ev.kill('low'), ev.kill('high'), ev.down('filter'), ev.intro(5), { kind: 'songChanged' }]);
      return JSON.stringify(s.kills) === JSON.stringify(noKills)
        && s.lanes.filter.kind === 'hand' && s.lanes.filter.held === true && s.seam.kind === 'intro';
    })());
  check('mix: releaseAll clears kills and hand lanes',
    (() => {
      const s = run([ev.kill('mid'), ev.down('filter'), ev.ai('echo'), ev.intro(5), { kind: 'releaseAll' }]);
      return JSON.stringify(s.kills) === JSON.stringify(noKills) && s.lanes.filter.kind === 'idle'
        && s.lanes.echo.kind === 'ai' && s.seam.kind === 'intro' && handLanes(s).size === 0;
    })());
  check('mix: releaseAll idles a released hand lane too',
    run([ev.ai('echo'), ev.down('echo'), ev.intro(5), ev.up('echo'), { kind: 'releaseAll' }]).lanes.echo.kind === 'idle');
  check('mix: anyLatched sees kills and held pads, not released ones',
    !anyLatched(INITIAL_MIX)
    && anyLatched(run([ev.kill('low')]))
    && anyLatched(run([ev.down('echo')]))
    && !anyLatched(run([ev.down('echo'), ev.up('echo')]))
    && !anyLatched(run([ev.ai('echo'), ev.down('echo'), ev.intro(5), ev.up('echo')])));
  check('mix: lanes per style',
    lanesForStyle('fade').length === 0
    && lanesForStyle('filter').join() === 'filter'
    && lanesForStyle('echo').join() === 'echo');

  const clear = { hasStage: true, playing: true, hasPick: true, learnerBusy: false, stemsOpen: false, skipUnsettled: false, queuedByHand: false, queueing: false, mixing: false, switchInMs: 60_000 };
  const REASONS = [
    ['hasStage', false, 'Live audio is off'],
    ['playing', false, 'Nothing playing'],
    ['hasPick', false, 'No pick yet'],
    ['learnerBusy', true, 'Paused while Learn playlists runs'],
    // Stems plays the sound D late, and the outro is timed from live playback.
    ['stemsOpen', true, 'Paused while Stems is open'],
    // A skip Spotify never answered can still land. Pressed again, a second
    // `next` went out on top of it and skipped past the pick.
    ['skipUnsettled', true, 'Waiting to see if the last skip lands'],
    ['queuedByHand', true, 'Songs you queued play first'],
    ['queueing', true, 'Queueing the pick\u2026'],
    ['mixing', true, 'Already mixing'],
    ['switchInMs', 100, 'Too close to the end'],
  ];
  check('mix now: block reasons in order',
    REASONS.every(([k, v, text]) => mixNowBlock({ ...clear, [k]: v }) === text));
  {
    // Cumulative, lowest priority first: each step adds a higher blocker, so
    // every adjacent pair must resolve to the higher one.
    let facts = { ...clear };
    let orderOk = true;
    for (let i = REASONS.length - 1; i >= 0; i--) {
      const [k, v, text] = REASONS[i];
      facts = { ...facts, [k]: v };
      if (mixNowBlock(facts) !== text) orderOk = false;
    }
    check('mix now: with every blocker on, each higher one wins in turn', orderOk);
  }
  check('mix now: NaN switch time blocks, it does not enable', mixNowBlock({ ...clear, switchInMs: NaN }) === 'Too close to the end');
  check('mix: aiScheduled during an intro takes idle lanes and keeps the intro',
    (() => { const s = run([ev.intro(10), ev.ai('filter')]); return s.lanes.filter.kind === 'ai' && s.seam.kind === 'intro' && s.seam.endsAt === 10; })());
  check('mix now: nothing blocks when all is clear', mixNowBlock(clear) === null);
  check('mix now: two reasons true report the earlier one',
    mixNowBlock({ ...clear, mixing: true, playing: false }) === 'Nothing playing'
    && mixNowBlock({ ...clear, switchInMs: 0, queueing: true }) === 'Queueing the pick\u2026');
  check('mix now: 299 ms is too close, 300 is not',
    mixNowBlock({ ...clear, switchInMs: 299 }) === 'Too close to the end' && mixNowBlock({ ...clear, switchInMs: 300 }) === null);
  check('mix now: Infinity (no switch time known) does not block',
    mixNowBlock({ ...clear, switchInMs: Infinity }) === null);
  check('mix now: a switch already passed is too close',
    mixNowBlock({ ...clear, switchInMs: -50 }) === 'Too close to the end');

  check('mix now: nothing scheduled is fresh', mixNowMode({ aiSwitchAtS: null, aiOutroS: 7, nowS: 100 }) === 'fresh');
  check('mix now: an AI seam not yet audible is replaced', mixNowMode({ aiSwitchAtS: 120, aiOutroS: 7, nowS: 100 }) === 'replaceScheduled');
  check('mix now: an AI outro already running skips now',
    mixNowMode({ aiSwitchAtS: 120, aiOutroS: 7, nowS: 115 }) === 'skipNow'
    && mixNowMode({ aiSwitchAtS: 120, aiOutroS: 7, nowS: 113 }) === 'skipNow'
    && mixNowMode({ aiSwitchAtS: 120, aiOutroS: 7, nowS: 125 }) === 'skipNow');

  {
    const fade = transitions.planSeam('fade', 120);
    const noEnd = Number.POSITIVE_INFINITY;
    const sch = mixNowSchedule(5, fade, 0, noEnd);
    check('mix now: with no measured latency the skip goes at the end of the outro', sch.outroEndS === 12 && sch.sendNextAtS === 12, JSON.stringify(sch));
    const lat = mixNowSchedule(5, fade, 20_000, noEnd);
    check('mix now: a latency longer than the outro sends now', lat.sendNextAtS === 5 && lat.outroEndS === 12, JSON.stringify(lat));
    check('mix now: a latency inside the outro sends early',
      mixNowSchedule(5, fade, 500, noEnd).sendNextAtS === 11.5);
    // An outro that would outlast the song ends at Spotify's own switch:
    // left running, it fades the pick's opening until the poll sees it.
    const short = mixNowSchedule(5, fade, 0, 3_000);
    check('mix now: an outro longer than the song ends at the natural switch',
      short.outroEndS === 8 && short.sendNextAtS === 8, JSON.stringify(short));
    check('mix now: an outro that fits is not shortened',
      mixNowSchedule(5, fade, 0, 7_000).outroEndS === 12 && mixNowSchedule(5, fade, 0, 30_000).outroEndS === 12);
    const passed = mixNowSchedule(5, fade, 0, -500);
    check('mix now: a natural switch already passed gets the shortest outro, not a negative one',
      Math.abs(passed.outroEndS - 5.05) < 1e-9 && passed.sendNextAtS === passed.outroEndS, JSON.stringify(passed));
  }
  const far = Number.POSITIVE_INFINITY;
  check('mix now: a skip made elsewhere abandons ours',
    mixNowStep({ forTrackId: 'a', playingId: 'b', playing: true, naturalSwitchInMs: far }) === 'abandon'
    && mixNowStep({ forTrackId: 'a', playingId: null, playing: true, naturalSwitchInMs: far }) === 'abandon');
  check('mix now: a pause abandons ours',
    mixNowStep({ forTrackId: 'a', playingId: 'a', playing: false, naturalSwitchInMs: far }) === 'abandon');
  check('mix now: otherwise the skip goes',
    mixNowStep({ forTrackId: 'a', playingId: 'a', playing: true, naturalSwitchInMs: 30_000 }) === 'sendNext');
  {
    // The outro outlasted the song. A skip sent after Spotify has already
    // moved onto the queued pick, before the poll has seen it, skips the pick.
    const { NATURAL_SWITCH_MARGIN_MS } = mixControls;
    const at = (naturalSwitchInMs, o = {}) =>
      mixNowStep({ forTrackId: 'a', playingId: 'a', playing: true, naturalSwitchInMs, ...o });
    check('mix now: the margin is 1 s', NATURAL_SWITCH_MARGIN_MS === 1_000, String(NATURAL_SWITCH_MARGIN_MS));
    check('mix now: Spotify moving on within the margin is ridden, not skipped', at(1_000) === 'ride');
    check('mix now: just outside the margin the skip goes', at(1_001) === 'sendNext');
    check('mix now: a natural switch already passed is ridden', at(-500) === 'ride');
    check('mix now: an unknown switch time sends the skip', at(far) === 'sendNext');
    check('mix now: a song that changed abandons rather than rides',
      at(500, { playingId: 'b' }) === 'abandon' && at(500, { playingId: null }) === 'abandon');
    check('mix now: a pause abandons rather than rides', at(500, { playing: false }) === 'abandon');
  }

  // One song is next, and the deck, the handover view, the wheel and Mix now
  // all read it. Its rungs, highest first.
  {
    const full = (o) => upNextPick({ run: null, planQueued: null, appQueued: null, autoOn: false, autoPick: null, best: null, ...o });
    const nx = (o) => full(o).pick;
    check('up next: Mix now\'s pick while it runs, over a re-ranked best and over Auto DJ',
      nx({ run: 'X', best: 'Y' }) === 'X' && nx({ run: 'X', planQueued: 'Q', appQueued: 'E', autoOn: true, autoPick: 'A' }) === 'X');
    check('up next: a pick Auto DJ queued, with Auto DJ off as well as on',
      nx({ planQueued: 'Q', best: 'Y' }) === 'Q' && nx({ planQueued: 'Q', autoOn: true, autoPick: 'A' }) === 'Q');
    // SYS-B1: Mix now queued E, the listener started another song in
    // Spotify, and E is still next in Spotify's queue. Without this rung the
    // deck named the new song's best fit, and Mix now queued that behind E
    // (the skip played E) or queued E a second time.
    check('up next: a song the app queued earlier and has not played, after a queued plan pick',
      nx({ appQueued: 'E', best: 'Y' }) === 'E' && nx({ appQueued: 'E', autoOn: true, autoPick: 'A' }) === 'E'
      && nx({ planQueued: 'Q', appQueued: 'E' }) === 'Q');
    check('up next: Auto DJ\'s pick with it on, even with none yet',
      nx({ autoOn: true, autoPick: 'A', best: 'Y' }) === 'A' && nx({ autoOn: true, best: 'Y' }) === null);
    check('up next: otherwise the best fit', nx({ best: 'Y' }) === 'Y' && nx({}) === null);
    // The host card says where the song came from, and "the best fit" only
    // when it is (RR2-N2).
    check('up next: says where it came from',
      full({ run: 'X' }).from === 'mix' && full({ planQueued: 'Q' }).from === 'plan' && full({ appQueued: 'E' }).from === 'queued'
      && full({ autoOn: true, autoPick: 'A' }).from === 'auto' && full({ best: 'Y' }).from === 'best' && full({}).from === 'best');
  }
  {
    // The session-wide record of what the app put in Spotify's queue.
    const e = (id, atMs = 0, ids = [id]) => ({ id, ids, pick: id, atMs });
    const idsOf = (l) => l.map((x) => x.id).join();
    let l = appQueuedAdd([], e('A'));
    l = appQueuedAdd(l, e('B'));
    check('app queued: kept in the order Spotify took them', idsOf(l) === 'A,B');
    check('app queued: one entry per song, however it was found queued', appQueuedAdd(l, e('A', 5)) === l);
    check('app queued: an entry leaves when its song starts', idsOf(appQueuedAhead(l, ['A'])) === 'B' && idsOf(appQueuedAhead(l, ['B'])) === 'A');
    check('app queued: another song starting leaves the list as it was, the same list', appQueuedAhead(l, ['Z']) === l);
    check('app queued: a song relinked for this market starts under either id',
      appQueuedAhead([e('P', 0, ['P', 'M'])], ['M']).length === 0 && appQueuedAhead([e('P', 0, ['P', 'M'])], ['P']).length === 0);
    const S = APP_QUEUED_SETTLE_MS;
    check('app queued: a fresh read that no longer lists a song shows it gone',
      idsOf(appQueuedAfterRead(l, { ids: ['B', 'n9'], sentAtMs: S })) === 'B');
    // Spotify applies commands out of order: a read sent straight after the
    // add does not list it yet, and dropping it let Mix now queue it again.
    check('app queued: a read sent before the add has settled proves nothing',
      appQueuedAfterRead([e('A', 1_000)], { ids: [], sentAtMs: 1_000 + S - 1 }).length === 1
      && appQueuedAfterRead([e('A', 1_000)], { ids: [], sentAtMs: 1_000 + S }).length === 0);
    check('app queued: a read that lists everything leaves the same list', appQueuedAfterRead(l, { ids: ['A', 'B'], sentAtMs: S }) === l);
    check('app queued: listed under its relinked id is still listed',
      appQueuedAfterRead([e('P', 0, ['P', 'M'])], { ids: ['M'], sentAtMs: S }).length === 1);
  }
  {
    const qf = (o) => mixQueueFacts({ pickId: 'X', planQueuedId: null, handIds: [], appIds: [], maybeIds: [], upNextCount: 0, waitingCount: 0, handedOff: false, ...o });
    const is = (r, a, m, h) => r.alreadyQueued === a && r.pickMaybeQueued === m && r.queuedByHand === h;
    check('queue facts: nothing known, nothing queued', is(qf({}), false, false, false));
    // Auto DJ queued X, was switched off, and Mix now was pressed on X. Read
    // only with Auto DJ on, X went to Spotify a second time.
    check('queue facts: Auto DJ\'s queued pick is already queued, whoever switched it off', is(qf({ planQueuedId: 'X' }), true, false, false));
    check('queue facts: a pick queued from the panel is already queued', is(qf({ handIds: ['X'] }), true, false, false));
    check('queue facts: the pick\'s own timed-out add is asked about, and is not ahead of it',
      is(qf({ maybeIds: ['X'], handedOff: true }), false, true, false));
    check('queue facts: the hand-off made for the pick is not a song ahead of it',
      is(qf({ planQueuedId: 'X', handedOff: true }), true, false, false) && is(qf({ handIds: ['X'], handedOff: true }), true, false, false));
    check('queue facts: a hand-off for anything else is',
      is(qf({ handedOff: true }), false, false, true));
    check('queue facts: another song queued or timed out from the panel is ahead of it',
      qf({ handIds: ['Y'] }).queuedByHand && qf({ maybeIds: ['Y'] }).queuedByHand && qf({ handIds: ['X', 'Y'] }).queuedByHand);
    check('queue facts: Up Next and songs sent straight to Spotify are ahead of it',
      qf({ upNextCount: 1 }).queuedByHand && qf({ waitingCount: 2 }).queuedByHand);
    check('queue facts: a queued plan pick that is not this one does not make this one queued',
      !qf({ planQueuedId: 'Q' }).alreadyQueued);
    check('queue facts: with no pick nothing is already queued, and anything known is ahead', is(qf({ pickId: null, planQueuedId: 'Q', maybeIds: ['Q'] }), false, false, true));
    // SYS-B1, RR2-O1: queued after another song, or by an Auto DJ switched
    // off before Spotify answered, and still to play.
    check('queue facts: a song the app queued earlier and has not played is already queued',
      is(qf({ appIds: ['X'] }), true, false, false));
    check('queue facts: one queued earlier and ahead of the pick is ahead of it',
      is(qf({ appIds: ['E'] }), false, false, true) && is(qf({ appIds: ['E', 'X'] }), true, false, true));
    check('queue facts: one queued earlier behind the pick is not ahead of it',
      is(qf({ appIds: ['X', 'E'] }), true, false, false));
    check('queue facts: a known queued song beats asking about a timed-out add of it',
      is(qf({ appIds: ['X'], maybeIds: ['X'] }), true, false, false));
  }

  // Today's rules, inlined from SpotifySection.requestOverlayClose.
  const today = ({ autoOn, djShowing, stage }) => {
    if (autoOn && djShowing) return false;
    if (stage) return false;
    return true;
  };
  let rowsOk = true;
  let latchedOk = true;
  for (const autoOn of [false, true]) for (const djShowing of [false, true]) for (const stage of [false, true]) {
    const f = { autoOn, djShowing, stage, latched: false };
    if (overlayMayClose(f) !== today(f)) rowsOk = false;
    if (overlayMayClose({ ...f, latched: true }) !== false) latchedOk = false;
  }
  check('overlay: today\'s rules are kept', rowsOk);
  check('overlay: a latched control keeps it open', latchedOk);
}

// ── Kinetic lyrics ───────────────────────────────────────────────────────
{
  const {
    countSyllables, splitWords, guessWordStarts, timeLine, wordFill, wordPop,
    findVocalOnset, startClock, onVocalOnset,
    LINE_FILL, MAX_SYLLABLE_S, ONSET_LATE_S, ONSET_EARLY_S,
  } = words;
  const { parseLrc } = lrc;
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const rising = (xs) => xs.every((x, i) => i === 0 || x >= xs[i - 1]);

  const sy = { the: 1, time: 1, love: 1, light: 1, little: 2, particular: 4, "don't": 1, '123': 1, be: 1 };
  check('syllables: common words count the way they are sung',
    Object.entries(sy).every(([w, n]) => countSyllables(w) === n),
    Object.entries(sy).map(([w]) => `${w}=${countSyllables(w)}`).join(' '));
  check('syllables: Hangul counts one per block', countSyllables('사랑해') === 3);

  const hold = splitWords('Hold the  light ');
  check('words: split on spaces, the last has none after it',
    hold.map((w) => w.text).join('|') === 'Hold|the|light' && hold.map((w) => w.spaceAfter).join() === 'true,true,false');
  const ja = splitWords('夜に駆ける');
  check('words: Japanese splits per character, with no spaces put in',
    ja.length === 5 && ja.every((w) => !w.spaceAfter));

  // The guess.
  const line = splitWords('Paper lanterns over the water');
  const g = guessWordStarts(line, 10, 14);
  check('guess: the first word starts with the line', near(g.starts[0], 10));
  check('guess: starts never go backwards', rising(g.starts));
  check('guess: words fill most of the gap and stop short of the next line',
    near(g.end, 10 + 4 * LINE_FILL), `end ${g.end.toFixed(2)}`);
  const longer = guessWordStarts(line, 10, 60);
  const syl = line.reduce((s, w) => s + w.syllables, 0);
  check('guess: a long instrumental gap does not stretch the words across it',
    near(longer.end, 10 + syl * MAX_SYLLABLE_S), `end ${longer.end.toFixed(2)}`);
  const lastLine = guessWordStarts(line, 10, null);
  check('guess: the last line still ends', Number.isFinite(lastLine.end) && lastLine.end > 10);
  // "Paper" (2) gets twice the time of "the" (1).
  const d = (i) => g.starts[i + 1] - g.starts[i];
  check('guess: longer words get more time', near(d(0), 2 * d(3)), `${d(0).toFixed(3)} vs ${d(3).toFixed(3)}`);

  // Word-tagged LRC.
  const tagged = parseLrc('[00:12.00]<00:12.00>Hold <00:12.50>the <00:12.80>light <00:13.40>\n[00:14.00]Plain line');
  check('lrc: word tags never reach the text', tagged[0].text === 'Hold the light', JSON.stringify(tagged[0].text));
  check('lrc: a plain line is untouched', tagged[1].text === 'Plain line' && tagged[1].segments === undefined);
  const tl = timeLine(tagged[0], tagged[1].time);
  check('lrc: tagged words start exactly on their tags',
    tl.starts.length === 3 && near(tl.starts[0], 12) && near(tl.starts[1], 12.5) && near(tl.starts[2], 12.8),
    tl.starts.join());
  check('lrc: the closing tag ends the last word', near(tl.end, 13.4), `${tl.end}`);
  check('lrc: tagged words keep their spaces', tl.words.map((w) => w.spaceAfter).join() === 'true,true,false');
  const glued = parseLrc('[00:05.00]<00:05.00>Hey<00:05.40> <00:05.60>you');
  const gl = timeLine(glued[0], null);
  check('lrc: a space in its own segment still separates words',
    glued[0].text === 'Hey you' && gl.words.length === 2 && gl.words[0].spaceAfter, JSON.stringify(gl.words));

  // Drawing.
  check('fill: dark before its start, lit after its fade',
    wordFill([1, 2], 3, 0, 0.9) === 0 && wordFill([1, 2], 3, 0, 1.5) === 1);
  check('fill: a fast word lights within its own length',
    wordFill([1, 1.1], 1.2, 0, 1.1) === 1);
  check('pop: only from the word\'s start, and gone in half a second',
    wordPop(2, 1.9) === 0 && near(wordPop(2, 2), 1) && wordPop(2, 2.5) < 0.05);

  // The singer's onsets. Peaks per 10 ms point, newest at age 0.
  const env = (fn) => (age) => fn(age);
  const db = (x) => Math.pow(10, x / 20);
  check('vocal onset: silence has none', findVocalOnset(env(() => db(-80)), 10, 6) === -1);
  check('vocal onset: a steady voice has none', findVocalOnset(env(() => db(-20)), 10, 6) === -1);
  check('vocal onset: a jump from quiet is found, and dated where it began',
    findVocalOnset(env((a) => (a <= 3 ? db(-18) : db(-50))), 10, 6) === 3);
  check('vocal onset: a jump that stays under the floor is breath, not a word',
    findVocalOnset(env((a) => (a <= 3 ? db(-45) : db(-70))), 10, 6) === -1);

  // The Stems player is fed ahead of the capture compensation, so at 50% on
  // the Mac's slider a vocal peaking at -12 dBFS arrives at -44, under the
  // floor, and only counts once the 32 dB is added back.
  check('vocal onset: found at half volume once the slider is added back',
    findVocalOnset(env((a) => (a <= 3 ? db(-12 - 32) : db(-64))), 10, 6, 32) === 3 &&
      findVocalOnset(env((a) => (a <= 3 ? db(-12 - 32) : db(-64))), 10, 6, 0) === -1);
  // One rise, seen in three batches of 5 points as the envelope arrives. The
  // caller hands over only the new points each time.
  {
    const riseAt = 12; // points since the start of the recording
    const series = (n) => (age) => (n - 1 - age >= riseAt ? db(-18) : db(-50));
    const reports = [15, 20, 25].map((n) => findVocalOnset(series(n), 10, 5));
    check('vocal onset: a rise is reported once, not again as it ages',
      reports.filter((a) => a >= 0).length === 1, reports.join());
  }
  const clock = startClock([0, 1, 2, 3], 4);
  const ahead = onVocalOnset(clock, 1.2);
  check('stems: the guess lit a word early, so the words after it wait',
    near(ahead.starts[1], 1) && near(ahead.starts[2], 2.2) && near(ahead.starts[3], 3.2) && ahead.heard[1] !== null,
    ahead.starts.join());
  const behind = onVocalOnset(clock, 1.0 + ONSET_LATE_S + 0.4);
  check('stems: the singer is ahead of the guess, so the next word comes early',
    near(behind.starts[2], 1.0 + ONSET_LATE_S + 0.4) && behind.heard[2] !== null, behind.starts.join());
  const far = startClock([0, 3], 4);
  check('stems: an onset far before the next word is ignored',
    onVocalOnset(far, 3 - ONSET_EARLY_S - 0.5) === far);
  // Word 1 is heard at 1.05. An onset 0.15 s later is inside ONSET_EARLY_S
  // of word 2, so only the hold keeps it from being taken for word 2.
  const confirmed = onVocalOnset(startClock([0, 1, 1.5], 2), 1.05);
  const syllable = onVocalOnset(confirmed, 1.2);
  check('stems: a long word\'s second syllable is not taken for the next word',
    syllable === confirmed, syllable.starts.join());
  // Word 1 was guessed at 1.0 and heard at 1.3, so word 2 is pushed from 2.0
  // to 2.3, past this line's end at 2.1.
  // Word 1 guessed at 1.0, heard at 1.3. A second onset 0.15 s later is the
  // same word's next syllable: the hold runs from when it was heard.
  {
    const late = onVocalOnset(startClock([0, 1, 1.5], 2), 1.3);
    const again = onVocalOnset(late, 1.45);
    check('stems: the hold runs from when a late word was heard, not from its guess',
      again === late, again.starts.join());
  }
  const shuffled = timeLine(parseLrc('[00:10.00]<00:12.50>Hold <00:12.00>the <00:13.00>light')[0], 15);
  check('lrc: tags out of order still give starts that never go back',
    rising(shuffled.starts), shuffled.starts.join());
  const pushed = onVocalOnset(startClock([0, 1, 2], 2.1), 1.3);
  check('stems: pushed words never pass the end of the line',
    pushed.heard[1] !== null && near(pushed.starts[2], 2.1), pushed.starts.join());
}

cleanup();

console.log(
  failures === 0
    ? '\nAll enhancer DSP checks passed.\n'
    : `\n${failures} enhancer DSP check(s) FAILED.\n`,
);
process.exit(failures === 0 ? 0 : 1);

/*
 * The demo preset — the one place the README's and the site's demo state
 * lives. Change the look of every showcased still and the tour here, not in
 * the scenes.
 *
 * `npm run demos` seeds this into storage before the app's first render (via
 * scripts/capture/shim.js), and `npm run demos:real` applies the display half
 * of it to the user's own running app.
 */

// ── Look ──────────────────────────────────────────────────────────────────
// Flat keys, the way capture scenes declare them: shim.js splits the
// per-style knobs into av.settings.v3's nested profiles.

export const LOOK = {
  waveformStyle: 'particles',
  palette: 'aurora',
  // The covers in scripts/capture/covers were picked to tint well, so the
  // theme follows whatever is playing — which is how the app is meant to be
  // seen, and what makes switching playlists visibly re-theme the window.
  autoTintFromAlbumArt: true,
  albumArtBackdrop: true,
  glow: 0.65,
  // Tuned by eye on the demo mix, which is mastered to about -9 LUFS (see
  // AUDIO.tone). Sensitivity multiplies the level the visualisers see, so the
  // scenes' values were all scaled by 1/1.84 when the mix went up 5.3 dB from
  // -14.3; left alone, the bars visualiser drew a solid wall.
  sensitivity: 0.9,
  particleDensity: 1,
  particleSize: 1.1,
};

// ── EQ ────────────────────────────────────────────────────────────────────
// 31 bands with AI Enhance on, settling quickly ('live') so a still taken a
// few seconds after load already shows a curve. Band values are a starting
// point only: the enhancer moves them toward the music within seconds.

export const EQ = {
  bandCount: 31,
  aiEnhance: true,
  // The curve AI Enhance draws comes from the music, not from here: the demo
  // mix is tilted on purpose (AUDIO.tone below) so it has something to fix.
  aiProfile: 'auto',
  aiAdapt: 'live',
  aiEffects: true,
};

// ── Library ───────────────────────────────────────────────────────────────
// Ids from scripts/capture/fixtures.js.

export const LIBRARY = {
  playlistId: 'pl1',
};

// ── Audio ─────────────────────────────────────────────────────────────────
// A real arrangement from Apple Loops, which every Mac has. Mixed at run
// time by scripts/demos/audio.mjs and never committed: the loops' licence
// covers using them in music, not redistributing the files.
//
// One family ("Chill Melody", E major, 100 BPM) so the parts agree on key
// and tempo, which is what lets the key detector and the DJ show something
// real. Each part is a 16- or 8-beat loop tiled across the bars it plays.

const CHILLWAVE = '/Library/Audio/Apple Loops/Apple/07 Chillwave';

export const AUDIO = {
  bpm: 100,
  beatsPerBar: 4,
  sampleRate: 48000,
  parts: {
    drumsA: { file: `${CHILLWAVE}/Solid Structure Beat 01.caf`, gain: 0.9 },
    drumsB: { file: `${CHILLWAVE}/Solid Structure Beat 02.caf`, gain: 0.9 },
    bass: { file: `${CHILLWAVE}/Chill Melody Bass 01.caf`, gain: 0.85 },
    chords: { file: `${CHILLWAVE}/Chill Melody Guitar Chords.caf`, gain: 0.6 },
    synth: { file: `${CHILLWAVE}/Chill Melody Synth 01.caf`, gain: 0.6 },
    lead: { file: `${CHILLWAVE}/Chill Melody Lead Guitar.caf`, gain: 0.55 },
  },
  // Bars, in order. Starts at full energy because every still is taken a few
  // seconds after load, and a quiet intro photographs as a broken visualiser.
  // The lead plays from bar 1 for the same reason: without it the 1-4 kHz
  // region is quiet, AI Enhance draws barely +1 dB, and the key detector's
  // first guess in the hero still was G#m instead of E.
  sections: [
    { bars: 8, parts: ['drumsA', 'bass', 'chords', 'synth', 'lead'] },
    { bars: 8, parts: ['drumsB', 'bass', 'chords', 'synth', 'lead'] },
    { bars: 4, parts: ['chords', 'synth'] },
    { bars: 8, parts: ['drumsB', 'bass', 'chords', 'synth', 'lead'] },
  ],
  // Mastered loud and voiced like a release, so AI Enhance has a whole
  // spectrum to read. As mixed, the loops are quiet and dark for a record:
  // at their own -14 LUFS, 2 kHz and up sat under the enhancer's activity
  // floor (-72 dBFS a band), so it left those bands alone and drew a flat
  // +1 dB under everything else. Driven 8 dB into a limiter (about -9 LUFS,
  // a normal master) with the top shelved up, it reads 31 Hz to 4 kHz and
  // draws a real curve: a lift of up to +3 dB around 500 Hz-1 kHz, which is
  // as far as it ever moves a band. Without the low shelf the lows read thin
  // too and every band rises together, which photographs as a level change.
  // Measured by dumping the enhancer's band levels from a capture run.
  tone: {
    lowShelf: { hz: 200, db: 9 },
    highShelf: { hz: 2000, db: 10 },
  },
  master: { driveDb: 8 },
};

// ── Track memory ──────────────────────────────────────────────────────────
// What the app would have learned about the fixture library by playing it:
// av.trackMemory.v1 in its stored form (see StoredProfile in
// src/audio/trackProfile.ts). With it, AI Enhance recalls a curve from the
// first frame, as it does for any song heard before, and the DJ has keys and
// tempos to rank.
//
// The playing track (trk2) carries the mix's own key, tempo and loudness,
// E major at 100 BPM and -9.0 LUFS, so what the app measures live agrees with
// what it remembers.

export function trackMemorySeed(now = Date.now()) {
  const minutes = Math.round(now / 60000);
  // What the enhancer measures on the demo mix (mean-zero dB, 31 Hz to
  // 16 kHz). Every fixture track plays that mix, so every remembered shape is
  // this one give or take a little tilt. It has to be close: switching AI
  // Enhance on seeds from the recalled shape and lets live measurement take
  // over, so a made-up shape sends the faders the wrong way first.
  const base = [20.1, 21.6, 21.2, 15.1, 4.2, -6.1, -10.5, -13.5, -18.6, -33.5];
  const store = {};
  for (let i = 0; i < 40; i++) {
    const tilt = ((i * 37) % 11) / 10 - 0.5;
    const s = base.map((v, b) => Math.round((v + tilt * (b - 4.5) * 0.35) * 10) / 10);
    const mean = s.reduce((a, v) => a + v, 0) / s.length;
    store[`trk${i}`] = {
      s: s.map((v) => Math.round((v - mean) * 10) / 10),
      n: 180 + ((i * 29) % 120),
      u: minutes - i * 90,
      l: Math.round((-9.6 + ((i * 7) % 6) * 0.3) * 10) / 10,
      k: i === 2 ? 4 : (i * 7) % 24,
      kc: 0.55 + ((i * 13) % 40) / 100,
      b: i === 2 ? 100 : 90 + ((i * 11) % 39),
      bc: 0.6 + ((i * 17) % 35) / 100,
    };
  }
  return store;
}

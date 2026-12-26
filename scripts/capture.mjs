#!/usr/bin/env node
/*
 * npm run capture — screenshots of the real app, taken by the app itself.
 *
 * Renders into an offscreen window and reads that window's own buffer with
 * webContents.capturePage(). Nothing else on the display can end up in the
 * output, and macOS Screen Recording permission is never involved.
 *
 * The renderer is unmodified. A shim injected ahead of the app bundle
 * replaces getUserMedia/enumerateDevices with a synthesised stream, so the
 * whole audio chain — EQ, analysers, meters, visualiser — runs on real
 * signal with no microphone, no BlackHole and no Spotify account, and
 * without reading the user's own settings.
 *
 *   npm run capture              all scenes
 *   npm run capture -- --only lyrics,album
 *   npm run capture -- --no-build        reuse the existing dist/
 *   npm run capture -- --out docs/media
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { readdirSync } from 'node:fs';
import { AUDIO, EQ, LIBRARY, LOOK, trackMemorySeed } from './demos/preset.mjs';
import { buildDemoAudio } from './demos/audio.mjs';
import { TOUR, NOTCH_CHAPTER } from './demos/tour.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const outDir = resolve(root, flag('out', 'docs/media'));
const only = flag('only', null)?.split(',').map((s) => s.trim());

// ── Demo state ────────────────────────────────────────────────────────────
// Showcased scenes (the ones the README and the site use) start from the demo
// preset in scripts/demos/preset.mjs, so the whole set changes look in one
// place. `settings` overrides the preset's look for one scene.

const demo = (settings = {}, extra = {}) => ({
  settings: { ...LOOK, ...settings },
  playlistId: LIBRARY.playlistId,
  storage: {
    'av.eq.v2': JSON.stringify(EQ),
    'av.trackMemory.v1': JSON.stringify(trackMemorySeed()),
  },
  ...extra,
});

// The covers, in order: fixture album N uses cover N.
const COVER_DIR = join(root, 'scripts/capture/covers');
const COVERS = readdirSync(COVER_DIR)
  .filter((f) => /^\d\d-.+\.jpg$/.test(f))
  .sort()
  .slice(0, 10)
  .map((f) => `data:image/jpeg;base64,${readFileSync(join(COVER_DIR, f)).toString('base64')}`);

// ── Scenes ────────────────────────────────────────────────────────────────
// `settings` is merged into av.settings.v3 before the app's first render, so
// each scene opens already in the right state — no clicking, no transitions
// to wait out.

// Artwork for the notch scenes. SVG is fine HERE specifically: the panel is
// told its accent colour over IPC and never samples the image, so the canvas
// tainting that rules SVG out in fixtures.js does not apply. Generating it
// here keeps the scene self-contained.
const NOTCH_ART = COVERS[2] ??
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#5aa9e6"/><stop offset="1" stop-color="#16263f"/>
      </linearGradient></defs>
      <rect width="320" height="320" fill="url(#g)"/>
      <g fill="none" stroke="#fff" stroke-opacity=".26">
        <circle cx="128" cy="150" r="52" stroke-width="18"/>
        <circle cx="180" cy="196" r="88" stroke-width="26"/>
        <circle cx="96" cy="112" r="124" stroke-width="14"/>
      </g>
    </svg>`.replace(/\s+/g, ' '),
  );

const SCENES = [
  {
    // Proves the update prompt renders CHANGELOG.md content. The banner only
    // appears for actionable states, so the scene pushes one in over the same
    // channel main uses.
    name: 'update-prompt',
    width: 1100, height: 420,
    capture: { settings: { waveformStyle: 'bars', palette: 'aurora' } },
    send: [
      ['update:state', {
        kind: 'available',
        version: '1.4.2',
        releasePageUrl: 'https://github.com/omkarxpatel/Electron/releases',
        releaseNotes: [
          '## 1.4.2',
          '',
          '- Update prompts now say what changed.',
          '- **Fixed** the notch panel getting stuck open above every app.',
          '- Live mode reaches full volume again.',
          '- Playlists open at the top instead of keeping the old scroll position.',
          '- A fifth entry that should be summarised rather than listed.',
          '- And a sixth.',
        ].join('\n'),
      }],
    ],
    settleMs: 1800,
  },
  {
    name: 'visuals-only',
    width: 1440, height: 900,
    // No album auto-tint here: the fixture artwork is a dark gradient, so
    // tinting from it drains the palette to near-black and the visualiser
    // disappears into the background.
    capture: { settings: { waveformStyle: 'particles', palette: 'aurora', glow: 0.65, sensitivity: 0.9, particleDensity: 1, particleSize: 1.1 } },
    // `immersive` is deliberately never persisted as true — booting into a
    // chrome-less window with no visible way out is a trap — so it has to be
    // toggled through the UI like a user would.
    prepare: `window.__cap.clickWhenReady('[aria-label="Visuals only"]')`,
    settleMs: 4000,
  },
  {
    // Motion, for the site. WebM because Chromium can encode it with no
    // external tool; a GIF for the README needs ffmpeg (see the header).
    name: 'visuals-only-clip',
    // Smaller than the stills on purpose. The canvas backing store is this
    // times devicePixelRatio, and the renderer could only push ~12 fps of
    // particles across 2560x1424 — the clip was smooth-speed but choppy.
    width: 820, height: 512,
    capture: { settings: { waveformStyle: 'particles', palette: 'aurora', glow: 0.65, sensitivity: 0.9 } },
    prepare: `window.__cap.clickWhenReady('[aria-label="Visuals only"]')`,
    settleMs: 3500,
    clip: { seconds: 6, fps: 30, bitrate: 1_700_000 },
  },
  {
    // The README's and the site's hero: the main window in the full demo
    // state. 31 bands with AI Enhance holding its curve, a playlist open,
    // lyrics running, the theme tinted from the cover. It replaced a
    // hand-taken screenshot of a real session; the real one also showed the
    // notch in the macOS menu bar, which no window capture can include (the
    // tour covers the notch instead). run.mjs makes hero.jpg from this.
    name: 'hero',
    width: 1440, height: 900,
    capture: demo(),
    settleMs: 10000,
  },
  {
    // The site's tour video. Chapters and their clicks live in
    // scripts/demos/tour.mjs; this only sets the frame.
    name: 'app-tour',
    width: 1920, height: 1200,
    capture: demo(),
    settleMs: 3000,
    tour: TOUR,
    // Rendered at 1920x1200 for layout, encoded at 1600 wide: the site never
    // shows it larger, and full size at CRF 27 came to 7.6 MB for 54 s.
    // CRF 30 keeps the whole tour near the 4 MB the hand-cut one was.
    video: { fps: 30, crf: 30, width: 1600 },
  },
  {
    name: 'visualizer-bars',
    width: 1440, height: 900,
    // The README captions this tile with its palette, so auto-tint is off.
    capture: demo({ waveformStyle: 'bars', palette: 'ember', sensitivity: 0.6, glow: 0.6, autoTintFromAlbumArt: false, albumArtBackdrop: false }),
    settleMs: 4500,
  },
  {
    name: 'visualizer-radial',
    width: 1440, height: 900,
    // The README captions this tile with its palette, so auto-tint is off.
    capture: demo({ waveformStyle: 'radial', palette: 'cyberpunk', sensitivity: 0.9, glow: 0.6, autoTintFromAlbumArt: false, albumArtBackdrop: false }),
    settleMs: 4500,
  },
  {
    name: 'visualizer-silk',
    width: 1440, height: 900,
    // The README captions this tile with its palette, so auto-tint is off.
    capture: demo({ waveformStyle: 'silk', palette: 'ocean', sensitivity: 1.0, glow: 0.6, autoTintFromAlbumArt: false, albumArtBackdrop: false }),
    settleMs: 4500,
  },
  {
    // The lyrics pane with auto-tint on. The fixture sleeves are dark
    // gradients, which is exactly the case that used to produce an unreadable
    // current line: extraction hands back a dark accent, and the line you are
    // meant to be reading ends up fainter than the inactive ones around it.
    name: 'lyrics',
    width: 1440, height: 900,
    capture: {
      settings: {
        waveformStyle: 'bars', palette: 'aurora', glow: 0.6, sensitivity: 0.9,
        autoTintFromAlbumArt: true, albumArtBackdrop: true,
      },
      playlistId: 'pl1',
    },
    settleMs: 3200,
  },
  {
    // The row menu on an artist's Popular list. Stands in for all nine track
    // surfaces that share it through useTrackMenu — the queue and the stats
    // view reach it with no props at all, which is the part worth re-checking
    // if that hook ever changes. "Go to artist" is deliberately absent here:
    // it is this page.
    name: 'menu-artist',
    width: 1440, height: 900,
    capture: { settings: { waveformStyle: 'bars', palette: 'aurora' }, playlistId: 'pl1' },
    prepare: `window.__cap.nav({ kind: 'artist', artistId: 'art1' }),
              new Promise((r) => setTimeout(() => r(window.__cap.rightClick('.sp-popular .sp-track-row', 1)), 1400))`,
    settleMs: 2400,
  },
  {
    // The album view. Its rows are the only ones in the app with no artwork
    // column, which is where .sp-track-title-cell's old `display: flex` was
    // easiest to see — see .sp-track-title-inner.
    name: 'album',
    width: 1440, height: 900,
    capture: { settings: { waveformStyle: 'bars', palette: 'aurora' }, playlistId: 'pl1' },
    prepare: `window.__cap.nav({ kind: 'album', albumId: 'alb0' })`,
    settleMs: 2600,
  },
  // ── Check scenes ───────────────────────────────────────────────────────
  // Run with --out for looking at a state, never for docs/media/: none of
  // these is in scripts/demos/manifest.mjs, so nothing flags them stale.
  {
    name: 'check-tools',
    width: 1440, height: 900,
    capture: demo(),
    prepare: `window.__cap.click('[aria-label="Tools"]')`,
    settleMs: 2500,
  },
  {
    name: 'check-settings-visuals',
    width: 1440, height: 900,
    capture: demo(),
    // Tune is the strip's own button: it is in the DOM while faded, so a
    // click needs no hover first.
    prepare: `window.__cap.clickWhenReady('.viz-banner-btn[aria-label="Tune visuals"]')`,
    // The style tiles draw one at a time after the page opens (StylePreview),
    // and an offscreen window runs them slower than a real one.
    settleMs: 4500,
  },
  {
    name: 'check-settings-about',
    width: 1440, height: 900,
    capture: demo(),
    prepare: `window.__cap.click('[aria-label="Settings"]'),
              new Promise((r) => setTimeout(() => r(window.__cap.clickText('button', 'About')), 700))`,
    settleMs: 2500,
  },
  {
    name: 'check-dj-space',
    width: 1440, height: 900,
    capture: demo(),
    prepare: `window.__cap.click('[aria-label="Tools"]'),
              new Promise((r) => setTimeout(() => r(window.__cap.click('[data-tool="dj"]')), 700))`,
    settleMs: 3000,
  },
  {
    // The capture error has to read on the pill face without opening its
    // popover. The popover is opened to reach System Audio and closed again.
    // The failure is armed right before the click that starts capture, so no
    // earlier getUserMedia call (the app's own device pick at boot) can spend
    // it, and each step waits for its element rather than a fixed delay.
    name: 'check-pill-error',
    width: 1440, height: 900,
    capture: demo(),
    prepare: `(async () => {
      const cap = window.__cap;
      if (!(await cap.clickWhenReady('.rp-pill'))) return false;
      if (!(await cap.waitFor('.rp-popover:not([hidden]) .audio-source-selector .source-btn.primary'))) return false;
      cap.failNextCapture();
      cap.click('.audio-source-selector .source-btn.primary');
      if (!(await cap.waitFor('.rp-note[data-kind="error"]'))) return false;
      return cap.click('.rp-pill');
    })()`,
    settleMs: 2000,
  },
  {
    name: 'notch-expanded',
    page: 'notch', width: 600, height: 212,
    send: [
      ['notch:metrics', { menuBarHeight: 32 }],
      ['notch:state', {
        title: 'Paper Lanterns',
        artist: 'Violet Hours',
        artUrl: NOTCH_ART,
        accent: '#e8913a',
        ambient: '#1d3b4a',
        isPlaying: true,
        livePlaying: true,
        progressMs: 96000,
        durationMs: 202000,
        shuffle: true,
        saved: true,
        lyrics: [
          { time: 0, text: 'Turn the dial until the static clears' },
          { time: 88, text: 'We were never going anywhere in particular' },
        ],
      }],
      ['notch:expanded', true],
    ],
    settleMs: 1200,
  },
  {
    // The tour's last chapter, recorded on the notch page and appended to
    // app-tour.mp4 below. Same frame, rate and encoder settings as the tour,
    // so the join is a stream copy.
    name: 'app-tour-notch',
    page: 'notch', width: 1920, height: 1200,
    send: [
      ['notch:metrics', { menuBarHeight: 32 }],
      // The track the tour left playing, not the notch stills' one: the tour
      // double-clicks the second row of Weekend Warmup, which is trk15 in
      // fixtures.js ("Undertow", album cover 5), and reaches the notch about
      // 0:42 into it. A different song here read as a continuity slip. The
      // accent is what extractPalette.ts derives from that cover (glowColor;
      // ambient is the same colour at 0.18), so the panel matches the app.
      // Change the tour's playlist step and this goes stale.
      ['notch:state', {
        title: 'Undertow', artist: 'Aster & Ives, Violet Hours', artUrl: COVERS[5] ?? NOTCH_ART,
        accent: '#367c48', ambient: 'rgba(54, 124, 72, 0.18)', isPlaying: true, livePlaying: true,
        progressMs: 42000, durationMs: 296895, shuffle: false, saved: false,
        lyrics: [
          { time: 29, text: 'Hold the note a little longer' },
          { time: 37, text: 'Let the evening take its time' },
          { time: 45, text: '' },
          { time: 50, text: 'Somewhere past the county line' },
          { time: 56, text: 'The radio finds a station of its own' },
        ],
      }],
      ['notch:expanded', false],
    ],
    backdropFrom: 'app-tour.mp4',
    settleMs: 600,
    tour: [NOTCH_CHAPTER],
    video: { fps: 30, crf: 30, width: 1600, pageScale: 1.6 },
  },
  {
    name: 'notch-idle',
    page: 'notch', width: 600, height: 212,
    send: [
      ['notch:metrics', { menuBarHeight: 32 }],
      ['notch:state', {
        title: 'Paper Lanterns', artist: 'Violet Hours', artUrl: NOTCH_ART,
        accent: '#e8913a', ambient: '#1d3b4a', isPlaying: true, livePlaying: true,
        progressMs: 96000, durationMs: 202000, shuffle: true, saved: true, lyrics: null,
      }],
      ['notch:expanded', false],
    ],
    settleMs: 900,
  },
  {
    // The Stage window fed by the real app (src/stage/, electron/stageWindow.ts),
    // with a hidden-window rate assertion. See runStageScene in harness.cjs.
    // `explicit`: it is never part of a default run, which writes into
    // docs/media/ and would commit a photograph of a window nobody ships media
    // for. Not in scripts/demos/manifest.mjs for the same reason.
    name: 'stage',
    stage: true, explicit: true,
    width: 1440, height: 900,
    capture: demo(),
  },
];

// ── Build ─────────────────────────────────────────────────────────────────

if (!has('no-build')) {
  console.log('• building renderer…');
  execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' });
}
if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('dist/index.html missing — run without --no-build');
  process.exit(1);
}

// ── Stage ─────────────────────────────────────────────────────────────────
// A copy, so the shim never ends up in a shipped build.

const stage = join(os.tmpdir(), `av-capture-${process.pid}`);
rmSync(stage, { recursive: true, force: true });
cpSync(join(root, 'dist'), stage, { recursive: true });
cpSync(join(root, 'scripts/capture/shim.js'), join(stage, 'capture-shim.js'));
cpSync(join(root, 'scripts/capture/fixtures.js'), join(stage, 'capture-fixtures.js'));
// Covers and the demo mix, as globals in a classic script. Not files the page
// fetches: it is file://, where Chromium's fetch refuses the scheme and a
// file:// image taints the canvas the palette extractor reads.
const mix = buildDemoAudio(root, AUDIO);
writeFileSync(
  join(stage, 'capture-media.js'),
  `window.__capCovers = ${JSON.stringify(COVERS)};\n` +
    `window.__capAudio = ${JSON.stringify(readFileSync(mix).toString('base64'))};\n`,
);

for (const page of ['index.html', 'notch.html']) {
  const file = join(stage, page);
  if (!existsSync(file)) continue;
  let html = readFileSync(file, 'utf8');
  // Classic script, placed before the module bundle: modules are deferred, so
  // this is guaranteed to run first and patch the APIs before any app code.
  html = html.replace(
    '<script type="module"',
    '<script src="./capture-media.js"></script>\n' +
      '    <script src="./capture-shim.js"></script>\n' +
      '    <script src="./capture-fixtures.js"></script>\n' +
      '    <script type="module"',
  );
  writeFileSync(file, html);
}

// ── Run ───────────────────────────────────────────────────────────────────

const scenes = SCENES.filter((s) => (only ? only.includes(s.name) : !s.explicit));
if (!scenes.length) {
  console.error(`no scenes matched --only ${only?.join(',')}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// ── Live, for every app scene ─────────────────────────────────────────────
// `playthrough` is what gates the analysers. With it off — which is the
// stored default, and so what every capture before this one used — the
// response curve's halo never fills, the output meters read nothing and the
// visualiser draws a flat line. The app photographed as though it were
// switched off. The notch scenes have no `capture` block and no EQ.
for (const s of scenes) {
  if (!s.capture) continue;
  s.capture.storage = { 'av.eq.playthrough': 'true', ...(s.capture.storage || {}) };
}

console.log(`• capturing ${scenes.length} scene(s) → ${outDir}`);

// Electron's own chatter, not ours.
const noise = /^\[\d+:|Autofill|Security Warning|electronjs\.org|consult|once the app|^Policy|^\s+this app|^\s*$/;
const keep = (out) => out.split('\n').filter((l) => !noise.test(l));

function runHarness(batch, extra = {}) {
  const res = spawnSync(
    join(root, 'node_modules/.bin/electron'),
    [
      join(root, 'scripts/capture/harness.cjs'),
      `--user-data-dir=${join(stage, 'udd')}`,
      JSON.stringify({
        stageDir: stage,
        preload: join(root, 'dist-electron/preload.js'),
        outDir,
        appVersion: pkg.version,
        tourEngine: join(root, 'scripts/demos/tour-engine.js'),
        scenes: batch,
        ...extra,
      }),
    ],
    {
      cwd: root,
      // ELECTRON_RUN_AS_NODE leaks in from VSCode terminals and turns Electron
      // into plain Node, which fails with a bare `bad option:`.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  let shot = [];
  const resultsFile = join(outDir, '_results.json');
  try { shot = JSON.parse(readFileSync(resultsFile, 'utf8')); } catch { /* harness wrote none */ }
  rmSync(resultsFile, { force: true });
  return { status: res.status, shot, stdout: keep(res.stdout || ''), stderr: keep(res.stderr || '') };
}

const runs = [runHarness(scenes)];
const shot = runs.flatMap((r) => r.shot);
const stdout = runs.flatMap((r) => r.stdout);
const stderr = runs.flatMap((r) => r.stderr);
const res = { status: runs.find((r) => r.status)?.status ?? 0 };
if (has('verbose')) console.log([...stdout, ...stderr].map((l) => `    ${l}`).join('\n'));

for (const s of shot) {
  console.log(`  ✓ ${s.name.padEnd(20)} ${s.width}x${s.height}  ${(s.bytes / 1024).toFixed(0)} kB`);
}
// Clip sample rates are worth seeing on every run, not only on failure:
// encoding at the wrong rate is invisible in the file listing and obvious
// only once someone watches it.
for (const l of stderr.filter((l) => l.includes(' fps'))) console.log(`    ${l.replace('[capture] ', '')}`);
// A tour step that failed still produces a video, so the file listing alone
// would call the run a success. Always say which step.
for (const l of stderr.filter((l) => l.includes('FAILED'))) console.log(`  ✗ ${l.replace('[capture] ', '')}`);

// ── Join the tour ─────────────────────────────────────────────────────────
// The notch chapter is its own recording (a different page) and is appended
// to the tour here. Both were encoded with the same settings, so the concat
// demuxer joins them without re-encoding.
const tourPart = join(outDir, 'app-tour-notch.mp4');
if (existsSync(tourPart)) {
  const tour = join(outDir, 'app-tour.mp4');
  if (existsSync(tour)) {
    const list = join(stage, 'concat.txt');
    const joined = join(stage, 'app-tour-joined.mp4');
    writeFileSync(list, `file '${tour}'\nfile '${tourPart}'\n`);
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0',
      '-i', list, '-c', 'copy', '-movflags', '+faststart', joined]);
    if (r.status === 0) {
      cpSync(joined, tour);
      const t = shot.find((x) => x.name === 'app-tour');
      if (t) t.bytes = readFileSync(tour).length;
      console.log('  ✓ app-tour             notch chapter appended');
    } else {
      console.error(`  ✗ app-tour: joining the notch chapter failed — ${String(r.stderr).slice(0, 300)}`);
    }
  } else {
    console.error('  ✗ app-tour-notch recorded but app-tour.mp4 is missing; run them together');
  }
  rmSync(tourPart, { force: true });
}

const missing = scenes.filter((s) => !shot.some((r) => r.name === s.name));
if (missing.length) {
  // A scene that produced nothing has to say why. Silent partial success is
  // the failure mode that wastes the most time here.
  console.error(`\n  ✗ ${missing.length} scene(s) produced nothing: ${missing.map((m) => m.name).join(', ')}`);
  const detail = [...stdout, ...stderr];
  if (detail.length) console.error(detail.map((l) => `    ${l}`).join('\n'));
}

rmSync(stage, { recursive: true, force: true });
process.exit(res.status ?? 0);

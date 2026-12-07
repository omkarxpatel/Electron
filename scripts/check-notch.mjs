#!/usr/bin/env node
/**
 * Regression check for when the notch HUD is on screen
 * (`electron/notchWindow.ts`).
 *
 * The panel is always-on-top, floats over every Space and reaches full-screen
 * apps. Both ways of getting its visibility wrong are silent: leave it up
 * with nothing playing and it sits over another app's menu bar saying
 * nothing, or leave a HIDDEN window armed for mouse input and it swallows
 * clicks at the top of the screen with nothing on screen to explain why.
 *
 * Runs the real module under plain node against a STUBBED electron, so
 * nothing is created, nothing is shown and nothing is audible — safe to run
 * while someone is working. The real window's behaviour (level, collection
 * behaviour, the hover geometry) is not what this covers; that was measured
 * by hand and is asserted nowhere.
 *
 * Asserts:
 *   - switching the HUD on shows it even with nothing playing, so the toggle
 *     does something visible, and the countdown then takes it away;
 *   - a playing track brings it back at once and keeps it up;
 *   - a pause hides it, but not before IDLE_HIDE_MS;
 *   - the `is_playing: false` beat between tracks never blinks it out;
 *   - no track at all hides it;
 *   - a hidden panel never takes mouse input, however the cursor moves;
 *   - it comes back collapsed rather than expanded and armed;
 *   - switching the HUD off still destroys the window.
 *
 *   npm run check:notch
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const esbuild = join(repoRoot, 'node_modules/.bin/esbuild');
const work = mkdtempSync(join(tmpdir(), 'av-notch-check-'));
mkdirSync(join(work, 'node_modules/electron'), { recursive: true });

// The stand-in for Electron. Records what the module does to its window
// instead of doing it, so the panel is never created and never shown.
writeFileSync(
  join(work, 'node_modules/electron/index.js'),
  `const calls = [];
const DISPLAY = { internal: true, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 32, width: 1512, height: 950 } };
let cursor = { x: 0, y: 500 };
const handlers = {};
const created = [];

class FakeWindow {
  constructor() {
    this.visible = false;
    this.destroyed = false;
    this.events = {};
    this.sent = [];
    const self = this;
    this.webContents = {
      send: (ch, payload) => self.sent.push([ch, payload]),
      setWindowOpenHandler: () => {},
      on: (ev, fn) => { if (ev === 'did-finish-load') setImmediate(fn); },
    };
    created.push(this);
  }
  setBounds() {}
  setIgnoreMouseEvents(v) { calls.push(['setIgnoreMouseEvents', v, this.visible]); }
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  setWindowButtonVisibility() {}
  showInactive() { this.visible = true; calls.push(['show']); (this.events['show'] || []).forEach((f) => f()); }
  show() { this.visible = true; calls.push(['show']); }
  hide() { this.visible = false; calls.push(['hide']); }
  isVisible() { return this.visible; }
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.visible = false; calls.push(['destroy']); }
  focus() {}
  on(ev, fn) { (this.events[ev] = this.events[ev] || []).push(fn); }
  once(ev, fn) { if (ev === 'ready-to-show') setImmediate(fn); else this.on(ev, fn); }
  loadURL() { return Promise.resolve(); }
  loadFile() { return Promise.resolve(); }
}

module.exports = {
  BrowserWindow: FakeWindow,
  ipcMain: { on: (ch, fn) => { handlers[ch] = fn; }, handle: () => {} },
  screen: {
    getAllDisplays: () => [DISPLAY],
    getPrimaryDisplay: () => DISPLAY,
    getCursorScreenPoint: () => cursor,
    on: () => {},
  },
  app: { getPath: () => '/tmp', isPackaged: false },
  shell: {},
  nativeImage: { createFromPath: () => ({}) },
  __test: {
    calls, created,
    fire: (ch, payload) => handlers[ch](null, payload),
    setCursor: (p) => { cursor = p; },
    reset: () => { calls.length = 0; },
    latest: () => created[created.length - 1],
  },
};
`,
  'utf8',
);

writeFileSync(
  join(work, 'harness.cjs'),
  `const notch = require('./notch.cjs');
const { __test: T } = require('electron');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, pass, detail) => results.push({ name, pass, detail });
const track = (isPlaying) => ({
  title: 'A', artist: 'B', artUrl: null, accent: null, ambient: null,
  isPlaying, progressMs: 0, durationMs: 200000, shuffle: false, saved: null, lyrics: null,
});
// Mirrors IDLE_HIDE_MS in electron/notchWindow.ts. Raising it there without
// raising it here turns every wait below into a race.
const IDLE = 4000;

(async () => {
  try {
    notch.initNotch(() => {});
    notch.setNotchEnabled(true);
    await sleep(60);
    const w = T.latest();
    ok('switching it on shows the panel', w.isVisible(), 'not visible');
    await sleep(IDLE - 500);
    ok('it is still up inside the grace window', w.isVisible(), 'hidden early');
    await sleep(900);
    ok('and goes once nothing is playing', !w.isVisible(), 'still visible');

    T.fire('notch:state', track(true));
    await sleep(50);
    ok('a playing track shows it again', w.isVisible(), 'still hidden');
    await sleep(IDLE + 300);
    ok('and it stays up while the song plays', w.isVisible(), 'hid while playing');

    T.fire('notch:state', track(false));
    await sleep(50);
    ok('a pause does not hide it at once', w.isVisible(), 'hid instantly');
    await sleep(IDLE + 300);
    ok('a pause hides it once the grace runs out', !w.isVisible(), 'still visible');

    T.fire('notch:state', track(true));
    await sleep(50);
    T.fire('notch:state', track(false));
    await sleep(300);
    T.fire('notch:state', track(true));
    await sleep(IDLE + 300);
    ok('the beat between two tracks does not blink it out', w.isVisible(), 'blinked');

    T.fire('notch:state', null);
    await sleep(IDLE + 300);
    ok('no track at all hides it', !w.isVisible(), 'still visible');

    T.reset();
    T.setCursor({ x: 756, y: 2 });
    await sleep(600);
    const armed = T.calls.filter((c) => c[0] === 'setIgnoreMouseEvents' && c[1] === false);
    ok('a hidden panel never takes mouse input', armed.length === 0, armed.length + ' arm call(s) while hidden');

    T.fire('notch:state', track(true));
    await sleep(50);
    ok('it comes back visible', w.isVisible(), 'not visible');
    const expandedMsgs = w.sent.filter((s) => s[0] === 'notch:expanded');
    const last = expandedMsgs[expandedMsgs.length - 1];
    ok('and comes back collapsed', !!last && last[1] === false, String(last && last[1]));

    notch.setNotchEnabled(false);
    ok('switching it off destroys the window', w.isDestroyed(), 'still alive');
  } catch (err) {
    results.push({ name: 'harness threw', pass: false, detail: String((err && err.stack) || err) });
  }
  fs.writeFileSync(${JSON.stringify(join(work, 'results.json'))}, JSON.stringify(results));
  process.exit(0);
})();
`,
  'utf8',
);

let failed = 0;
try {
  execFileSync(
    esbuild,
    [
      join(repoRoot, 'electron/notchWindow.ts'),
      '--bundle',
      '--platform=node',
      '--format=cjs',
      '--external:electron',
      `--outfile=${join(work, 'notch.cjs')}`,
    ],
    { stdio: 'pipe' },
  );
  execFileSync(process.execPath, [join(work, 'harness.cjs')], { stdio: 'pipe', timeout: 120_000 });
  const results = JSON.parse(
    execFileSync('/bin/cat', [join(work, 'results.json')], { encoding: 'utf8' }),
  );
  console.log('\nNotch HUD visibility\n');
  for (const r of results) {
    console.log(`  ${r.pass ? 'ok  ' : 'FAIL'}    ${r.name}${r.detail && !r.pass ? `  (${r.detail})` : ''}`);
    if (!r.pass) failed++;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failed) {
  console.error(`\n${failed} notch check(s) failed.`);
  process.exit(1);
}
console.log('\nAll notch checks passed.');

#!/usr/bin/env node
/*
 * npm run demos:real — shots only a real session can make: the DJ stills,
 * which rank and explain a real library. Omkar runs this; a session never
 * does, because it changes what his own app is showing. (The hero used to be
 * one of these. It is generated now: see the `hero` scene in capture.mjs.)
 *
 *   npm run demos:real                     burst of the expanded DJ view
 *   npm run demos:real -- --shots 20 --every 2
 *   npm run demos:real -- --install <png> --as dj-stage|dj-ai
 *   npm run demos:real -- --restore <snapshot.json>
 *
 * It attaches to the app over the DevTools port, so the app must have been
 * started with it (it prints how if not). It never launches or quits the app.
 *
 * Order matters and mirrors the sink-volume pin: the two keys it changes are
 * written to disk BEFORE anything is changed, the preset's display keys are applied,
 * the window reloads, a burst of frames is taken, and the snapshot is put
 * back — in a finally, so a failed burst still restores. If the process dies
 * before that, `--restore <snapshot>` puts it back by hand.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { EQ, LOOK } from './preset.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = Number(flag('port', '9222'));

// ── Install a picked frame ────────────────────────────────────────────────

const TARGETS = {
  'dj-stage': { jpg: 'docs/media/dj-stage.jpg', jpgWidth: 1600 },
  'dj-ai': { jpg: 'docs/media/dj-ai.jpg', jpgWidth: 1148 },
};

if (flag('install')) {
  const t = TARGETS[flag('as')];
  if (!t) {
    console.error(`--as must be one of ${Object.keys(TARGETS).join(', ')}`);
    process.exit(1);
  }
  const src = resolve(flag('install'));
  // Same widths as the files they replace, so the site's width/height
  // attributes stay right.
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth',
    String(t.jpgWidth), src, '--out', join(root, t.jpg)], { stdio: 'ignore' });
  console.log(`✓ installed ${t.jpg}`);
  console.log('  If the image height changed, update width/height on its <img> in docs/index.html.');
  process.exit(0);
}

// ── DevTools ──────────────────────────────────────────────────────────────

async function connect() {
  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  } catch {
    console.error(
      `Nothing is listening on DevTools port ${PORT}. Quit the app, then start it with the port:\n\n` +
        `  open -a /Applications/Electron.app --args --remote-debugging-port=${PORT} --remote-debugging-address=127.0.0.1\n\n` +
        'Start Spotify playing the playlist you want shown, then run this again. Quit and reopen the\n' +
        'app normally afterwards: the port stays open for as long as that copy runs.',
    );
    process.exit(1);
  }
  // The main window, not the notch panel.
  const page = targets.find((t) => t.type === 'page' && /index\.html/.test(t.url) && !/notch/.test(t.url));
  if (!page) {
    console.error(`No main window among: ${targets.map((t) => t.url).join(', ')}`);
    process.exit(1);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const send = (method, params = {}) => new Promise((r) => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.text);
    return m.result?.result?.value;
  };
  return { ws, send, evaluate };
}

// ── Settings ──────────────────────────────────────────────────────────────

/**
 * The only keys this ever reads, saves or writes. Not every av.* key: that
 * would snapshot av.spotify.tokens.v1 and put it back afterwards, and Spotify
 * rotates the refresh token whenever the app refreshes during the burst, so
 * restoring the old one would hand the app a token Spotify has retired and
 * sign it out. It would also leave the token in a file on disk.
 * A key absent before the run is null here, and null removes it on restore.
 */
const TOUCHED = ['av.settings.v3', 'av.eq.v2'];
const READ_KEYS = `JSON.stringify(Object.fromEntries(${JSON.stringify(TOUCHED)}
  .map((k) => [k, localStorage.getItem(k)])))`;

/** Writes `next` (key -> string or null) into localStorage. */
const writeKeys = (next) => `(() => {
  const next = ${JSON.stringify(next)};
  for (const [k, v] of Object.entries(next)) {
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
  }
  return true;
})()`;

/** The preset's display keys merged over the user's own. Same split as
 *  scripts/capture/shim.js: per-style knobs live under profiles. */
function presetKeys(before) {
  const VISUAL = ['waveformStyle', 'glow', 'sensitivity', 'autoGain', 'spectralPosition', 'trail',
    'smoothing', 'barWidth', 'barGap', 'particleDensity', 'particleSize', 'scopeDensity', 'scopeAmbience'];
  const settings = JSON.parse(before['av.settings.v3'] || '{}');
  const top = {};
  const visual = {};
  for (const [k, v] of Object.entries(LOOK)) (VISUAL.includes(k) ? visual : top)[k] = v;
  const nextSettings = {
    ...settings,
    ...top,
    profiles: {
      ...(settings.profiles || {}),
      banner: { ...(settings.profiles?.banner || {}), ...visual },
      immersive: { ...(settings.profiles?.immersive || {}), ...visual },
    },
  };
  const eq = { ...JSON.parse(before['av.eq.v2'] || '{}'), ...EQ };
  return { 'av.settings.v3': JSON.stringify(nextSettings), 'av.eq.v2': JSON.stringify(eq) };
}

/**
 * Reload with `keys` written by a script that runs before the app's own.
 * Writing them into the live page and then reloading loses a race: with AI
 * Enhance on, the app persists av.eq.v2 every 250 ms, so its in-memory state
 * can land on top of what was just written, and the reload reads that back.
 */
async function reloadWith(cdp, keys, settleMs) {
  await cdp.send('Page.enable', {});
  const m = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: writeKeys(keys) });
  await cdp.send('Page.reload', {});
  await sleep(settleMs);
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: m.result.identifier });
}

// ── Run ───────────────────────────────────────────────────────────────────

const cdp = await connect();
const cacheDir = join(root, 'node_modules/.cache/av-demos');
mkdirSync(cacheDir, { recursive: true });

if (flag('restore')) {
  const snap = JSON.parse(readFileSync(resolve(flag('restore')), 'utf8'));
  // Only the touched keys, even from a hand-edited or older snapshot file.
  await reloadWith(cdp, Object.fromEntries(TOUCHED.map((k) => [k, snap[k] ?? null])), 1500);
  console.log('✓ restored');
  process.exit(0);
}

const before = JSON.parse(await cdp.evaluate(READ_KEYS));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const snapFile = join(cacheDir, `real-snapshot-${stamp}.json`);
writeFileSync(snapFile, JSON.stringify(before));
console.log(`• your settings are saved in ${snapFile}`);

const shots = Number(flag('shots', '12'));
const everyS = Number(flag('every', '2.5'));
const outDir = resolve(flag('out', join(os.homedir(), 'Desktop', `demo-shots-${stamp}`)));
mkdirSync(outDir, { recursive: true });

try {
  // Only the display keys the preset names are touched. Sign-in, devices,
  // track memory and everything else are never written.
  await reloadWith(cdp, presetKeys(before), 6000);

  {
    const click = (sel, text) => cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})]
        .find((e) => !${JSON.stringify(text)} || (e.textContent || '').trim().startsWith(${JSON.stringify(text || '')}));
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!(await click('[aria-label="Open Spotify library"]'))) throw new Error('library button not found');
    await sleep(900);
    if (!(await click('[aria-label="Open DJ suggestions"]'))) throw new Error('DJ button not found');
    await sleep(900);
    await click('button', 'Expand');
    await sleep(2500);
  }

  console.log(`• ${shots} frames, one every ${everyS} s → ${outDir}`);
  for (let i = 0; i < shots; i++) {
    const m = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!m.result?.data) throw new Error(`screenshot failed: ${JSON.stringify(m.error || m)}`);
    writeFileSync(join(outDir, `dj-${String(i + 1).padStart(2, '0')}.png`), Buffer.from(m.result.data, 'base64'));
    await sleep(everyS * 1000);
  }
} finally {
  // Each touched key goes back as it was; one that did not exist is removed.
  await reloadWith(cdp, before, 1500);
  const after = JSON.parse(await cdp.evaluate(READ_KEYS));
  const drift = TOUCHED.filter((k) => after[k] !== before[k]);
  console.log(drift.length
    ? `• restored, but ${drift.join(', ')} changed since (the app re-saved it after loading); ` +
      `if it looks wrong: npm run demos:real -- --restore ${snapFile}`
    : '• your settings are back');
  cdp.ws.close();
}

console.log(`\nPick one and install it, for example:\n  npm run demos:real -- --install "${join(outDir, `dj-${String(Math.min(5, shots)).padStart(2, '0')}.png`)}" --as dj-stage`);

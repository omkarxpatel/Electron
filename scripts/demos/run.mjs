#!/usr/bin/env node
/*
 * npm run demos — re-shoot the README's and the site's automatic media.
 *
 *   npm run demos                  what this change made stale (demos:check)
 *   npm run demos -- --only app-tour,visualizer-bars
 *   npm run demos -- --all         every automatic shot
 *   npm run demos -- --no-build    reuse the existing dist/
 *
 * Shots come from scripts/demos/manifest.mjs and are rendered by
 * scripts/capture.mjs into a scratch directory; only the manifest's files are
 * copied into docs/media. Real-track shots are never run from here: they need
 * Omkar's own app (npm run demos:real).
 *
 * Muted and off screen, so it is safe with music playing. It takes about two
 * minutes for everything, most of it the 60 s tour recorded in real time.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { SHOTS, affected } from './manifest.mjs';
import { changedFiles } from './check.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : null;
};

let shots;
if (argv.includes('--all')) {
  shots = SHOTS.filter((s) => s.track === 'auto');
} else if (flag('only')) {
  const names = flag('only').split(',').map((s) => s.trim());
  shots = SHOTS.filter((s) => names.includes(s.name));
  const unknown = names.filter((n) => !shots.some((s) => s.name === n));
  if (unknown.length) {
    console.error(`unknown shot(s): ${unknown.join(', ')}. Known: ${SHOTS.map((s) => s.name).join(', ')}`);
    process.exit(1);
  }
} else {
  shots = affected(changedFiles()).filter((r) => !r.refreshed).map((r) => r.shot);
}

const notAuto = shots.filter((s) => s.track !== 'auto');
shots = shots.filter((s) => s.track === 'auto');
for (const s of notAuto) {
  console.log(`• ${s.name} is a ${s.track} shot — ${s.track === 'real'
    ? 'Omkar makes it with `npm run demos:real`' : 'cut by hand'}; skipped`);
}
if (!shots.length) {
  console.log('Nothing automatic to re-shoot.');
  process.exit(0);
}

// ── Render ────────────────────────────────────────────────────────────────

const scratch = mkdtempSync(join(os.tmpdir(), 'av-demos-'));
const scenes = [...new Set(shots.flatMap((s) => s.scenes))];
console.log(`• re-shooting ${shots.map((s) => s.name).join(', ')}`);
const r = spawnSync(
  process.execPath,
  [join(root, 'scripts/capture.mjs'), '--only', scenes.join(','), '--out', scratch,
   ...(argv.includes('--no-build') ? ['--no-build'] : [])],
  { cwd: root, stdio: 'inherit' },
);

// ── Install into docs/media ───────────────────────────────────────────────

const done = [];
const failed = [];
for (const shot of shots) {
  // Files made from another file below are not looked for in the scratch dir.
  const made = shot.files.filter((f) => f !== shot.poster?.to && f !== shot.jpeg?.to);
  const missing = made.filter((f) => !existsSync(join(scratch, basename(f))));
  if (missing.length) {
    failed.push(`${shot.name} (no ${missing.map((f) => basename(f)).join(', ')})`);
    continue;
  }
  for (const f of made) copyFileSync(join(scratch, basename(f)), join(root, f));
  if (shot.poster) {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(shot.poster.at),
      '-i', join(root, shot.poster.from), '-frames:v', '1', '-q:v', '3', join(root, shot.poster.to)]);
  }
  if (shot.jpeg) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth',
      String(shot.jpeg.width), join(root, shot.jpeg.from), '--out', join(root, shot.jpeg.to)], { stdio: 'ignore' });
  }
  done.push(shot);
}
rmSync(scratch, { recursive: true, force: true });

for (const s of done) {
  for (const f of s.files) console.log(`  ✓ ${f.padEnd(36)} ${(statSync(join(root, f)).size / 1024).toFixed(0)} kB`);
}
if (failed.length) console.error(`  ✗ not updated: ${failed.join('; ')}`);
if (done.length) {
  console.log('\nLook at them before committing; commit them with the change that caused them.');
  console.log('Then check the README and docs/index.html text still describe what changed.');
}
process.exit(failed.length || r.status ? 1 : 0);

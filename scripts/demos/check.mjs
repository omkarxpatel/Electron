#!/usr/bin/env node
/*
 * npm run demos:check — which README and site media this change made stale.
 *
 * "This change" is everything between origin/main and the working tree:
 * commits not yet pushed, staged and unstaged edits, and new files. Prints
 * the affected shots and the command that refreshes them, and exits 0 either
 * way: it informs, it does not gate. `--json` prints the same for the Stop
 * hook (scripts/demos/stop-hook.mjs).
 */

import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { affected } from './manifest.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function changedFiles() {
  let base = 'HEAD';
  try {
    base = git('merge-base', 'HEAD', 'origin/main');
  } catch {
    // No origin/main (a fresh clone without fetch): compare to HEAD only.
  }
  const lists = [
    git('diff', '--name-only', base),
    git('diff', '--name-only', '--cached', base),
    git('ls-files', '--others', '--exclude-standard'),
  ];
  return [...new Set(lists.join('\n').split('\n').filter(Boolean))];
}

// Importable (run.mjs uses changedFiles); only prints when run directly.
const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
const result = isMain ? affected(changedFiles()) : [];
const stale = result.filter((r) => !r.refreshed);
const auto = stale.filter((r) => r.shot.track === 'auto');
const real = stale.filter((r) => r.shot.track === 'real');
const manual = stale.filter((r) => r.shot.track === 'manual');

if (!isMain) {
  // Imported: nothing to print.
} else if (process.argv.includes('--json')) {
  console.log(JSON.stringify({
    auto: auto.map((r) => r.shot.name),
    real: real.map((r) => r.shot.name),
    manual: manual.map((r) => r.shot.name),
  }));
} else {
  report();
}

function report() {
  if (!stale.length) {
    console.log('No showcased media depends on what changed.');
    return;
  }

  const line = (r) =>
    `  ${r.shot.name.padEnd(18)} ${r.shot.usedBy.join(', ').padEnd(26)} ← ${r.hits.slice(0, 3).join(', ')}` +
    (r.hits.length > 3 ? ` +${r.hits.length - 3} more` : '');

  if (auto.length) {
    console.log('Media this change may have made stale (automatic, safe to run: muted, off screen):');
    auto.forEach((r) => console.log(line(r)));
    console.log(`\n  npm run demos -- --only ${auto.map((r) => r.shot.name).join(',')}\n`);
  }
  if (real.length) {
    console.log('Shots only a real session can make. Do not run these yourself; tell Omkar:');
    real.forEach((r) => console.log(line(r)));
    console.log(`\n  npm run demos:real   (needs his app running with Spotify playing)\n`);
  }
  if (manual.length) {
    console.log('Hand-cut media that may be out of date (mention it, nothing to run):');
    manual.forEach((r) => console.log(line(r)));
    console.log('');
  }
  console.log('Also check that the README and docs/index.html text still describe what changed.');
}

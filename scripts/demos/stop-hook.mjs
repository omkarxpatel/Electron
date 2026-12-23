#!/usr/bin/env node
/*
 * Claude Code Stop hook: once per session, if the change touches a screen the
 * README or the site shows and the media for it was not refreshed in the same
 * change, keep the session from ending and tell it what to run.
 *
 * Installed in ~/.claude/settings.json through ~/.claude/hooks/
 * demo-media-reminder.sh, not in this repo's .claude/settings.json: .claude/
 * is untracked, so a worktree session (where nearly all work here happens)
 * never sees the main checkout's project settings. The wrapper runs this file
 * only for checkouts under the repo's own path.
 *
 * Once per session, keyed on session_id. A reminder on every stop would hold
 * every turn hostage to a judgement call: a copy change on the DJ view does
 * not need a re-shoot, and the session may stop mid-task to ask a question.
 * stop_hook_active stops a loop inside one turn.
 *
 * Every failure is silent and exits 0. A broken reminder must never keep a
 * session from ending.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (input.stop_hook_active) process.exit(0);

  const session = String(input.session_id ?? '').replace(/[^\w-]/g, '');
  const markerDir = join(tmpdir(), 'av-demos-reminded');
  const marker = session && join(markerDir, session);
  if (marker && existsSync(marker)) process.exit(0);

  const { changedFiles } = await import('./check.mjs');
  const { affected } = await import('./manifest.mjs');
  const stale = affected(changedFiles()).filter((r) => !r.refreshed);
  const names = (track) => stale.filter((r) => r.shot.track === track).map((r) => r.shot.name);
  const auto = names('auto');
  const real = names('real');
  const manual = names('manual');
  // Hand-cut media alone has nothing to run; not worth stopping a session for.
  if (!auto.length && !real.length) process.exit(0);

  if (marker) {
    mkdirSync(markerDir, { recursive: true });
    writeFileSync(marker, new Date().toISOString());
  }

  const lines = [
    'This change touches screens the README and the website show, and their demo media was not refreshed in it.',
  ];
  if (auto.length) {
    lines.push(
      `- Re-shoot (automatic: muted, off screen, a few minutes): npm run demos -- --only ${auto.join(',')}`,
      '  Look at what it wrote to docs/media/ before committing, and commit it with this work.',
    );
  }
  if (real.length) {
    lines.push(`- Only a real session can make ${real.join(', ')}. Do not run demos:real yourself; tell Omkar which ones and why.`);
  }
  if (manual.length) lines.push(`- Hand-cut media that may be out of date: ${manual.join(', ')}. Mention it; nothing to run.`);
  lines.push(
    '- Check the README and docs/index.html text still describe what changed.',
    'If the work is not finished, finish it first. If the change cannot affect how those screens look, say so and stop.',
    '`npm run demos:check` shows which files made each shot stale. This reminder fires once per session.',
  );

  console.log(JSON.stringify({ decision: 'block', reason: lines.join('\n') }));
} catch {
  // Silent by design: see the header.
}
process.exit(0);

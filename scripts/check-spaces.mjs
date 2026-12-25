#!/usr/bin/env node
/**
 * Regression check for the spaces model, the settings catalogue and Tools /
 * settings search (`src/spaces/*`, `src/settings/catalog.ts`).
 *
 * There is no test suite here, and typecheck cannot tell you that a card
 * vanished or Esc closed the wrong layer. Every failure this guards is silent:
 *
 *   - a hidden or unavailable tool still shows a card, or the numbered
 *     shortcuts skip a number, so Cmd+2 opens something the user did not see.
 *   - a hidden-space list read from disk that lets a junk value through, or
 *     that lets Listen or Visuals only be hidden: the app would have no way back.
 *   - the DJ hide switch allowed while Auto DJ or a Learn run holds the
 *     session: the space disappears and its off switch goes with it.
 *   - Esc closing a lower layer while a higher one is open.
 *   - a setting that exists in the sheet but not in search, or the reverse,
 *     because the catalogue lost an entry or ranks a description above a title.
 *
 * The three modules import nothing (`import type` is erased), so they compile
 * standalone and run under plain node. Keep them that way or this check drops out.
 *
 *   npm run check:spaces
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let failures = 0;

function check(label, ok, detail) {
  if (ok) {
    console.log(`  ok    ${label}${detail ? `  (${detail})` : ''}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? `  (${detail})` : ''}`);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Compile ─────────────────────────────────────────────────────────────

const out = mkdtempSync(join(tmpdir(), 'check-spaces-'));
let model;
let search;
let catalog;
try {
  execFileSync(
    'npx',
    [
      'tsc',
      'src/spaces/model.ts',
      'src/spaces/search.ts',
      'src/settings/catalog.ts',
      '--outDir', out,
      '--module', 'esnext',
      '--target', 'es2022',
      '--moduleResolution', 'bundler',
      '--skipLibCheck',
    ],
    { stdio: 'pipe' },
  );
  // tsc keeps the common root of its inputs, so the layout is <out>/spaces and <out>/settings.
  model = await import(pathToFileURL(join(out, 'spaces', 'model.js')).href);
  search = await import(pathToFileURL(join(out, 'spaces', 'search.js')).href);
  catalog = await import(pathToFileURL(join(out, 'settings', 'catalog.js')).href);
} catch (e) {
  console.log('  FAIL  modules compile and load');
  console.log(String(e.stdout ?? e.message ?? e).split('\n').slice(0, 8).join('\n'));
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });

const { toolCards, cardForShortcut, sanitizeHiddenSpaces, djHideLock, escTarget } = model;
const { searchTools, searchSettings } = search;
const { SETTINGS, CATEGORY_LABELS, settingById } = catalog;

// ── Tool cards ──────────────────────────────────────────────────────────

const base = {
  space: 'listen',
  signedIn: true,
  stems: { kind: 'ready' },
  autoDjOn: false,
  hidden: [],
};
const ids = (cards) => cards.map((c) => c.id);
const get = (cards, id) => cards.find((c) => c.id === id);

console.log('Tool cards');
{
  const cards = toolCards(base);
  check('default ids', same(ids(cards), ['listen', 'dj', 'stems', 'visuals']), ids(cards).join(','));
  check('default shortcuts', same(cards.map((c) => c.shortcut), [1, 2, 3, 4]));
  check('Listen is current, "Open now"', get(cards, 'listen').current && get(cards, 'listen').status === 'Open now');
  check('TOOL_ORDER', same(model.TOOL_ORDER, ['listen', 'dj', 'stems', 'visuals']));
}
{
  const cards = toolCards({ ...base, hidden: ['dj'] });
  check('hidden dj drops the DJ card', same(ids(cards), ['listen', 'stems', 'visuals']));
  check('shortcuts renumber over visible cards', same(cards.map((c) => c.shortcut), [1, 2, 3]));
  check('shortcut 2 is Stems', cardForShortcut(cards, 2)?.id === 'stems');
  check('shortcut 9 is null', cardForShortcut(cards, 9) === null);
}
{
  const cards = toolCards({ ...base, hidden: ['dj', 'stems'] });
  check('Listen and Visuals only survive hiding', same(ids(cards), ['listen', 'visuals']));
}
{
  const cards = toolCards({ ...base, stems: { kind: 'hidden' } });
  check('stems hidden removes the Stems card', !get(cards, 'stems'));
}
{
  const reason = 'Turn off Auto DJ to use Stems';
  const s = get(toolCards({ ...base, stems: { kind: 'disabled', reason } }), 'stems');
  check('stems disabled carries the reason', s.availability.kind === 'disabled' && s.availability.reason === reason);
  check('stems disabled status is the reason', s.status === reason);
}
{
  const dj = get(toolCards({ ...base, signedIn: false }), 'dj');
  check(
    'signed out disables DJ',
    dj.availability.kind === 'disabled' && dj.availability.reason === 'Connect Spotify to use the DJ',
  );
}
{
  const cards = toolCards({ ...base, space: 'stems' });
  const v = get(cards, 'visuals');
  check('Visuals only disabled in Stems', v.availability.kind === 'disabled' && v.availability.reason === 'Leave Stems first');
  check('Stems is current', get(cards, 'stems').current);
}
{
  const dj = get(toolCards({ ...base, autoDjOn: true }), 'dj');
  check('Auto DJ on status', dj.status === 'Auto DJ on');
  check('Auto DJ off status', get(toolCards(base), 'dj').status === 'Suggests what plays next');
}

// ── Hidden spaces and the DJ lock ───────────────────────────────────────

console.log('Hidden spaces');
check(
  'sanitize keeps only known hideable ids, once',
  same(sanitizeHiddenSpaces(['dj', 'dj', 'listen', 'vj', 3, null]), ['dj']),
);
check('sanitize non-array', same(sanitizeHiddenSpaces('dj'), []) && same(sanitizeHiddenSpaces(undefined), []));
{
  const a = djHideLock({ autoDjOn: true, learnerActive: false });
  check('Auto DJ locks hiding DJ', a.kind === 'locked' && a.reason === 'Turn off Auto DJ first');
  const l = djHideLock({ autoDjOn: false, learnerActive: true });
  check('Learn run locks hiding DJ', l.kind === 'locked' && l.reason === 'Stop the Learn run first');
  check('nothing running is free', djHideLock({ autoDjOn: false, learnerActive: false }).kind === 'free');
}

// ── Esc ─────────────────────────────────────────────────────────────────

console.log('Esc');
{
  const all = { launcherOpen: true, routingOpen: true, settingsOpen: true, immersive: true, space: 'dj' };
  check('launcher first', escTarget(all) === 'launcher');
  check('then routing', escTarget({ ...all, launcherOpen: false }) === 'routing');
  check('then settings', escTarget({ ...all, launcherOpen: false, routingOpen: false }) === 'settings');
  check(
    'then visuals',
    escTarget({ ...all, launcherOpen: false, routingOpen: false, settingsOpen: false }) === 'visuals',
  );
  const bare = { launcherOpen: false, routingOpen: false, settingsOpen: false, immersive: false };
  check('then a non-Listen space', escTarget({ ...bare, space: 'dj' }) === 'space');
  check('Listen with nothing open is none', escTarget({ ...bare, space: 'listen' }) === 'none');
}

// ── Search ──────────────────────────────────────────────────────────────

console.log('Search');
{
  const find = (q) => searchSettings(q, SETTINGS, CATEGORY_LABELS).map((e) => e.id);
  check('glow finds Glow first', find('glow')[0] === 'glow', find('glow').join(','));
  check('resolution finds scopeResolution', find('resolution').includes('scopeResolution'));
  check('whitespace and case ignored', same(find('  GLOW '), find('glow')));
  check('empty query returns nothing', same(find(''), []) && same(find('   '), []));
  {
    const r = find('lyrics');
    check('title match outranks description-only', r.indexOf('showLyrics') !== -1 && r.indexOf('showLyrics') < r.indexOf('kineticLyrics'), r.join(','));
  }
  check('multi-term "auto tint" finds autoTint', find('auto tint').includes('autoTint'), find('auto tint').join(','));
  check('every term must match', same(find('glow zzzz'), []));

  const cards = toolCards(base);
  const order = searchTools('dj', cards);
  check('searchTools puts DJ first', cards[order[0]]?.id === 'dj', order.map((i) => cards[i].id).join(','));
  check('searchTools empty query', same(searchTools('', cards), []));
  {
    // The description-only card comes first in the list, so a title match
    // can only win by ranking, not by position.
    const two = [
      { label: 'Other', description: 'Mixes the next track in.' },
      { label: 'Mix', description: 'Blends two songs.' },
    ];
    check('searchTools ranks a title match first', same(searchTools('mix', two), [1, 0]), searchTools('mix', two).join(','));
  }
  check("apostrophe folds (song's finds song’s)", find("song's").includes('autoTint'), find("song's").join(','));
}

// ── Catalogue ───────────────────────────────────────────────────────────

console.log('Catalogue');
{
  const seen = new Set();
  const dup = SETTINGS.filter((e) => (seen.has(e.id) ? true : (seen.add(e.id), false))).map((e) => e.id);
  check('ids unique', dup.length === 0, dup.join(','));
  const blank = SETTINGS.filter((e) => e.description.trim().length === 0).map((e) => e.id);
  check('every setting has a description', blank.length === 0, blank.join(','));
  const strayCat = SETTINGS.filter((e) => !(e.category in CATEGORY_LABELS)).map((e) => e.id);
  check('every category is labelled', strayCat.length === 0, strayCat.join(','));
  const untitled = SETTINGS.filter((e) => e.title.trim().length === 0).map((e) => e.id);
  check('every setting has a title', untitled.length === 0, untitled.join(','));
  let threw = false;
  try {
    settingById('nope');
  } catch {
    threw = true;
  }
  check('settingById throws on an unknown id', threw);
  check('settingById finds glow', settingById('glow').id === 'glow');
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);

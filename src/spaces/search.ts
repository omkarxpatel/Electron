/**
 * Search for the Tools launcher (tools) and the settings sheet (settings).
 *
 * Import-free except `import type`, so `npm run check:spaces` can run it under
 * plain node. Scoring is deliberately dumb: title-prefix 3, title-contains 2,
 * anything else 1, summed over terms, and every term must match somewhere.
 */

import type { SettingEntry } from '../settings/catalog';

function terms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

function scoreTerm(term: string, title: string): number {
  if (title.startsWith(term)) return 3;
  if (title.includes(term)) return 2;
  return 1;
}

/** Indices into `cards`, best first; ties keep the original order. */
export function searchTools(
  query: string,
  cards: readonly { label: string; description: string }[],
): number[] {
  const ts = terms(query);
  if (ts.length === 0) return [];
  const hits: { i: number; score: number }[] = [];
  cards.forEach((c, i) => {
    const title = c.label.toLowerCase();
    const hay = `${title} ${c.description.toLowerCase()}`;
    if (!ts.every((t) => hay.includes(t))) return;
    hits.push({ i, score: ts.reduce((s, t) => s + scoreTerm(t, title), 0) });
  });
  return hits.sort((a, b) => b.score - a.score || a.i - b.i).map((h) => h.i);
}

/** Entries matching every term, best first; ties keep catalogue order. `labels` maps category id to its heading. */
export function searchSettings(
  query: string,
  entries: readonly SettingEntry[],
  labels: Record<string, string>,
): SettingEntry[] {
  const ts = terms(query);
  if (ts.length === 0) return [];
  const hits: { e: SettingEntry; i: number; score: number }[] = [];
  entries.forEach((e, i) => {
    const title = e.title.toLowerCase();
    const hay = `${title} ${(e.context ?? '').toLowerCase()} ${e.description.toLowerCase()} ${(labels[e.category] ?? '').toLowerCase()}`;
    if (!ts.every((t) => hay.includes(t))) return;
    hits.push({ e, i, score: ts.reduce((s, t) => s + scoreTerm(t, title), 0) });
  });
  return hits.sort((a, b) => b.score - a.score || a.i - b.i).map((h) => h.e);
}

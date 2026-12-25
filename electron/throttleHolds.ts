/**
 * Who is keeping a window's timers at full rate.
 *
 * Chromium throttles a hidden or covered page's timers to about 1 Hz. Two
 * features have to defeat that on the main window: the overnight learner (its
 * tick counts at 0.1 s) and the Stage (its feed leaves the main renderer,
 * which is exactly the window that gets covered while the Stage is up).
 *
 * Each used to be able to switch throttling back on directly. With two owners
 * that is a bug waiting for a stage-and-learner overlap: closing the Stage
 * would re-enable throttling under a learner run that is still measuring, and
 * its "seconds heard" would quietly lie. So throttling is OFF while any holder
 * remains, and only the last release turns it on.
 */

import type { WebContents } from 'electron';

export type ThrottleHolder = 'learner' | 'stage';

// Weak, so a closed window's entry goes with it and nothing here keeps a
// destroyed webContents alive.
const holds = new WeakMap<WebContents, Set<ThrottleHolder>>();

export function setThrottleHold(wc: WebContents, holder: ThrottleHolder, on: boolean): void {
  // Touching a destroyed webContents throws; there is nothing left to restore.
  if (wc.isDestroyed()) {
    holds.delete(wc);
    return;
  }
  let set = holds.get(wc);
  if (set === undefined) {
    set = new Set();
    holds.set(wc, set);
  }
  if (on) set.add(holder);
  else set.delete(holder);
  wc.setBackgroundThrottling(set.size === 0);
}

export function throttleHolders(wc: WebContents): string[] {
  return [...(holds.get(wc) ?? [])];
}

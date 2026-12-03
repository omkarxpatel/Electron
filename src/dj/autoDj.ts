/**
 * When Auto DJ picks the next song, and when it hands that pick to Spotify.
 *
 * Choose early, queue late. Spotify's API can add to the queue but cannot
 * take anything back out of it, so a queued pick is final: the only undo is
 * skipping it when it comes round. Queueing as soon as a song starts would
 * commit before the app has heard much of it, and would leave no window to
 * change our mind. Queueing in the last few seconds would race Spotify, which
 * moves on to the next song about 2 s before `progress_ms` reaches the
 * song's length. So the pick is made once the live measurement has had time
 * to settle, shown with its reasons for most of the song, and only queued
 * near the end.
 *
 * Import-free on purpose: `check:enhancer` compiles this standalone and runs
 * it under plain node, which cannot resolve a relative import.
 */

// ── Timing ───────────────────────────────────────────────────────────────

/** How long into a song before the pick is made. The enhancer's live key and
 *  tempo read the playing song as it goes; for the first few seconds they are
 *  still settling, and a pick made then would rank against a guess. */
export const PICK_AFTER_MS = 20_000;

/** How long before the end the pick is queued. Well clear of Spotify moving
 *  on early, and of a hidden window polling only every 10 s. */
export const QUEUE_BEFORE_END_MS = 30_000;

/** What the auto DJ should do on this tick for the playing song. */
export type AutoAction = 'wait' | 'pick' | 'queue';

export interface AutoTick {
  /** Where the playing song is, interpolated since the last poll. */
  progressMs: number;
  durationMs: number;
  /** Whether a pick has been made for this song. */
  hasPick: boolean;
  /** Whether that pick has already gone to Spotify. */
  queued: boolean;
}

/**
 * The step for one tick.
 *
 * A song too short to listen for `PICK_AFTER_MS` and still leave the queue
 * window is picked the moment the queue window opens, whichever comes first,
 * so a one-minute interlude still hands over to something.
 */
export function autoStep(t: AutoTick): AutoAction {
  if (t.queued) return 'wait';
  if (!Number.isFinite(t.durationMs) || t.durationMs <= 0) return 'wait';
  const remaining = t.durationMs - t.progressMs;
  const queueWindow = remaining <= QUEUE_BEFORE_END_MS;
  if (!t.hasPick) return t.progressMs >= PICK_AFTER_MS || queueWindow ? 'pick' : 'wait';
  return queueWindow ? 'queue' : 'wait';
}

/** Milliseconds until the pick is queued, for the countdown on screen. Null
 *  once it is due, or when the length is unknown. */
export function msUntilQueue(progressMs: number, durationMs: number): number | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const until = durationMs - QUEUE_BEFORE_END_MS - progressMs;
  return until > 0 ? until : null;
}

/**
 * The first ranked candidate that is allowed.
 *
 * Excluded: anything already played while Auto DJ was on (a set that repeats
 * itself is the clearest sign nobody is choosing), and anything the listener
 * swapped away from for this song.
 */
export function firstAllowed<T extends { id: string }>(
  ranked: readonly T[],
  excluded: ReadonlySet<string>,
): T | null {
  for (const item of ranked) if (!excluded.has(item.id)) return item;
  return null;
}

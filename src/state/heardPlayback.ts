// What the listener is hearing, given that the stems arrive D seconds late.
// Spotify's state describes the moment it was fetched; the lyrics, artwork and
// progress on the Stems screen must describe now - D, or they run ahead of the
// audio. Import-free: compiled standalone by `npm run check:stems`.

export interface Timed<T> {
  value: T;
  receivedAtMs: number;
}

/** Longer than any D the screen accepts, with room for a late poll. */
export const HEARD_HISTORY_MS = 15000;
/** A poll in flight when a seek was sent can still carry the old position. */
export const SEEK_LOCKOUT_MS = 1100;

/** The entry in effect at atMs. Before the first entry the oldest stands in:
 *  a screen opened seconds ago has nothing older, and blank is worse. */
export function entryAt<T>(history: readonly Timed<T>[], atMs: number): Timed<T> | null {
  if (history.length === 0) return null;
  let found = history[0];
  for (const e of history) {
    if (e.receivedAtMs <= atMs) found = e;
    else break;
  }
  return found;
}

/** Drop entries that ended before the cutoff, keeping the one in effect at it. */
export function pruneBefore<T>(history: readonly Timed<T>[], cutoffMs: number): Timed<T>[] {
  const keep = entryAt(history, cutoffMs);
  if (!keep) return [];
  return history.slice(history.indexOf(keep));
}

/** Playback position at atMs, from a snapshot received at receivedAtMs.
 *  Clamped to the duration so a stale snapshot cannot show past the end. */
export function progressAt(
  s: { progress_ms: number; is_playing: boolean; item: { duration_ms: number } | null },
  receivedAtMs: number,
  atMs: number,
): number {
  if (!s.is_playing) return s.progress_ms;
  const p = s.progress_ms + (atMs - receivedAtMs);
  return s.item ? Math.min(p, s.item.duration_ms) : p;
}

/** When the next entry becomes the heard one, or null if none is pending. */
export function nextChangeMs<T>(history: readonly Timed<T>[], delayMs: number, nowMs: number): number | null {
  for (const e of history) {
    const at = e.receivedAtMs + delayMs;
    if (at > nowMs) return at;
  }
  return null;
}

/** True while the heard snapshot predates the seek, so it must not be trusted. */
export function seekPending(seekSentAtMs: number, heardReceivedAtMs: number): boolean {
  return heardReceivedAtMs < seekSentAtMs + SEEK_LOCKOUT_MS;
}

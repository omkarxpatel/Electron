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

// ── The heard snapshot ─────────────────────────────────────────────────────

/** What a song-timed consumer reads. */
export interface Heard<T> {
  playback: T;
  /** When the snapshot in `playback` arrived, for the seek marker. */
  receivedAtMs: number;
  delayMs: number;
}

/** What one render leaves for the next. */
export interface HeardMemo<T> {
  history: Timed<T>[];
  entry: Timed<T>;
  delayMs: number;
  out: Heard<T>;
}

/** The fields a snapshot's position is re-anchored from. */
interface Positioned {
  progress_ms: number | null;
  is_playing: boolean;
  item: { duration_ms: number } | null;
}

/**
 * The snapshot heard now, for one render. Pure, so the hook can run it during
 * render: with delayMs 0 the heard snapshot must be the live one, by identity
 * and in the same render, or every consumer runs one render behind
 * usePlayback() with Stems closed.
 *
 * When the delay changes, the snapshot handed over was not heard delayMs after
 * it arrived, so its own progress_ms is wrong by the difference, and it is
 * re-anchored to the position heard now. That is Stems opening (0 to D) and
 * closing (D to 0, as an error or unsupported does while filling or running).
 * When only the open re-anchored, every close handed over the newest live
 * snapshot with a progress_ms up to one poll (1.5 s) old, and consumers anchor
 * on a new snapshot as it arrives, so lyrics and progress trailed the sound by
 * up to that much until the next poll. A null snapshot or a null position is
 * passed through, not invented.
 */
export function heardAt<T extends Positioned | null>(
  prev: HeardMemo<T> | null,
  live: T,
  delayMs: number,
  nowMs: number,
): HeardMemo<T> {
  let history = prev ? prev.history : [];
  // Append only when the newest entry is not already `live`: StrictMode runs
  // render twice, and a second append would stamp the snapshot as received
  // later than it was.
  if (history.length === 0 || history[history.length - 1].value !== live) {
    history = pruneBefore([...history, { value: live, receivedAtMs: nowMs }], nowMs - HEARD_HISTORY_MS);
  }
  // Never null: the history holds `live` at least.
  const entry = entryAt(history, nowMs - delayMs) as Timed<T>;
  if (prev && prev.entry === entry && prev.delayMs === delayMs) {
    // Same entry, same delay: the same object, so the lyrics and progress
    // clocks that re-anchor on a changed snapshot are not churned.
    return { history, entry, delayMs, out: prev.out };
  }
  const v = entry.value;
  let playback = v;
  if (prev && prev.delayMs !== delayMs && v && v.progress_ms !== null) {
    playback = {
      ...v,
      progress_ms: progressAt({ progress_ms: v.progress_ms, is_playing: v.is_playing, item: v.item }, entry.receivedAtMs, nowMs - delayMs),
    };
  }
  return { history, entry, delayMs, out: { playback, receivedAtMs: entry.receivedAtMs, delayMs } };
}

// ── A heard value ──────────────────────────────────────────────────────────

/** What one render of useHeardValue leaves for the next, and its answer. */
export interface HeardValue<T> {
  history: readonly Timed<T>[];
  value: T;
}

/**
 * The value that was in effect delayMs ago, for one render: the one that
 * belongs to what is being heard, as heardAt is for a playback snapshot. Pure,
 * so the hook can run it during render. With delayMs 0 the answer is `live`
 * itself. Looked up by time, a wall clock set back since the newest entry was
 * stamped (Date.now() is not monotonic) would hand an older value to a screen
 * with Stems closed.
 */
export function heardValueAt<T>(
  history: readonly Timed<T>[],
  live: T,
  delayMs: number,
  nowMs: number,
): HeardValue<T> {
  let next = history;
  // Append only when the newest entry is not already `live`, as heardAt does:
  // StrictMode renders twice, and a second append would stamp the value as
  // arriving later than it did. Object.is, as React compares: with !== a NaN
  // never equals itself, so it would be stamped again on every render.
  if (next.length === 0 || !Object.is(next[next.length - 1].value, live)) {
    next = pruneBefore([...next, { value: live, receivedAtMs: nowMs }], nowMs - HEARD_HISTORY_MS);
  }
  if (delayMs === 0) return { history: next, value: live };
  // Never null: the history holds `live` at least.
  return { history: next, value: (entryAt(next, nowMs - delayMs) as Timed<T>).value };
}

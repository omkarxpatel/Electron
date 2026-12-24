import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { SpotifyPlaybackState } from '../spotify/types';
import { heardAt, heardValueAt, nextChangeMs, type Heard, type HeardMemo, type Timed } from './heardPlayback';

// ── Heard playback ─────────────────────────────────────────────────────────
// With Stems open the music reaches the ears delayMs after Spotify plays it,
// but every snapshot describes the moment it was fetched. A consumer that
// reads the live snapshot shows lyrics, progress and artwork delayMs ahead of
// the sound. Nothing errors when it does: the words just land early.

export type HeardPlayback = Heard<SpotifyPlaybackState | null>;

export const HeardPlaybackContext = createContext<HeardPlayback | null>(null);

/** Throws outside the provider: a default value would never update, so a
 *  consumer mounted outside it would show a frozen song with no error. */
export function useHeardPlayback(): HeardPlayback {
  const v = useContext(HeardPlaybackContext);
  if (!v) throw new Error('useHeardPlayback must be used within <HeardPlaybackContext.Provider>');
  return v;
}

/** Id of the track being heard, or null: the item's id, as the live id was read before Stems. */
export function useHeardPlayingId(): string | null {
  return useHeardPlayback().playback?.item?.id ?? null;
}

export function useHeardPlaybackState(
  live: SpotifyPlaybackState | null,
  delayMs: number,
): HeardPlayback {
  const memoRef = useRef<HeardMemo<SpotifyPlaybackState | null> | null>(null);
  const [tick, setTick] = useState(0);

  // Computed during render, not in an effect: with delayMs 0 the heard value
  // must be the live one in the same render, or every consumer runs one
  // render behind usePlayback() with Stems closed. See heardAt.
  const memo = heardAt(memoRef.current, live, delayMs, Date.now());
  memoRef.current = memo;

  // The only thing an effect does: wake the component when a later entry
  // becomes the heard one. `tick` re-arms it after each firing, so a timer
  // that lands a hair early cannot leave the heard song stuck.
  useEffect(() => {
    const at = nextChangeMs(memoRef.current?.history ?? [], delayMs, Date.now());
    if (at === null) return;
    const id = window.setTimeout(() => setTick((t) => t + 1), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(id);
  }, [live, delayMs, tick]);

  return memo.out;
}

/**
 * The value that was in effect delayMs ago: the one that belongs to what is
 * being heard, as useHeardPlaybackState is for the snapshot.
 *
 * With Stems open, every Stems visual shows audio captured D ago, under the
 * Mac's volume as it was then. Fed the live capture compensation, they jumped
 * the moment the slider moved: from 100% to 50% put 32 dB on stems captured at
 * full level, so for D the stage saturated, the meters pinned and their peak
 * ticks held the inflated level, then everything dropped back just as the
 * change was heard. scheduleCompensation applies the same rule on the audio
 * side, starting the engine's own glide D later.
 */
export function useHeardValue<T>(live: T, delayMs: number): T {
  const historyRef = useRef<readonly Timed<T>[]>([]);
  const [tick, setTick] = useState(0);

  // Computed during render, as in useHeardPlaybackState: with delayMs 0 the
  // value must be `live` in the same render. See heardValueAt.
  const heard = heardValueAt(historyRef.current, live, delayMs, Date.now());
  historyRef.current = heard.history;

  // The only thing an effect does: wake the component when a later entry
  // becomes the heard one. `tick` re-arms it after each firing, so a timer
  // that lands a hair early cannot leave the old value standing.
  useEffect(() => {
    const at = nextChangeMs(historyRef.current, delayMs, Date.now());
    if (at === null) return;
    const id = window.setTimeout(() => setTick((t) => t + 1), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(id);
  }, [live, delayMs, tick]);

  return heard.value;
}

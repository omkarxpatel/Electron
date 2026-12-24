import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { SpotifyPlaybackState } from '../spotify/types';
import {
  HEARD_HISTORY_MS,
  entryAt,
  nextChangeMs,
  progressAt,
  pruneBefore,
  type Timed,
} from './heardPlayback';

// ── Heard playback ─────────────────────────────────────────────────────────
// With Stems open the music reaches the ears delayMs after Spotify plays it,
// but every snapshot describes the moment it was fetched. A consumer that
// reads the live snapshot shows lyrics, progress and artwork delayMs ahead of
// the sound. Nothing errors when it does: the words just land early.

export interface HeardPlayback {
  playback: SpotifyPlaybackState | null;
  /** When the snapshot in `playback` arrived, for the seek marker. */
  receivedAtMs: number;
  delayMs: number;
}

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

type LiveEntry = Timed<SpotifyPlaybackState | null>;

interface Last {
  entry: LiveEntry;
  delayMs: number;
  out: HeardPlayback;
}

export function useHeardPlaybackState(
  live: SpotifyPlaybackState | null,
  delayMs: number,
): HeardPlayback {
  const historyRef = useRef<LiveEntry[]>([]);
  const lastRef = useRef<Last | null>(null);
  const [tick, setTick] = useState(0);

  // Computed during render, not in an effect: with delayMs 0 the heard value
  // must be the live one in the same render, or every consumer runs one
  // render behind usePlayback() with Stems closed.
  const now = Date.now();
  const history = historyRef.current;
  // Append only when the newest entry is not already `live`: StrictMode runs
  // render twice, and a second append would stamp the snapshot as received
  // later than it was.
  if (history.length === 0 || history[history.length - 1].value !== live) {
    historyRef.current = pruneBefore([...history, { value: live, receivedAtMs: now }], now - HEARD_HISTORY_MS);
  }

  const entry = entryAt(historyRef.current, now - delayMs) as LiveEntry;
  const last = lastRef.current;
  let out: HeardPlayback;
  if (last && last.entry === entry && last.delayMs === delayMs) {
    // Same entry, same delay: the same object, so the lyrics and progress
    // clocks that re-anchor on a changed snapshot are not churned.
    out = last.out;
  } else {
    const v = entry.value;
    let playback = v;
    // The delay changed (Stems opened or closed): this snapshot was not heard
    // delayMs after it arrived, so its own progress_ms is wrong by the
    // difference. A null snapshot or a null position is passed through, not
    // invented.
    if (last && last.delayMs !== delayMs && delayMs > 0 && v && v.progress_ms !== null) {
      playback = {
        ...v,
        progress_ms: progressAt(
          { progress_ms: v.progress_ms, is_playing: v.is_playing, item: v.item },
          entry.receivedAtMs,
          now - delayMs,
        ),
      };
    }
    out = { playback, receivedAtMs: entry.receivedAtMs, delayMs };
  }
  lastRef.current = { entry, delayMs, out };

  // The only thing an effect does: wake the component when a later entry
  // becomes the heard one. `tick` re-arms it after each firing, so a timer
  // that lands a hair early cannot leave the heard song stuck.
  useEffect(() => {
    const at = nextChangeMs(historyRef.current, delayMs, Date.now());
    if (at === null) return;
    const id = window.setTimeout(() => setTick((t) => t + 1), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(id);
  }, [live, delayMs, tick]);

  return out;
}

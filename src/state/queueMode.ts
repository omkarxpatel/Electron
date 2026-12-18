import { useSyncExternalStore } from 'react';

/**
 * Where "Add to queue" sends a song, and the songs it sent that are still to
 * play.
 *
 * - 'instant': straight into Spotify's queue, as before 1.5.2. Spotify then
 *   handles every skip itself, so a skip always lands on the queued song. The
 *   cost is Spotify's: its queue cannot be reordered or taken back from.
 * - 'handoff': into the app's own Up Next (src/state/upNext.ts), handed to
 *   Spotify about 30 s before it plays. Draggable and removable, but a skip
 *   made before the hand-off has to be noticed after the fact and re-routed
 *   (src/spotify/useUpNextHandoff.ts). 1.5.10 to 1.5.16 kept finding new ways
 *   for that to misfire against Spotify's lagging state, which is why it is
 *   the opt-in and not the default.
 *
 * Module scope, like upNext.ts: the track menu, the queue page, the settings
 * panel and Auto DJ all read it, and no component sits over all four.
 */

export const QUEUE_MODES = ['instant', 'handoff'] as const;
export type QueueMode = (typeof QUEUE_MODES)[number];

const STORAGE_KEY = 'av.queueMode.v1';

/**
 * Only an explicit choice is stored, and the default is resolved here at
 * read time — the reason resolveSystemCapture in src/state/settings.ts gives:
 * a default written for everyone on first launch can never be changed by a
 * later release.
 */
const DEFAULT_QUEUE_MODE: QueueMode = 'instant';

function isQueueMode(v: unknown): v is QueueMode {
  return typeof v === 'string' && (QUEUE_MODES as readonly string[]).includes(v);
}

function readStored(): QueueMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isQueueMode(v) ? v : DEFAULT_QUEUE_MODE;
  } catch {
    return DEFAULT_QUEUE_MODE;
  }
}

let mode: QueueMode = readStored();
const listeners = new Set<() => void>();

export function getQueueMode(): QueueMode {
  return mode;
}

export function setQueueMode(next: QueueMode): void {
  if (next === mode) return;
  mode = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Unstorable just means the choice lasts this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useQueueMode(): QueueMode {
  return useSyncExternalStore(subscribe, getQueueMode, getQueueMode);
}

// ── Sent straight to Spotify, not yet heard ─────────────────────────────

/** Songs 'instant' mode sent to Spotify that have not been seen playing,
 *  oldest first. Auto DJ holds its pick while any are waiting, as it does for
 *  Up Next: queued 30 s before the end, the pick would land behind them, and
 *  the DJ would mix into a song that is not the one coming. */
let waiting: string[] = [];

export function noteSentToSpotify(trackId: string): void {
  waiting = [...waiting, trackId];
}

/** A song started. It and everything queued before it are no longer
 *  waiting: Spotify plays its queue in order, so reaching one means the
 *  earlier ones played or were skipped. `ids` takes the playing track's id and
 *  its `linked_from` id, since Spotify can report a relinked copy under a
 *  different id from the one that was queued. */
export function noteNowPlaying(ids: readonly string[]): void {
  let last = -1;
  for (const id of ids) last = Math.max(last, waiting.indexOf(id));
  if (last >= 0) waiting = waiting.slice(last + 1);
}

/** Drop songs Spotify's queue no longer lists. Without this, one song taken
 *  out of the queue somewhere else (the Spotify app can clear it) would hold
 *  Auto DJ back for the rest of the session. */
export function pruneWaiting(listed: ReadonlySet<string>): void {
  if (waiting.some((id) => !listed.has(id))) waiting = waiting.filter((id) => listed.has(id));
}

export function waitingCount(): number {
  return waiting.length;
}

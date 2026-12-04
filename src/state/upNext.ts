import { useSyncExternalStore } from 'react';
import type { SpotifyTrack } from '../spotify/types';

/**
 * The app's own play queue, because Spotify's cannot be edited.
 *
 * `POST /me/player/queue` is the whole of Spotify's queue API: there is no
 * remove, no reorder and no clear, and the February 2026 changelog still
 * lists only the add and the read. So a song handed to Spotify is final —
 * the only undo is skipping it when it plays.
 *
 * Queueing from this app therefore lands here instead, where a list can be
 * dragged into any order and anything can be taken out of it, and each song
 * is handed to Spotify only once it is about to be needed. That is the same
 * choose-early/queue-late shape Auto DJ already runs on (see
 * src/dj/autoDj.ts), for the same reason.
 *
 * Deliberately not persisted. A list of what to play next is about the
 * session you are in, and one restored from yesterday would start handing
 * songs to Spotify that you no longer remember asking for.
 *
 * Module scope rather than a hook's state: the right-click menu builds its
 * items in a plain module (src/spotify/trackMenu.ts) and Auto DJ reads the
 * count from inside its own loop, so there is no component both of them sit
 * under. `playlistIndex.ts` is the same shape for the same reason.
 */

export interface UpNextItem {
  /** Identity for React keys and for removal. The track id cannot do it:
   *  queueing the same song twice is allowed, and both copies would share
   *  one key and both vanish when either was removed. */
  id: string;
  track: SpotifyTrack;
}

let items: readonly UpNextItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function publish(next: readonly UpNextItem[]): void {
  items = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current list. Identity changes only when the list does, which is what
 *  `useSyncExternalStore` needs to avoid an infinite re-render. */
export function getUpNext(): readonly UpNextItem[] {
  return items;
}

/** How many songs are waiting. Read by Auto DJ, which holds its own pick
 *  back rather than queueing it ahead of songs you asked for. */
export function upNextCount(): number {
  return items.length;
}

export function enqueueUpNext(track: SpotifyTrack): void {
  seq += 1;
  publish([...items, { id: `up-next-${seq}`, track }]);
}

export function removeFromUpNext(id: string): void {
  const next = items.filter((item) => item.id !== id);
  if (next.length !== items.length) publish(next);
}

/** Moves the item at `from` so that it sits at index `to`. Out-of-range
 *  indices are ignored rather than clamped: a drop that lands nowhere should
 *  do nothing, not silently move the song somewhere else. */
export function moveInUpNext(from: number, to: number): void {
  if (from === to) return;
  if (from < 0 || from >= items.length) return;
  if (to < 0 || to >= items.length) return;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  publish(next);
}

/** Takes the head off, for the hand-off to Spotify. Removed before the
 *  request rather than after it, so a slow answer cannot hand the same song
 *  over twice; `restoreUpNextHead` puts it back if the request fails. */
export function takeUpNextHead(): UpNextItem | null {
  const head = items[0];
  if (!head) return null;
  publish(items.slice(1));
  return head;
}

/** Puts a failed hand-off back at the front, where it still is in play order.
 *  Appending it would silently demote the song behind everything else you
 *  queued, which reads as the app losing your place. */
export function restoreUpNextHead(item: UpNextItem): void {
  publish([item, ...items]);
}

export function useUpNext(): readonly UpNextItem[] {
  return useSyncExternalStore(subscribe, getUpNext, getUpNext);
}

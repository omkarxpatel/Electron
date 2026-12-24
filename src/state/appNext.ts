import { addToQueue, getQueue, invalidateQueueCache } from '../spotify/api';
import type { SpotifyTrack } from '../spotify/types';
import { restoreUpNextHead, takeUpNextHead, upNextCount } from './upNext';
import { getQueueMode } from './queueMode';

/**
 * The song the app means to play next, and handing it to Spotify early when
 * the listener skips.
 *
 * Normally the app's next song reaches Spotify only in the last 30 s of the
 * playing one (the Up Next hand-off, and Auto DJ queueing its pick), because
 * a song in Spotify's queue can never be taken back. A skip before that plays
 * whatever Spotify has next, the playlist's next song, and the queue the
 * listener set is passed over. Both skip paths come through here instead:
 * the app's own Next button before it skips, and a skip made in Spotify
 * itself once it has been noticed (src/spotify/useUpNextHandoff.ts).
 *
 * Up Next comes first, as it does for Auto DJ: the songs you queued yourself
 * play before the DJ's pick.
 *
 * Module scope, like upNext.ts: the Next button lives in useSpotify, the
 * hand-off in SpotifySection and the pick in the DJ panel, and no component
 * sits over all three.
 */

interface PendingPick {
  /** The song the pick follows. */
  forTrackId: string;
  track: SpotifyTrack;
}

let pending: PendingPick | null = null;
/** The playing song whose successor has already gone to Spotify, by any path.
 *  One hand-off per song: a second would queue two songs after it. */
let handedOffFor: string | null = null;

/** Auto DJ's pick for `forTrackId`, chosen and not yet queued. Kept until it
 *  is replaced or queued, not cleared when the song changes: a skip is
 *  noticed by the same poll that moves the DJ on, and the pick must still be
 *  there to read. Lookups check the song it belongs to. */
export function setPendingPick(forTrackId: string, track: SpotifyTrack): void {
  pending = { forTrackId, track };
}

/** Drop the pending pick: queued by Auto DJ itself, swapped, or Auto DJ off.
 *  With a song id, only that song's pick is dropped. */
export function clearPendingPick(forTrackId?: string): void {
  if (!pending) return;
  if (forTrackId === undefined || pending.forTrackId === forTrackId) pending = null;
}

export function markHandedOff(trackId: string): void {
  handedOffFor = trackId;
}

/** A hand-off that failed: the song may try again. */
export function clearHandedOff(trackId: string): void {
  if (handedOffFor === trackId) handedOffFor = null;
}

export function wasHandedOff(trackId: string): boolean {
  return handedOffFor === trackId;
}

/** Auto DJ's pick for `trackId`, if a skip should jump to it. Only in the
 *  'handoff' queue mode: with songs going straight to Spotify, a skip plays
 *  whatever Spotify has next and the app does not re-route it, which is the
 *  whole point of that mode (src/state/queueMode.ts). */
function pickFor(trackId: string): PendingPick | null {
  return getQueueMode() === 'handoff' && pending?.forTrackId === trackId ? pending : null;
}

/** Whether a skip from `trackId` has anything of the app's to play. Up Next
 *  counts in either mode: songs left in it when the mode is switched are
 *  still handed over as before. */
export function hasAppNext(trackId: string): boolean {
  if (wasHandedOff(trackId)) return false;
  return upNextCount() > 0 || pickFor(trackId) !== null;
}

/**
 * Hand the app's next song after `trackId` to Spotify now, ahead of a skip.
 * Resolves the id of the song queued, or null if there was none, so the
 * caller knows what a skip should land on. A failed Up Next hand-off goes
 * back to the front of the list.
 */
export async function queueAppNext(trackId: string): Promise<string | null> {
  if (wasHandedOff(trackId)) return null;
  const head = takeUpNextHead();
  if (head) {
    markHandedOff(trackId);
    try {
      await addToQueue(head.track.uri);
      return head.track.id;
    } catch (err) {
      restoreUpNextHead(head);
      handedOffFor = null;
      throw err;
    }
  }
  const pick = pickFor(trackId);
  if (!pick) return null;
  pending = null;
  markHandedOff(trackId);
  try {
    await addToQueue(pick.track.uri);
    return pick.track.id;
  } catch (err) {
    pending = pick;
    handedOffFor = null;
    throw err;
  }
}

/** How long a skip waits for Spotify to list the song it was just handed. */
const QUEUED_WAIT_MS = 3_000;
const QUEUED_POLL_MS = 250;

/**
 * Wait until `trackId` is first in Spotify's queue, before skipping onto it.
 *
 * Spotify does not promise to run player commands in the order they were
 * sent. A skip sent straight after the queue request could run first: it
 * played the playlist's next song, and the one the listener queued turned up
 * a song later, which reads as the app ignoring its own queue. Resolves either
 * way once the wait runs out — the queue read is not trusted enough to hold
 * a skip back for longer than that.
 *
 * First, not merely listed: the read also lists the playlist's upcoming songs,
 * and a song queued from the playlist that is playing is usually among them
 * already. Recorded on 1.5.14, that matched on the first read and the skip
 * went out without waiting at all.
 *
 * `onRead` sees each fresh read and when it was sent (performance.now()),
 * for a caller keeping its own record of what is queued.
 */
export async function untilQueued(
  trackId: string,
  onRead?: (q: Awaited<ReturnType<typeof getQueue>>, sentAtMs: number) => void,
): Promise<void> {
  const deadline = Date.now() + QUEUED_WAIT_MS;
  for (;;) {
    // Fresh each time: the cached read is up to 3 s old, from before the add.
    invalidateQueueCache();
    try {
      const sentAtMs = performance.now();
      const q = await getQueue();
      onRead?.(q, sentAtMs);
      if (q?.queue?.[0]?.id === trackId) return;
    } catch {
      // A failed read is no reason to hold the skip back.
      return;
    }
    if (Date.now() + QUEUED_POLL_MS >= deadline) return;
    await new Promise((resolve) => setTimeout(resolve, QUEUED_POLL_MS));
  }
}

/**
 * The skip landed on the app's next song anyway: Spotify's next song happened
 * to be the one the listener queued, or the DJ picked. Count it as played
 * rather than queueing it again, which would play it twice.
 */
export function consumeIfPlaying(prevTrackId: string, nowTrackId: string, upNextHeadId: string | null): boolean {
  if (upNextHeadId === nowTrackId) {
    takeUpNextHead();
    markHandedOff(prevTrackId);
    return true;
  }
  if (pending?.forTrackId === prevTrackId && pending.track.id === nowTrackId) {
    pending = null;
    markHandedOff(prevTrackId);
    return true;
  }
  return false;
}

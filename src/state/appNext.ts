import { addToQueue } from '../spotify/api';
import type { SpotifyTrack } from '../spotify/types';
import { restoreUpNextHead, takeUpNextHead, upNextCount } from './upNext';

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

/** Whether a skip from `trackId` has anything of the app's to play. */
export function hasAppNext(trackId: string): boolean {
  if (wasHandedOff(trackId)) return false;
  return upNextCount() > 0 || pending?.forTrackId === trackId;
}

/**
 * Hand the app's next song after `trackId` to Spotify now, ahead of a skip.
 * Resolves true if something was queued, so the caller knows a skip will
 * land on it. A failed Up Next hand-off goes back to the front of the list.
 */
export async function queueAppNext(trackId: string): Promise<boolean> {
  if (wasHandedOff(trackId)) return false;
  const head = takeUpNextHead();
  if (head) {
    markHandedOff(trackId);
    try {
      await addToQueue(head.track.uri);
      return true;
    } catch (err) {
      restoreUpNextHead(head);
      handedOffFor = null;
      throw err;
    }
  }
  const pick = pending?.forTrackId === trackId ? pending : null;
  if (!pick) return false;
  pending = null;
  markHandedOff(trackId);
  try {
    await addToQueue(pick.track.uri);
    return true;
  } catch (err) {
    pending = pick;
    handedOffFor = null;
    throw err;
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

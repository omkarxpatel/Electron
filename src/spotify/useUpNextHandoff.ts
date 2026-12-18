import { useEffect, useRef } from 'react';
import { addToQueue, getQueue, invalidateQueueCache, next as skipToNext } from './api';
import { getUpNext, restoreUpNextHead, takeUpNextHead, useUpNext } from '../state/upNext';
import { clearHandedOff, consumeIfPlaying, hasAppNext, markHandedOff, queueAppNext, untilQueued, wasHandedOff } from '../state/appNext';
import { skipLandedOnSpotifyNext } from '../dj/autoDj';
import { noteNowPlaying, pruneWaiting, waitingCount } from '../state/queueMode';
import type { SpotifyPlaybackState } from './types';

/**
 * Hands the first song in the app's Up Next to Spotify, late — and puts the
 * app's queue back in charge when the listener skips before that.
 *
 * Spotify's queue is append-only, so the moment a song goes into it the list
 * stops being editable. Holding each one back until it is nearly needed is
 * what keeps the rest of the list draggable — the same reason Auto DJ queues
 * its pick 30 seconds before the end rather than when it chooses it.
 *
 * Once per playing song: one song plays next, so one hand-off is all there
 * is to make. The guard is the track id and not a timer, because seeking
 * backwards makes the remaining time grow again and would otherwise queue a
 * second song.
 *
 * The cost of handing over late is a skip made before it: Spotify plays its
 * own next song, the playlist's, and the queue the listener set is passed
 * over. The app's Next button hands the song over before it skips (see
 * useSpotify's `next`); a skip made in Spotify, with the media keys or on
 * AirPods is only seen once the song has changed. So while the app has a song
 * waiting, this reads what Spotify says comes next, and a mid-song change onto
 * exactly that song is taken as a skip: the app's song is queued and Spotify
 * skipped again. Going back, or picking a song, lands somewhere else and is
 * left alone (src/dj/autoDj.ts, skipLandedOnSpotifyNext).
 */

/** How long before the end to hand the song over. Matches Auto DJ's
 *  QUEUE_BEFORE_END_MS, and is well clear of Spotify moving to the next
 *  track about two seconds early (see src/dj/autoDj.ts). */
export const HANDOFF_BEFORE_END_MS = 30_000;

/** How often Spotify's own next song is re-read while the app has a song
 *  waiting. The playlist rarely changes under a song, and each read is a
 *  request against the user's quota. */
const PREDICT_EVERY_MS = 20_000;
/** Wait after a song starts before reading what follows it, so the read is of
 *  the new song's queue rather than the old one's. */
const PREDICT_SETTLE_MS = 1_200;
/** A read that still describes the song before this one is taken again,
 *  fresh, after this long. */
const PREDICT_RETRY_MS = 1_000;
/** Reads allowed to disagree about what is playing before one is used. */
const PREDICT_TRIES = 4;

export function useUpNextHandoff(playback: SpotifyPlaybackState | null): void {
  const items = useUpNext();
  const sendingRef = useRef(false);
  /** The song before this one, as last seen: what a change is judged against. */
  const lastRef = useRef<{ trackId: string; remainingMs: number } | null>(null);
  /** Spotify's next song after `forTrackId`, as its queue last said. */
  const predictedRef = useRef<{ forTrackId: string; nextId: string | null } | null>(null);
  /** The song this hook just skipped away from, after queueing the app's own.
   *  Spotify's state trails a skip by about a second, so a queue read in that
   *  gap still shows the playlist song playing with ours next — and the change
   *  onto ours then looks like the listener skipping again. With two or more
   *  songs in Up Next that queued the second and skipped the first unheard. */
  const ownSkipFromRef = useRef<string | null>(null);

  const trackId = playback?.item?.id ?? null;
  const durationMs = playback?.item?.duration_ms ?? 0;
  const progressMs = playback?.progress_ms ?? 0;
  const playing = playback?.is_playing === true;
  const waiting = items.length;
  const watching = playing && trackId !== null && hasAppNext(trackId);

  // ── The late hand-off ──
  useEffect(() => {
    if (!playing || !trackId || durationMs <= 0 || waiting === 0) return;
    if (wasHandedOff(trackId) || sendingRef.current) return;
    if (durationMs - progressMs > HANDOFF_BEFORE_END_MS) return;

    const head = takeUpNextHead();
    if (!head) return;
    sendingRef.current = true;
    markHandedOff(trackId);
    void addToQueue(head.track.uri)
      .catch((err: unknown) => {
        console.error('useUpNextHandoff: addToQueue failed', err);
        // Back to the front, and the song is allowed to try again: the
        // alternative is a queue that quietly drops a song whenever the
        // network blinks.
        restoreUpNextHead(head);
        clearHandedOff(trackId);
      })
      .finally(() => {
        sendingRef.current = false;
      });
  }, [playing, trackId, durationMs, progressMs, waiting]);

  // ── A skip before the hand-off ──
  useEffect(() => {
    const last = lastRef.current;
    if (trackId) lastRef.current = { trackId, remainingMs: durationMs > 0 ? durationMs - progressMs : 0 };
    if (!last || !trackId || last.trackId === trackId) return;
    if (ownSkipFromRef.current === last.trackId) {
      ownSkipFromRef.current = null;
      return;
    }

    const predicted = predictedRef.current?.forTrackId === last.trackId ? predictedRef.current.nextId : null;
    const skipped = skipLandedOnSpotifyNext({
      prevRemainingMs: last.remainingMs,
      newTrackId: trackId,
      predictedNextId: predicted,
      handedOff: wasHandedOff(last.trackId),
    });
    if (!skipped || !hasAppNext(last.trackId)) return;
    // Spotify's next song may itself be the one the listener queued: it is
    // playing, so it counts as played rather than being queued again.
    if (consumeIfPlaying(last.trackId, trackId, getUpNext()[0]?.track.id ?? null)) return;
    void (async () => {
      try {
        const queued = await queueAppNext(last.trackId);
        if (queued) {
          // Set before the skip, and left set if it fails: our song is then
          // already in Spotify's queue behind this one, and a later skip onto
          // it must not be taken for the listener's either.
          ownSkipFromRef.current = trackId;
          await untilQueued(queued);
          await skipToNext();
          invalidateQueueCache();
        }
      } catch (err) {
        console.error('useUpNextHandoff: could not put the app queue back after a skip', err);
      }
    })();
  }, [trackId, durationMs, progressMs]);

  // ── Songs sent straight to Spotify, as they play ──
  // Auto DJ waits while any are still to come (src/state/queueMode.ts).
  // Here because this hook already sees every song change.
  const linkedId = playback?.item?.linked_from?.id ?? null;
  useEffect(() => {
    if (!trackId) return;
    noteNowPlaying(linkedId ? [trackId, linkedId] : [trackId]);
    if (waitingCount() === 0) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        const q = await getQueue();
        // Only a read of this song's queue can say what has left it; one from
        // before the change (see the prediction below) would drop the song
        // that just moved up.
        if (cancelled || q?.currently_playing?.id !== trackId) return;
        const listed = new Set<string>();
        for (const t of q.queue ?? []) {
          if (t?.id) listed.add(t.id);
          if (t?.linked_from?.id) listed.add(t.linked_from.id);
        }
        pruneWaiting(listed);
      } catch {
        // Pruned on the next song instead.
      }
    }, PREDICT_SETTLE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [trackId, linkedId]);

  // ── What Spotify would play next ──
  useEffect(() => {
    if (!watching || !trackId) return;
    let cancelled = false;
    let retry: number | undefined;
    const read = async (triesLeft: number) => {
      try {
        const q = await getQueue();
        if (cancelled) return;
        // The read can predate this song: getQueue hands back a response up
        // to 3 s old, and Spotify's queue trails a change by about a second.
        // Recorded on 1.5.14: the read 1.2 s into a song the app had just
        // skipped onto came from before the switch, so it named that same
        // song as next. The listener's skip off it then matched nothing, the
        // playlist's song played, and no fresh read was due for 20 s. Taken
        // anyway once the tries run out, which is no worse than before.
        if (q?.currently_playing?.id !== trackId && triesLeft > 1) {
          invalidateQueueCache();
          retry = window.setTimeout(() => void read(triesLeft - 1), PREDICT_RETRY_MS);
          return;
        }
        predictedRef.current = { forTrackId: trackId, nextId: q?.queue?.[0]?.id ?? null };
      } catch {
        // A missed read just means the next skip is left alone.
      }
    };
    const first = window.setTimeout(() => void read(PREDICT_TRIES), PREDICT_SETTLE_MS);
    const every = window.setInterval(() => void read(PREDICT_TRIES), PREDICT_EVERY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(every);
      window.clearTimeout(retry);
    };
  }, [watching, trackId]);
}

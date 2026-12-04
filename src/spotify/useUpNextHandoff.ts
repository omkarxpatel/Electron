import { useEffect, useRef } from 'react';
import { addToQueue } from './api';
import { restoreUpNextHead, takeUpNextHead, useUpNext } from '../state/upNext';
import type { SpotifyPlaybackState } from './types';

/**
 * Hands the first song in the app's Up Next to Spotify, late.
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
 */

/** How long before the end to hand the song over. Matches Auto DJ's
 *  QUEUE_BEFORE_END_MS, and is well clear of Spotify moving to the next
 *  track about two seconds early (see src/dj/autoDj.ts). */
export const HANDOFF_BEFORE_END_MS = 30_000;

export function useUpNextHandoff(playback: SpotifyPlaybackState | null): void {
  const items = useUpNext();
  const sendingRef = useRef(false);
  const handedOffForRef = useRef<string | null>(null);

  const trackId = playback?.item?.id ?? null;
  const durationMs = playback?.item?.duration_ms ?? 0;
  const progressMs = playback?.progress_ms ?? 0;
  const playing = playback?.is_playing === true;
  const waiting = items.length;

  useEffect(() => {
    if (!playing || !trackId || durationMs <= 0 || waiting === 0) return;
    if (handedOffForRef.current === trackId || sendingRef.current) return;
    if (durationMs - progressMs > HANDOFF_BEFORE_END_MS) return;

    const head = takeUpNextHead();
    if (!head) return;
    sendingRef.current = true;
    handedOffForRef.current = trackId;
    void addToQueue(head.track.uri)
      .catch((err: unknown) => {
        console.error('useUpNextHandoff: addToQueue failed', err);
        // Back to the front, and the song is allowed to try again: the
        // alternative is a queue that quietly drops a song whenever the
        // network blinks.
        restoreUpNextHead(head);
        handedOffForRef.current = null;
      })
      .finally(() => {
        sendingRef.current = false;
      });
  }, [playing, trackId, durationMs, progressMs, waiting]);
}

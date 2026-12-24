import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import type { StemsHelperState } from '../types/api';
import { isStemsOpen, type StemsEvent, type StemsState } from '../audio/stemsMachine';
import type { StemsPlayer } from '../audio/stemsPlayer';
import type { StemsPlayerState } from '../audio/useAudioEngine';
import { createEnvelopeRing, pushEnvelope, type EnvelopeRing } from '../audio/stemEnvelopes';
import {
  ENVELOPE_INTERVAL_MS,
  UNITY_MIX,
  computeStemsDelay,
  effectiveGains,
  type StemMix,
  type StemName,
  type StemPart,
} from '../audio/stemsTiming';

/** What the four lanes keep. The screen draws the newest 30 s. */
const ENVELOPE_HISTORY_S = 30;

export interface StemsSession {
  state: StemsState;
  mix: StemMix;
  setPart(stem: StemName, patch: Partial<StemPart>): void;
  open(): void;
  close(): void;
  /** One ring for the hook's lifetime, read in place on every animation frame. */
  envelopes: EnvelopeRing;
  player: StemsPlayer | null;
}

/** Connects the helper, the engine's player and the reducer. Nothing is
 *  persisted: the open state and the part levels start fresh every launch. */
export function useStemsSession(
  state: StemsState,
  dispatch: Dispatch<StemsEvent>,
  playerState: StemsPlayerState,
): StemsSession {
  const [mix, setMix] = useState<StemMix>(UNITY_MIX);
  const ringRef = useRef<EnvelopeRing>(null as unknown as EnvelopeRing);
  if (ringRef.current === null) ringRef.current = createEnvelopeRing(ENVELOPE_HISTORY_S, ENVELOPE_INTERVAL_MS);

  // The subscriptions are made once per mount, so they read the latest of
  // these rather than the render they were made in.
  const stateRef = useRef(state);
  stateRef.current = state;
  const mixRef = useRef(mix);
  mixRef.current = mix;
  const playerRef = useRef<StemsPlayer | null>(null);
  const wiredRef = useRef<StemsPlayer | null>(null);
  const closesInFlightRef = useRef(0);

  // Every close goes through here so its idle can be told from a crash.
  const closeHelper = useCallback(() => {
    closesInFlightRef.current++;
    window.api.stems.close().catch(() => {}).finally(() => {
      closesInFlightRef.current--;
    });
  }, []);

  // ── Helper ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const offState = window.api.stems.onState((h: StemsHelperState) => {
      switch (h.kind) {
        case 'ready':
          dispatch({ kind: 'measured', delay: computeStemsDelay(h.warmupMs) });
          break;
        case 'idle':
          // `close` sends its idle before its invoke reply, on one ordered
          // channel, so every idle a close causes is handled while that close
          // is still pending. Counting our own pending closes tells it from a
          // crash. A flag set by "any non-idle message" cannot: a stale
          // `starting` or `downloading` from the previous session, handled
          // after a fast reopen, sets it and the close's idle then shows
          // "Separation stopped unexpectedly" on a healthy open. An idle with
          // no close pending is the helper going away on its own (a crash, or
          // a takeover) and counts.
          if (closesInFlightRef.current === 0 && isStemsOpen(stateRef.current)) {
            dispatch({ kind: 'failed', message: 'Separation stopped unexpectedly' });
          }
          break;
        case 'downloading':
          dispatch({ kind: 'downloading', receivedBytes: h.receivedBytes, totalBytes: h.totalBytes });
          break;
        case 'starting':
          dispatch({ kind: 'starting' });
          break;
        case 'unsupported':
          dispatch({ kind: 'unsupported', reason: h.reason });
          break;
        case 'failed':
          dispatch({ kind: 'failed', message: h.message });
          break;
      }
    });
    const offStems = window.api.stems.onStems((generation, startFrame, frames, planar) => {
      playerRef.current?.pushStems(generation, startFrame, frames, planar);
    });
    return () => {
      offState();
      offStems();
      // Unmounting closes the session. The state is read from the ref so that
      // StrictMode's mount, cleanup, mount does not close a session that was
      // never open, and a second cleanup cannot close one twice.
      if (isStemsOpen(stateRef.current)) {
        stateRef.current = { kind: 'closed' };
        closeHelper();
      }
    };
  }, [dispatch, closeHelper]);

  // A slow Mac cannot separate in real time. Keep the message up and free the
  // GPU. The idle that follows is ignored: too-slow ignores all but close.
  const tooSlow = state.kind === 'too-slow';
  useEffect(() => {
    if (tooSlow) closeHelper();
  }, [tooSlow, closeHelper]);

  // ── Player ──────────────────────────────────────────────────────────────
  // A graph rebuild while open makes a new player: a new object, generation
  // and context clock. Each needs the whole sequence, in this order. The
  // helper's timeline starts at the first audio after a reset, so the reset
  // must precede the first batch the input flush hands over.
  useEffect(() => {
    if (playerState.kind === 'failed') {
      // After a crash the graph stays wired and silent until D goes null, and
      // `error` is what makes it go null.
      dispatch({ kind: 'failed', message: playerState.message });
      return;
    }
    if (playerState.kind !== 'ready') {
      playerRef.current = null;
      wiredRef.current = null;
      return;
    }
    const player = playerState.player;
    playerRef.current = player;
    // Once per player. The engine sends one ready for each, but this runs
    // again for the same player on Fast Refresh, which re-runs effects
    // whatever their deps, or on a ready re-sent for it. A second pass would
    // reset the helper again, starting a second timeline under the batches
    // the first flush already sent, and send a second player-started, which
    // takes running back to filling with no stems-started left to end it: the
    // player posts that once. StrictMode's extra pass runs only at mount,
    // before any player exists.
    if (wiredRef.current === player) return;
    wiredRef.current = player;
    window.api.stems.reset(player.sampleRate, player.generation);
    // Forwards only: the first call hands over up to ~1.75 MB queued before it.
    player.onInput((startFrame, interleaved) => window.api.stems.audio(startFrame, interleaved));
    player.onEvent((e) => {
      if (e.kind === 'envelope') pushEnvelope(ringRef.current, e.points);
      else dispatch(e);
    });
    dispatch({ kind: 'player-started' });
    const { gains, unity } = effectiveGains(mixRef.current);
    player.setGains(gains, unity);
  }, [playerState, dispatch]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const { gains, unity } = effectiveGains(mix);
    player.setGains(gains, unity);
  }, [mix]);

  // ── Controls ────────────────────────────────────────────────────────────
  const open = useCallback(() => {
    // A second open must not reset the mix under a playing player or clear the lanes.
    if (isStemsOpen(stateRef.current)) return;
    // Ahead of the next render, so a close or open in the same tick sees it.
    stateRef.current = { kind: 'preparing' };
    dispatch({ kind: 'open' });
    setMix(UNITY_MIX);
    // In place: the screen holds this object. laneValue reads 0 past count.
    ringRef.current.head = 0;
    ringRef.current.count = 0;
    // The state arrives through onState; only a rejection needs handling here.
    window.api.stems.open().catch((e: unknown) => {
      dispatch({ kind: 'failed', message: e instanceof Error ? e.message : String(e) });
    });
  }, [dispatch]);

  const close = useCallback(() => {
    stateRef.current = { kind: 'closed' };
    dispatch({ kind: 'close' });
    closeHelper();
  }, [dispatch, closeHelper]);

  const setPart = useCallback((stem: StemName, patch: Partial<StemPart>) => {
    setMix((m) => ({ ...m, [stem]: { ...m[stem], ...patch } }));
  }, []);

  return {
    state,
    mix,
    setPart,
    open,
    close,
    envelopes: ringRef.current,
    player: playerState.kind === 'ready' ? playerState.player : null,
  };
}

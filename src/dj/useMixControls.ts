/**
 * The hand controls on the transition stage: three kills and two pads, and
 * who owns each lane while the AI is mid-handover.
 *
 * Ownership is `mixReduce`'s (src/dj/mixControls.ts). This hook plays each
 * decision on the stage and keeps the reducer told about the things it
 * cannot see: a new song, the clock running out on an intro, and the stage
 * itself being rebuilt underneath it.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { KILL_RAMP_S, type KillBand } from './transitions';
import {
  echoPadDown,
  echoPadUp,
  filterPadDown,
  filterPadUp,
  scheduleKillReturn,
  setKill,
  type TransitionNodes,
} from './seam';
import { handLanes, INITIAL_MIX, mixReduce, type MixEvent, type MixState, type PadLane } from './mixControls';

export interface MixControls {
  state: MixState;
  /** Tempo measured: the echo pad has a beat to repeat on. */
  echoReady: boolean;
  padDown(lane: PadLane): void;
  padUp(lane: PadLane): void;
  toggleKill(band: KillBand): void;
  releaseAll(): void;
  /** The next song's intro starts at `at`, the stage's AudioContext
   *  seconds: every latched kill comes back then, and one latched before it
   *  does too. Now or already past releases them at once. */
  releaseKillsAt(at: number): void;
  /** For useDjSession's seam events. */
  dispatch(e: MixEvent): void;
  /** Lanes a seam must leave alone, current as of the last dispatch. */
  handLanesRef: { current: ReadonlySet<PadLane> };
}

/** How often an intro's end is checked for, and the stage for a rebuild.
 *  The AI's lanes come back to the user within a quarter of a second of the
 *  intro ending, which is well under the time it takes to reach for a pad. */
const MIX_TICK_MS = 250;

const KILL_BANDS: readonly KillBand[] = ['low', 'mid', 'high'];

/** The same test echoPadDown makes. Gating the press on anything looser
 *  would mark the lane the user's with no echo playing, and the AI's echo
 *  handover would then skip it and lose its echo with nothing to say why. */
function tempoKnown(bpm: number | null): bpm is number {
  return bpm !== null && bpm > 0 && Number.isFinite(bpm);
}

/** Anything the hand still owns, including a pad let go mid-seam. */
function ownsAnything(s: MixState): boolean {
  return s.kills.low || s.kills.mid || s.kills.high || s.lanes.filter.kind === 'hand' || s.lanes.echo.kind === 'hand';
}

/** Undo what the hand is doing to the sound. Only latched kills and pads
 *  still held: a pad already let go has had its release played, and playing
 *  it again would restart the return from mid-sweep. The AI's lanes are
 *  never touched, or leaving the DJ screen mid-handover would cancel the
 *  AI's own sweep or echo and cut it. */
function releaseSound(n: TransitionNodes, s: MixState, bpm: number | null): void {
  for (const band of KILL_BANDS) if (s.kills[band]) setKill(n, band, false);
  const { filter, echo } = s.lanes;
  if (filter.kind === 'hand' && filter.held) filterPadUp(n, bpm);
  if (echo.kind === 'hand' && echo.held) echoPadUp(n);
}

export function useMixControls(o: {
  transitionRef: { current: TransitionNodes | null };
  bpm: number | null;
  currentlyPlayingId: string | null;
}): MixControls {
  const { transitionRef, bpm, currentlyPlayingId } = o;
  const [state, reactDispatch] = useReducer(mixReduce, INITIAL_MIX);

  // The state as of the last dispatch rather than the last render. Two
  // releases in one commit (opening Stems from the DJ screen takes the
  // screen's host away and opens Stems, and SpotifySection releases on each)
  // would otherwise both read the kill as latched and play its release
  // twice; and a seam scheduled straight after a press would not see the
  // lane it has to skip.
  const stateRef = useRef<MixState>(INITIAL_MIX);
  const handLanesRef = useRef<ReadonlySet<PadLane>>(handLanes(INITIAL_MIX));
  // The stage the AI's seam was scheduled or started on, so a rebuild can be
  // told from it. Whoever dispatches these has just played them on the stage
  // that is current now.
  const seamStageRef = useRef<TransitionNodes | null>(null);
  /** Apply one event to the state as of now and, if it changed anything,
   *  to React's copy. */
  const apply = useCallback((e: MixEvent) => {
    const next = mixReduce(stateRef.current, e);
    // A no-op tick four times a second through every intro would otherwise
    // re-render the session, and SpotifySection with everything it draws.
    if (next === stateRef.current) return;
    stateRef.current = next;
    handLanesRef.current = handLanes(next);
    reactDispatch(e);
  }, []);
  // The kills' return scheduled on the stage for the AI's intro, which
  // starts seconds after the seam is scheduled: when, and on which stage.
  const killReturnRef = useRef<{ at: number; stage: TransitionNodes } | null>(null);
  /** Take a scheduled return back: the seam was pulled, or its stage has
   *  gone. Left, a paused or re-planned handover would still have handed the
   *  band back at a switch that never came. Each latched band is latched
   *  again from where it is, which holds at now and so drops the return
   *  queued after it. Pulled after the intro has started (Auto DJ switched
   *  off before the poll saw the new song), the bands are already back on
   *  the new song, and latching them again would take its bass away: then
   *  only the buttons follow. */
  const dropKillReturn = useCallback(() => {
    const r = killReturnRef.current;
    killReturnRef.current = null;
    if (!r || r.stage !== transitionRef.current) return;
    const k = stateRef.current.kills;
    if (!(k.low || k.mid || k.high)) return;
    if (r.stage.dry.context.currentTime >= r.at) {
      apply({ kind: 'songChanged' });
      return;
    }
    for (const band of KILL_BANDS) if (k[band]) setKill(r.stage, band, true);
  }, [transitionRef, apply]);
  const dispatch = useCallback((e: MixEvent) => {
    if (e.kind === 'aiScheduled' || e.kind === 'introStarted') seamStageRef.current = transitionRef.current;
    if (e.kind === 'aiCancelled') dropKillReturn();
    apply(e);
  }, [transitionRef, dropKillReturn, apply]);

  // Read at release rather than captured at the press: a filter pad let go
  // returns over the tempo playing now.
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;

  // The stage the hand last played on. useAudioEngine tears the stage down
  // and builds a new one, on a new AudioContext, whenever the capture stream
  // or the EQ's band count changes, and nothing tells us. A kill latched on
  // the old one would still show as latched over a flat new stage, and a
  // pad's lane would keep the AI off it, all for a sound nobody can hear any
  // more.
  const actedOnRef = useRef<TransitionNodes | null>(null);
  const currentStage = useCallback((): TransitionNodes | null => {
    const n = transitionRef.current;
    // The same for the AI's seam. Its intro's end is on the old context's
    // clock, and a new context's starts again near 0, so the intro would
    // never be seen to end: the AI's lanes would stay lit as AI-owned, and a
    // pad taken from one and let go would stay the user's, so the next seam
    // skips a lane the user let go of. The new stage has nothing scheduled,
    // so the mirror is cleared without touching the sound; a seam that
    // really starts on it dispatches again and the mirror follows.
    if (stateRef.current.seam.kind !== 'none' && n !== seamStageRef.current) {
      dispatch({ kind: 'aiCancelled' });
      seamStageRef.current = null;
    }
    if (n !== actedOnRef.current) {
      // The old stage took its automation with it, so only the state goes.
      if (ownsAnything(stateRef.current)) dispatch({ kind: 'releaseAll' });
      actedOnRef.current = null;
    }
    return n;
  }, [transitionRef, dispatch]);

  const padDown = useCallback(
    (lane: PadLane) => {
      const n = currentStage();
      if (!n) return;
      // Already down: keyboard auto-repeat or a second pointer-down would
      // restart the filter sweep from wherever it had got to, so a held key
      // crawls, and retune the echo's delay under its ringing tail, bending
      // its pitch.
      const owner = stateRef.current.lanes[lane];
      if (owner.kind === 'hand' && owner.held) return;
      const tempo = bpmRef.current;
      if (lane === 'echo') {
        if (!tempoKnown(tempo)) return;
        echoPadDown(n, tempo);
      } else {
        filterPadDown(n, tempo);
      }
      actedOnRef.current = n;
      dispatch({ kind: 'padDown', lane });
    },
    [currentStage, dispatch],
  );

  const padUp = useCallback(
    (lane: PadLane) => {
      // currentStage first: a stage rebuilt or gone since the press has
      // already released the lane, and the test below then sees it idle.
      const n = currentStage();
      // Only a pad the hand is holding. A pointer-up arriving after leaving
      // the DJ screen released everything would otherwise play a release on
      // a lane the AI may have taken since, and cancel its sweep.
      const owner = stateRef.current.lanes[lane];
      if (!n || owner.kind !== 'hand' || !owner.held) return;
      // Never gated on the tempo: a pad held while the tempo went unknown
      // must still close its send.
      if (lane === 'echo') echoPadUp(n);
      else filterPadUp(n, bpmRef.current);
      dispatch({ kind: 'padUp', lane });
    },
    [currentStage, dispatch],
  );

  /** A scheduled return whose time has come: the bands are back on the
   *  stage, so the buttons go dark. Read on the tick, up to 250 ms after the
   *  sound, and before any press, so a kill latched on the new song is never
   *  cleared by a return that belonged to the old one. */
  const settleKillReturn = useCallback(
    (n: TransitionNodes) => {
      const r = killReturnRef.current;
      if (!r) return;
      // Scheduled on a stage that has gone, which took it along; the
      // rebuild has already released the kills (currentStage).
      if (r.stage !== n) {
        killReturnRef.current = null;
        return;
      }
      if (n.dry.context.currentTime < r.at) return;
      killReturnRef.current = null;
      const k = stateRef.current.kills;
      if (k.low || k.mid || k.high) dispatch({ kind: 'songChanged' });
    },
    [dispatch],
  );

  const toggleKill = useCallback(
    (band: KillBand) => {
      const n = currentStage();
      if (!n) return;
      settleKillReturn(n);
      const on = !stateRef.current.kills[band];
      setKill(n, band, on);
      // Latched while the AI's intro is still to come: it comes back with
      // the others. Released, setKill has already dropped its return. Inside
      // the kill's own ramp before the intro, the return goes straight after
      // that ramp instead (scheduleKillReturn needs `at` past it): skipped
      // there, the band stayed killed through the new song while the tick
      // cleared its button at the intro. settleKillReturn has already
      // dropped a return whose time has passed, so `r` is still to come.
      const r = killReturnRef.current;
      if (on && r && r.stage === n) {
        scheduleKillReturn(n, band, Math.max(r.at, n.dry.context.currentTime + KILL_RAMP_S));
      }
      actedOnRef.current = n;
      dispatch({ kind: 'toggleKill', band });
    },
    [currentStage, settleKillReturn, dispatch],
  );

  const releaseKillsAt = useCallback(
    (at: number) => {
      const n = currentStage();
      if (!n) return;
      // One return at a time: a second appended after the first would kill
      // the band again at the first's time and bring it back at its own.
      dropKillReturn();
      const k = stateRef.current.kills;
      if (at > n.dry.context.currentTime + KILL_RAMP_S) {
        // On the stage's clock, so the band comes back on the intro's first
        // sample however late the tick or the poll runs. The tick clears the
        // buttons once it has (settleKillReturn).
        killReturnRef.current = { at, stage: n };
        for (const band of KILL_BANDS) if (k[band]) scheduleKillReturn(n, band, at);
        return;
      }
      if (!(k.low || k.mid || k.high)) return;
      for (const band of KILL_BANDS) if (k[band]) setKill(n, band, false);
      dispatch({ kind: 'songChanged' });
    },
    [currentStage, dropKillReturn, dispatch],
  );

  const releaseAll = useCallback(() => {
    const n = currentStage();
    const s = stateRef.current;
    // Called every time the DJ screen goes away, on SpotifySection's first
    // render in any other space, and whenever Stems opens. With nothing to
    // release it must not dispatch, or each of those would re-render the
    // session for nothing.
    if (!ownsAnything(s)) return;
    // releaseSound's setKill drops any return scheduled after it.
    killReturnRef.current = null;
    if (n) releaseSound(n, s, bpmRef.current);
    dispatch({ kind: 'releaseAll' });
  }, [currentStage, dispatch]);

  // Kills belong to the song. Keyed on the id actually changing rather than
  // on the effect running: StrictMode and Fast Refresh re-run effects with
  // no new song, and would clear a kill latched a moment ago.
  //
  // The backstop now: the incoming song's intro releases them as it starts
  // (releaseKillsAt), and this catches a song change nothing scheduled, a
  // skip from Spotify or Spotify moving on with Auto DJ off, up to a poll
  // late.
  const prevIdRef = useRef(currentlyPlayingId);
  useEffect(() => {
    if (prevIdRef.current === currentlyPlayingId) return;
    prevIdRef.current = currentlyPlayingId;
    const n = currentStage();
    // setKill below drops a return still to come.
    killReturnRef.current = null;
    const s = stateRef.current;
    if (!(s.kills.low || s.kills.mid || s.kills.high)) return;
    if (n) for (const band of KILL_BANDS) if (s.kills[band]) setKill(n, band, false);
    dispatch({ kind: 'songChanged' });
  }, [currentlyPlayingId, currentStage, dispatch]);

  // While an intro runs, its end hands the AI's lanes back; while a seam is
  // scheduled or the hand owns anything, a rebuilt stage has to be noticed,
  // and a latched kill's scheduled return seen to have happened. None of it
  // needs a timer otherwise. A tick that changes nothing does not re-render
  // (see apply).
  const watching = state.seam.kind !== 'none' || ownsAnything(state);
  useEffect(() => {
    if (!watching) return;
    const id = window.setInterval(() => {
      const n = currentStage();
      // No stage, no clock to read: skipped rather than thrown on.
      if (!n) return;
      settleKillReturn(n);
      if (stateRef.current.seam.kind === 'intro') dispatch({ kind: 'tick', now: n.dry.context.currentTime });
    }, MIX_TICK_MS);
    return () => window.clearInterval(id);
  }, [watching, currentStage, settleKillReturn, dispatch]);

  // Unmounting with a kill latched would leave the band missing from every
  // song after it. useAudioEngine's cleanup usually runs first and nulls the
  // stage, and the context may already be closed, so this is best effort.
  useEffect(
    () => () => {
      try {
        releaseAll();
      } catch {
        // A closed context: the sound it would have released is gone too.
      }
    },
    [releaseAll],
  );

  const echoReady = tempoKnown(bpm);
  return useMemo<MixControls>(
    () => ({ state, echoReady, padDown, padUp, toggleKill, releaseAll, releaseKillsAt, dispatch, handLanesRef }),
    [state, echoReady, padDown, padUp, toggleKill, releaseAll, releaseKillsAt, dispatch],
  );
}

/**
 * The DJ, kept alive outside its screen.
 *
 * Up to v1.4.39 everything the DJ knew lived inside `DjPanel`: the source,
 * the request, what had been queued. That panel sits in the Spotify overlay,
 * which goes back to the Library view every time it opens, so the DJ only
 * existed while somebody was looking at it. Auto DJ has to keep picking with
 * the overlay closed, so the state moved up here, to `SpotifySection`, which
 * is mounted for as long as Spotify is signed in. The panel is now a view of
 * this session.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addToQueue } from '../spotify/api';
import { upNextCount } from '../state/upNext';
import { waitingCount } from '../state/queueMode';
import { clearPendingPick, setPendingPick } from '../state/appNext';
import type { SpotifyPlaybackState, SpotifyPlaylist, SpotifyTrack } from '../spotify/types';
import { usePlaylistFolders } from '../state/playlistFolders';
import type { TrackProfile } from '../audio/trackProfile';
import type { MixCandidate } from '../audio/mixCompatibility';
import { camelotFor } from '../audio/musicalKey';
import { announce, describeTransition } from './commentary';
import { useDjSuggestions, type DjPick, type DjSource, type DjState } from './useDjSuggestions';
import { useDjVoice, type PreparedSpeech, type VoiceState } from './useDjVoice';
import { autoStep, firstAllowed } from './autoDj';
import {
  chooseStyle,
  leadMs,
  planSeam,
  SCHEDULE_AHEAD_MS,
  SEAM_DUCK_DB,
  switchInMs,
  VOICE_GAP_MS,
  type SeamPlan,
  type TransitionChoice,
  type TransitionStyle,
} from './transitions';
import { resetSeam, scheduleSeam, startIntroNow, type TransitionNodes } from './seam';
import { lanesForStyle } from './mixControls';
import { useMixControls, type MixControls } from './useMixControls';
import type { OvernightLearner } from './useOvernightLearner';

/** Live key and tempo of the playing track, measured right now by the
 *  enhancer. Better than the stored profile for the track we are mixing OUT
 *  of, because it is this play rather than an average of previous ones — and
 *  it exists on the very first play, which the stored profile does not. */
export interface LiveMeasurement {
  key: number | null;
  keyConfidence: number;
  bpm: number | null;
  bpmConfidence: number;
}

/** How often Auto DJ looks at the clock. The decisions it makes are tens of
 *  seconds apart, so a second is plenty. */
const AUTO_TICK_MS = 1_000;

/** Where the transition choice is kept between launches. */
const TRANSITION_KEY = 'av.dj.transition.v1';
const TRANSITION_CHOICES: readonly TransitionChoice[] = ['auto', 'fade', 'filter', 'echo', 'off'];

function readTransition(): TransitionChoice {
  try {
    const v = localStorage.getItem(TRANSITION_KEY);
    return TRANSITION_CHOICES.includes(v as TransitionChoice) ? (v as TransitionChoice) : 'auto';
  } catch {
    return 'auto';
  }
}

/** How far the predicted switch may drift from what was scheduled before
 *  the changeover is pulled and worked out again. A seek moves it by far
 *  more; a poll's jitter by far less. */
const SEAM_DRIFT_MS = 1_500;

/** A song arriving more than this before the predicted switch was a skip,
 *  not Spotify moving on, so a line still being spoken is cut. */
const SKIP_MARGIN_S = 1.5;

/** The changeover being prepared for the playing song. */
interface Seam {
  /** The outgoing song. */
  trackId: string;
  /** What it hands over to. Kept so the transition and the line can follow
   *  a change to either control right up until the changeover is scheduled. */
  pick: DjPick;
  /** True while the line is being rendered. */
  preparing: boolean;
  style: TransitionStyle | null;
  plan: SeamPlan | null;
  /** The line naming the pick, rendered when it was queued. Null when the
   *  voice is off, unavailable, or the pick is not what plays next. */
  speech: PreparedSpeech | null;
  /** The sentence shown under "The DJ said", spoken or not. */
  text: string | null;
  /** AudioContext seconds of the predicted switch, once scheduled. */
  switchAt: number | null;
}

/** Longest Spotify gets to answer the queue request before Auto DJ stops
 *  waiting. The API client has no timeout of its own, and a request that
 *  hangs across sleep or a dropped network otherwise blocks every later
 *  pick for as long as the socket takes to die. */
const QUEUE_TIMEOUT_MS = 15_000;

/** Too close to the switch to queue. A request still in flight when the song
 *  changes lands after the next song has started, and then that song queues
 *  its own pick behind it: two songs, one of them never announced. */
const QUEUE_TOO_LATE_MS = 5_000;

class TimedOut extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new TimedOut()), ms);
    promise.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Whether a playing item is the pick. A track relinked for this market
 *  plays under a different id, with the playlist's id in `linked_from`, so
 *  comparing ids alone never sees the pick arrive. */
function isTrack(item: SpotifyTrack | null, pick: SpotifyTrack): boolean {
  if (!item) return false;
  return (
    item.id === pick.id ||
    item.linked_from?.id === pick.id ||
    (pick.linked_from?.id != null && item.id === pick.linked_from.id)
  );
}

/** How long after a failed queue before trying again. Without it the tick
 *  would resend the request every second for as long as Spotify had no
 *  active device. */
const QUEUE_RETRY_MS = 10_000;

/** Where Auto DJ is with the playing song. */
export type AutoStatus =
  | { kind: 'off' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'listening' }
  | { kind: 'picked' }
  | { kind: 'queueing' }
  /** Taken to play next. There used to be a count here of songs queued by
   *  hand ahead of it, read from GET /me/player/queue straight after the
   *  add, and it was wrong on the first real run: that read does not show
   *  the new item yet, and the pick is nearly always in the playing playlist
   *  too, so the first match was the playlist's copy further down. It
   *  reported "plays after the 19 songs already in your queue" for a pick
   *  that played next, and suppressed the line naming it. Nothing in the
   *  response tells a hand-queued song from the playlist's next one, so the
   *  count could not be made right and was dropped. */
  | { kind: 'queued' }
  | { kind: 'error'; message: string };

/** What Auto DJ has decided for one playing song. */
interface SongPlan {
  trackId: string;
  pick: DjPick | null;
  /** Picks swapped away from for this song. */
  vetoed: Set<string>;
  status: AutoStatus;
  /** Set once a queued pick has been carried onto a song that was not it.
   *  It carries only once: a pick still not playing after that was either
   *  behind songs queued by hand or played unseen (skipped inside one poll),
   *  and a plan that kept carrying would stick to every song after it. */
  carried?: boolean;
}

export interface DjSession {
  playlists: SpotifyPlaylist[];
  folderSources: Array<{ id: string; label: string; playlists: SpotifyPlaylist[] }>;
  /** What the source picker shows: the explicit choice, else the playlist
   *  Spotify is playing from. */
  sourceValue: string;
  setSourceId: (id: string) => void;
  request: string;
  setRequest: (text: string) => void;
  speakEnabled: boolean;
  setSpeakEnabled: (on: boolean) => void;
  state: DjState;
  from: MixCandidate | null;
  currentTrack: SpotifyTrack | null;
  /** Manual mode: per-track queue status, or an error message. */
  queued: Record<string, 'pending' | 'done' | string>;
  queueNow: (track: SpotifyTrack, sentence: string) => Promise<void>;
  /** The last thing the DJ said, shown as well as spoken. */
  spoken: string | null;
  voiceState: VoiceState;
  /** How Auto DJ hands one song to the next. */
  transition: TransitionChoice;
  setTransition: (choice: TransitionChoice) => void;
  auto: {
    on: boolean;
    setOn: (on: boolean) => void;
    /** The transition the pick on screen will get, from the choice and the
     *  pair. Null for a straight cut. */
    style: TransitionStyle | null;
    status: AutoStatus;
    pick: DjPick | null;
    /** Drop the current pick for the next best. Only before it is queued. */
    swap: () => void;
    /** Make this candidate the pick. Only before one is queued. */
    choose: (pick: DjPick) => void;
  };
  /** The hand controls on the transition stage. */
  mix: MixControls;
}

/** The sentence for a pick, as the panel and the voice both say it. */
export function pickSentence(pick: DjPick): string {
  const key = pick.profile.key;
  const camelot =
    key !== null && Number.isInteger(key) && key >= 0 && key < 24
      ? camelotFor(key % 12, key >= 12 ? 'minor' : 'major')
      : null;
  return describeTransition(pick.result, { camelot, key, bpm: pick.profile.bpm }).sentence;
}

export function useDjSession(options: {
  playlists: SpotifyPlaylist[];
  playback: SpotifyPlaybackState | null;
  live: LiveMeasurement | null;
  recall: (trackId: string | null) => TrackProfile | null;
  audible: boolean;
  duckGainRef: { current: GainNode | null };
  voiceGainRef: { current: GainNode | null };
  transitionRef: { current: TransitionNodes | null };
  learner: OvernightLearner;
}): DjSession {
  const { playlists, playback, live, recall, audible, duckGainRef, voiceGainRef, transitionRef, learner } = options;
  const folders = usePlaylistFolders();
  const [sourceId, setSourceId] = useState<string>('');
  const [request, setRequest] = useState<string>('');
  const [speakEnabled, setSpeakEnabled] = useState<boolean>(true);
  const [queued, setQueued] = useState<Record<string, 'pending' | 'done' | string>>({});
  const [spoken, setSpoken] = useState<string | null>(null);
  const [autoOn, setAutoOnState] = useState<boolean>(false);
  const [plan, setPlan] = useState<SongPlan | null>(null);
  const [transition, setTransitionState] = useState<TransitionChoice>(readTransition);
  const setTransition = useCallback((choice: TransitionChoice) => {
    setTransitionState(choice);
    try {
      localStorage.setItem(TRANSITION_KEY, choice);
    } catch {
      // Quota or private mode: the choice holds for this session only.
    }
  }, []);

  const voice = useDjVoice({ enabled: speakEnabled, audible, duckGainRef, voiceGainRef });
  // Keyed on the id: every poll delivers a fresh `item` object for the same
  // song, and handing the overlay a new session each 1.5 s would re-render
  // the whole library grid behind it.
  const itemId = playback?.item?.id ?? null;
  const itemRef = useRef(playback?.item ?? null);
  itemRef.current = playback?.item ?? null;
  const currentTrack = useMemo(() => itemRef.current, [itemId]);
  const currentlyPlayingId = itemId;

  /** Every folder, with the playlists that sit anywhere inside it. Folders
   *  nest, so a folder's set is its own playlists plus its descendants' —
   *  expanded iteratively rather than recursively, because a hand-edited
   *  store could describe a cycle. */
  const folderSources = useMemo(() => {
    const out: Array<{ id: string; label: string; playlists: SpotifyPlaylist[] }> = [];
    for (const folder of folders.folders) {
      const ids = new Set<string>([folder.id]);
      for (;;) {
        const before = ids.size;
        for (const f of folders.folders) {
          if (f.parentId && ids.has(f.parentId)) ids.add(f.id);
        }
        if (ids.size === before) break;
      }
      const inside = playlists.filter((p) => ids.has(folders.assignments[p.id] ?? ''));
      if (inside.length) out.push({ id: folder.id, label: folder.name, playlists: inside });
    }
    return out;
  }, [folders.folders, folders.assignments, playlists]);

  // With nothing chosen, pick from the playlist Spotify is playing. Auto DJ
  // switched on mid-playlist should carry on in that playlist without being
  // told to; an explicit choice always wins.
  const contextUri = playback?.context?.uri ?? null;
  const sourceValue = useMemo(() => {
    if (sourceId) return sourceId;
    const m = contextUri?.match(/^spotify:playlist:([A-Za-z0-9]+)$/);
    return m && playlists.some((p) => p.id === m[1]) ? `playlist:${m[1]}` : '';
  }, [sourceId, contextUri, playlists]);

  const source = useMemo<DjSource | null>(() => {
    if (!sourceValue) return null;
    if (sourceValue.startsWith('folder:')) {
      const id = sourceValue.slice('folder:'.length);
      const found = folderSources.find((f) => f.id === id);
      const folder = folders.folders.find((f) => f.id === id);
      return found && folder ? { kind: 'folder', folder, playlists: found.playlists } : null;
    }
    const playlist = playlists.find((p) => p.id === sourceValue.slice('playlist:'.length));
    return playlist ? { kind: 'playlist', playlist } : null;
  }, [sourceValue, folderSources, folders.folders, playlists]);

  /** What we are mixing out of. Live measurement wins where it exists; the
   *  stored profile supplies the tonal shape either way, since the enhancer
   *  does not publish one. */
  const from = useMemo<MixCandidate | null>(() => {
    const stored = recall(currentlyPlayingId);
    const key = live?.key ?? stored?.key ?? null;
    const bpm = live?.bpm ?? stored?.bpm ?? null;
    if (!stored && key === null && bpm === null) return null;
    return {
      key,
      keyConfidence: live?.key != null ? live.keyConfidence : (stored?.keyConfidence ?? 0),
      bpm,
      bpmConfidence: live?.bpm != null ? live.bpmConfidence : (stored?.bpmConfidence ?? 0),
      lufs: stored?.lufs ?? null,
      shape10: stored?.shape10 ?? new Array(10).fill(0),
    };
  }, [recall, currentlyPlayingId, live]);

  const state = useDjSuggestions({
    enabled: true,
    source,
    from,
    currentTrackId: currentlyPlayingId,
    recall,
    request,
  });

  // On `voice.say`, not `voice`: the hook returns a new object every render,
  // and depending on it re-made this, then queueNow, then the session, so the
  // overlay re-rendered on every poll.
  const voiceSay = voice.say;
  const say = useCallback(
    (sentence: string) => {
      setSpoken(sentence);
      if (speakEnabled) void voiceSay(sentence);
    },
    [speakEnabled, voiceSay],
  );

  const queueNow = useCallback(
    async (track: SpotifyTrack, sentence: string) => {
      setQueued((q) => ({ ...q, [track.id]: 'pending' }));
      try {
        await addToQueue(track.uri);
        setQueued((q) => ({ ...q, [track.id]: 'done' }));
        say(sentence);
      } catch (err) {
        console.error('addToQueue failed:', err);
        setQueued((q) => ({
          ...q,
          // The overwhelmingly likely cause is that Spotify has no active
          // device, which reads as a 404 and is worth naming rather than
          // reporting as a generic failure.
          [track.id]: String(err).includes('404')
            ? 'No active Spotify device — start playback first'
            : 'Could not queue',
        }));
      }
    },
    [say],
  );

  // ── Auto DJ ─────────────────────────────────────────────────────────────

  const learnerBusy =
    learner.state.kind === 'running' || learner.state.kind === 'paused' || learner.state.kind === 'ending';

  /** Songs played while Auto DJ was on. Never picked again this session. */
  const playedRef = useRef<Set<string>>(new Set());
  const queueingRef = useRef(false);
  const retryAtRef = useRef(0);
  const planRef = useRef<SongPlan | null>(null);
  planRef.current = plan;

  // A pick chosen and not yet queued is what a skip should land on: queued
  // only 30 s before the end, it would otherwise lose to the playlist's next
  // song (src/state/appNext.ts). It stops being that once Auto DJ queues it
  // itself, fails to, or is switched off. A new song's plan clears only its
  // own pick, so the one being skipped from is still there to read.
  useEffect(() => {
    if (!autoOn) {
      clearPendingPick();
      return;
    }
    if (!plan) return;
    if (plan.pick && plan.status.kind === 'picked') setPendingPick(plan.trackId, plan.pick.track);
    else if (plan.status.kind !== 'blocked') clearPendingPick(plan.trackId);
  }, [autoOn, plan]);

  /** Where the song was at the last poll, and when. The poll is 1.5 s
   *  visible and 10 s hidden, so the stored figure is interpolated. */
  const clockRef = useRef<{ trackId: string | null; ms: number; at: number; playing: boolean; durationMs: number }>({
    trackId: null,
    ms: 0,
    at: 0,
    playing: false,
    durationMs: 0,
  });
  useEffect(() => {
    clockRef.current = {
      trackId: currentlyPlayingId,
      ms: playback?.progress_ms ?? 0,
      at: performance.now(),
      playing: playback?.is_playing === true,
      durationMs: currentTrack?.duration_ms ?? 0,
    };
  }, [playback, currentlyPlayingId, currentTrack?.duration_ms]);

  // ── The changeover ──────────────────────────────────────────────────────

  const seamRef = useRef<Seam | null>(null);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const fromRef = useRef(from);
  fromRef.current = from;
  const transitionChoiceRef = useRef(transition);
  transitionChoiceRef.current = transition;
  const speakRef = useRef(speakEnabled);
  speakRef.current = speakEnabled;

  // Before the new-song effect below. Effects run in declaration order, so
  // on a song change the mix clears its kills before that effect starts the
  // intro; were `songChanged` ever to touch the seam, the other order would
  // drop the intro it had just been told about.
  //
  // Only `dispatch` and `handLanesRef` are used in here, both stable. `mix`
  // itself changes with every press, and as a dependency it would restart
  // Auto DJ's tick on each one.
  const mix = useMixControls({ transitionRef, bpm: from?.bpm ?? null, currentlyPlayingId });
  const { dispatch: mixDispatch, handLanesRef } = mix;

  /** Undo whatever the changeover has scheduled. The song carries on. */
  const cancelSeam = useCallback(() => {
    const seam = seamRef.current;
    if (seam?.switchAt != null) {
      // A lane held by hand stays where the hand has it.
      if (transitionRef.current) resetSeam(transitionRef.current, undefined, handLanesRef.current);
      voiceRef.current.stop();
      mixDispatch({ kind: 'aiCancelled' });
    }
    seamRef.current = seam ? { ...seam, switchAt: null } : null;
  }, [transitionRef, handLanesRef, mixDispatch]);

  /** The transition for a pick out of what is playing now. */
  const styleFor = useCallback((pick: DjPick, choice: TransitionChoice): TransitionStyle | null => {
    return chooseStyle(choice, {
      bpm: fromRef.current?.bpm ?? null,
      tempoPercent: pick.result.known.tempo ? pick.result.tempo.percent : null,
      relation: pick.result.known.harmonic ? pick.result.harmonic.relation : 'unknown',
    });
  }, []);

  /** Render the seam's line, if it has one and none is rendered yet. */
  const renderLine = useCallback((trackId: string) => {
    const seam = seamRef.current;
    if (!seam || seam.trackId !== trackId || !seam.text || seam.speech || seam.preparing) return;
    seamRef.current = { ...seam, preparing: true };
    void voiceRef.current.prepare(seam.text).then((speech) => {
      const cur = seamRef.current;
      if (cur?.trackId !== trackId) return;
      seamRef.current = { ...cur, preparing: false, speech: cur.switchAt === null ? speech : cur.speech };
    });
  }, []);

  /** Set up the changeover for a pick that has just been queued: choose the
   *  transition, and render the line now so its length is known in time. */
  const prepareSeam = useCallback(
    (trackId: string, pick: DjPick) => {
      const style = styleFor(pick, transitionChoiceRef.current);
      const plan = style ? planSeam(style, fromRef.current?.bpm ?? null) : null;
      const key = pick.profile.key;
      const camelot =
        key !== null && Number.isInteger(key) && key >= 0 && key < 24
          ? camelotFor(key % 12, key >= 12 ? 'minor' : 'major')
          : null;
      // Songs queued by hand play before the pick, and would make this line
      // introduce the wrong one. The queue cannot say whether there are any
      // (see AutoStatus), so it is taken that there are not.
      const text = announce(
        pick.result,
        { camelot, key, bpm: pick.profile.bpm },
        pick.track.name,
        pick.track.artists[0]?.name ?? null,
      );
      seamRef.current = { trackId, pick, preparing: false, style, plan, speech: null, text, switchAt: null };
      if (speakRef.current) renderLine(trackId);
    },
    [styleFor, renderLine],
  );

  /** Per tick, once the pick is queued: schedule the changeover when the
   *  switch comes into range, and pull it if the song paused or jumped. */
  const seamTick = useCallback(
    (trackId: string, progressMs: number, durationMs: number, playing: boolean) => {
      const seam = seamRef.current;
      if (!seam || seam.trackId !== trackId) return;
      const nodes = transitionRef.current;
      const ctx = (nodes?.dry ?? duckGainRef.current)?.context;
      if (!ctx) return;
      const switchIn = switchInMs(progressMs, durationMs);
      if (seam.switchAt !== null) {
        const scheduledIn = (seam.switchAt - ctx.currentTime) * 1000;
        if (scheduledIn > 0 && (!playing || Math.abs(scheduledIn - switchIn) > SEAM_DRIFT_MS)) cancelSeam();
        return;
      }
      // Until it is scheduled, the changeover follows the controls: a
      // transition chosen after the pick was queued is the one that plays,
      // and turning Speak it on still gets the line said.
      const style = styleFor(seam.pick, transitionChoiceRef.current);
      const current: Seam =
        style === seam.style ? seam : { ...seam, style, plan: style ? planSeam(style, fromRef.current?.bpm ?? null) : null };
      seamRef.current = current;
      if (speakRef.current) renderLine(trackId);
      if (!playing) return;
      const speech = speakRef.current ? current.speech : null;
      const lead = leadMs(current.plan, speech?.durationMs ?? null);
      if (switchIn > lead + SCHEDULE_AHEAD_MS) return;
      // Too close to do anything but cut.
      if (switchIn < 300) return;
      const switchAt = ctx.currentTime + switchIn / 1000;
      if (current.plan && nodes) {
        // `current.plan`, not the Auto DJ `plan` state: that is a SongPlan.
        const p = current.plan;
        // A pad held by hand keeps its lane: the AI neither holds nor
        // schedules it, so the user's sweep or echo is not yanked away.
        scheduleSeam(nodes, p, switchAt, { skip: handLanesRef.current });
        mixDispatch({ kind: 'aiScheduled', lanes: lanesForStyle(p.style) });
        mixDispatch({ kind: 'introStarted', endsAt: switchAt + p.introMs / 1000 });
      }
      if (speech) {
        const at = switchAt - (speech.durationMs + VOICE_GAP_MS) / 1000;
        // Resumed from a pause inside the outro, the line may no longer fit
        // before the switch. Spoken late it would run over the next song,
        // which is the one thing it must not do, so it is shown instead.
        if (at >= ctx.currentTime) voiceRef.current.play(speech, { at, duckDb: SEAM_DUCK_DB });
      }
      if (current.text) setSpoken(current.text);
      seamRef.current = { ...current, switchAt };
    },
    [transitionRef, duckGainRef, cancelSeam, styleFor, renderLine, handLanesRef, mixDispatch],
  );

  // A new song while a changeover was set up for the last one. Arriving
  // before the predicted switch, it is brought in now rather than left at
  // the faded level; well before it, it was a skip, and a line still being
  // said about a song that is no longer next is cut.
  useEffect(() => {
    const seam = seamRef.current;
    if (!seam || seam.trackId === currentlyPlayingId) return;
    const nodes = transitionRef.current;
    if (seam.switchAt !== null && nodes) {
      const now = nodes.dry.context.currentTime;
      if (seam.plan && now < seam.switchAt - 0.05) {
        startIntroNow(nodes, seam.plan, handLanesRef.current);
        // Brought forward, so the AI's lanes come back sooner too.
        mixDispatch({ kind: 'introStarted', endsAt: now + seam.plan.introMs / 1000 });
      }
      if (now < seam.switchAt - SKIP_MARGIN_S) voiceRef.current.stop();
    }
    seamRef.current = null;
  }, [currentlyPlayingId, transitionRef, handLanesRef, mixDispatch]);

  const setAutoOn = useCallback(
    (on: boolean) => {
      if (!on) {
        cancelSeam();
        seamRef.current = null;
      }
      setAutoOnState(on);
      playedRef.current = new Set(currentlyPlayingId ? [currentlyPlayingId] : []);
      // A pick not yet queued is dropped. One already queued for the playing
      // song stays queued — Spotify gives no way to take it back — so its plan
      // is kept and the panel keeps saying so.
      setPlan((p) => (p && p.status.kind === 'queued' && p.trackId === currentlyPlayingId ? p : null));
    },
    [currentlyPlayingId, cancelSeam],
  );

  // A new song. Whatever was planned for the last one is finished with,
  // unless its pick was queued and something else came on instead: the pick
  // is still sitting in Spotify's queue and plays after this song, so that is
  // this song's plan now.
  useEffect(() => {
    if (!currentlyPlayingId) return;
    const prev = planRef.current;
    if (prev?.trackId === currentlyPlayingId) return;
    // A request still in flight belongs to the song that just ended, and so
    // does any hold on retrying.
    queueingRef.current = false;
    retryAtRef.current = 0;
    const item = itemRef.current;
    // Not during a learning run: it steps through every song in the
    // playlists it learns, which are the ones Auto DJ picks from, and would
    // leave nothing unplayed.
    if (autoOn && !learnerBusy) {
      playedRef.current.add(currentlyPlayingId);
      // The playlist's id too, for a track relinked for this market — the
      // pool is ranked by playlist ids.
      if (item?.linked_from?.id) playedRef.current.add(item.linked_from.id);
    }
    if (prev && prev.status.kind === 'queued' && prev.pick && !isTrack(item, prev.pick.track) && !prev.carried) {
      setPlan({ ...prev, trackId: currentlyPlayingId, carried: true });
      return;
    }
    setPlan({ trackId: currentlyPlayingId, pick: null, vetoed: new Set(), status: { kind: 'listening' } });
  }, [currentlyPlayingId, autoOn, learnerBusy]);

  // A learning run takes Spotify over; nothing of a changeover may survive it.
  useEffect(() => {
    if (learnerBusy) cancelSeam();
  }, [learnerBusy, cancelSeam]);

  const stateRef = useRef(state);
  stateRef.current = state;

  /** The allowed candidates, best first. */
  const allowedFor = useCallback((p: SongPlan): DjPick | null => {
    const s = stateRef.current;
    if (s.kind !== 'ready') return null;
    const excluded = new Set<string>([...playedRef.current, ...p.vetoed]);
    const found = firstAllowed(
      s.picks.map((pick) => ({ id: pick.track.id, pick })),
      excluded,
    );
    return found?.pick ?? null;
  }, []);

  useEffect(() => {
    if (!autoOn) return;
    const tick = () => {
      const p = planRef.current;
      const clock = clockRef.current;
      if (!p || !clock.trackId || p.trackId !== clock.trackId) return;
      if (learnerBusy) return;
      const progressMs = clock.ms + (clock.playing ? performance.now() - clock.at : 0);
      if (p.status.kind === 'queued') {
        seamTick(clock.trackId, progressMs, clock.durationMs, clock.playing);
        return;
      }
      if (p.status.kind === 'queueing') return;
      if (p.status.kind === 'error' && performance.now() < retryAtRef.current) return;
      const action = autoStep({
        progressMs,
        durationMs: clock.durationMs,
        hasPick: p.pick !== null,
        queued: false,
      });
      if (action === 'pick') {
        const pick = allowedFor(p);
        if (pick) setPlan({ ...p, pick, status: { kind: 'picked' } });
        return;
      }
      if (action === 'queue' && p.pick && !queueingRef.current) {
        // Songs you queued yourself play first. Queueing the pick now would
        // put it behind them anyway -- Spotify appends -- but it would also
        // spend the pick on a song that is no longer the one being mixed out
        // of, and there is no way to take it back.
        if (upNextCount() > 0) {
          setPlan({ ...p, status: { kind: 'blocked', reason: 'Your Up Next plays first. Auto DJ picks again after it.' } });
          retryAtRef.current = Number.POSITIVE_INFINITY;
          return;
        }
        // The same for songs sent straight to Spotify (src/state/queueMode.ts),
        // which are already in its queue and would play before the pick.
        if (waitingCount() > 0) {
          setPlan({ ...p, status: { kind: 'blocked', reason: 'Songs you queued play first. Auto DJ picks again after them.' } });
          retryAtRef.current = Number.POSITIVE_INFINITY;
          return;
        }
        if (switchInMs(progressMs, clock.durationMs) < QUEUE_TOO_LATE_MS) {
          // Auto DJ switched on with seconds left, or a retry that came round
          // too late. The next song picks for itself.
          setPlan({ ...p, status: { kind: 'error', message: 'Too close to the end to queue. It picks again on the next song.' } });
          retryAtRef.current = Number.POSITIVE_INFINITY;
          return;
        }
        const pick = p.pick;
        const forTrack = p.trackId;
        queueingRef.current = true;
        setPlan({ ...p, status: { kind: 'queueing' } });
        void (async () => {
          try {
            await withTimeout(addToQueue(pick.track.uri), QUEUE_TIMEOUT_MS);
            const queued: AutoStatus = { kind: 'queued' };
            setPlan((cur) => {
              if (!cur) return cur;
              if (cur.trackId === forTrack) return cur.pick?.track.id === pick.track.id ? { ...cur, status: queued } : cur;
              // The song changed while Spotify was answering. The pick is in
              // its queue all the same and plays after this song, so it is
              // this song's plan now rather than something to pick over.
              return cur.status.kind === 'queued' ? cur : { ...cur, pick, status: queued, carried: true };
            });
            // Nothing is said now: the line waits for the changeover, so it
            // lands on the end of this song instead of over the middle of it.
            if (clockRef.current.trackId === forTrack) prepareSeam(forTrack, pick);
          } catch (err) {
            console.error('Auto DJ addToQueue failed:', err);
            // A timeout may still have reached Spotify, and a second request
            // would queue the pick twice, so it is reported and not retried.
            const timedOut = err instanceof TimedOut;
            retryAtRef.current = timedOut ? Number.POSITIVE_INFINITY : performance.now() + QUEUE_RETRY_MS;
            const message = timedOut
              ? "Spotify didn't answer, so the pick may not be queued"
              : String(err).includes('404')
                ? 'No active Spotify device — start playback first'
                : 'Could not queue the pick';
            setPlan((cur) =>
              cur && cur.trackId === forTrack && cur.pick?.track.id === pick.track.id
                ? { ...cur, status: { kind: 'error', message } }
                : cur,
            );
          } finally {
            if (clockRef.current.trackId === forTrack) queueingRef.current = false;
          }
        })();
      }
    };
    tick();
    const id = window.setInterval(tick, AUTO_TICK_MS);
    return () => window.clearInterval(id);
  }, [autoOn, learnerBusy, allowedFor, seamTick, prepareSeam]);

  const swap = useCallback(() => {
    setPlan((p) => {
      if (!p || !p.pick || p.status.kind === 'queued' || p.status.kind === 'queueing') return p;
      const vetoed = new Set(p.vetoed);
      vetoed.add(p.pick.track.id);
      const next = { ...p, vetoed, pick: null as DjPick | null };
      const pick = allowedFor(next);
      return { ...next, pick, status: pick ? { kind: 'picked' } : { kind: 'listening' } };
    });
  }, [allowedFor]);

  const choose = useCallback((pick: DjPick) => {
    setPlan((p) => {
      if (!p || p.status.kind === 'queued' || p.status.kind === 'queueing') return p;
      return { ...p, pick, status: { kind: 'picked' } };
    });
  }, []);

  /** What the panel shows. Reasons Auto DJ cannot act come first, so a
   *  stalled DJ says why rather than sitting on "listening" forever. */
  const status = useMemo<AutoStatus>(() => {
    if (!autoOn) return { kind: 'off' };
    if (plan && (plan.status.kind === 'queued' || plan.status.kind === 'queueing')) return plan.status;
    if (learnerBusy) return { kind: 'blocked', reason: 'Paused while Learn playlists runs' };
    if (!currentlyPlayingId) return { kind: 'blocked', reason: 'Start a song in Spotify' };
    if (state.kind === 'idle') {
      return {
        kind: 'blocked',
        reason:
          state.reason === 'no-source'
            ? 'Choose a playlist or folder to pick from'
            : "Hasn't heard this song yet. Give it a few seconds",
      };
    }
    if (state.kind === 'error') return { kind: 'blocked', reason: `Couldn't read that source: ${state.message}` };
    if (state.kind === 'scanning') return { kind: 'blocked', reason: 'Reading the playlist…' };
    if (plan?.status.kind === 'error') return plan.status;
    if (plan && !plan.pick && plan.status.kind === 'listening' && state.picks.length > 0 && !allowedFor(plan)) {
      return { kind: 'blocked', reason: 'Every song it has heard here has played already' };
    }
    return plan?.status ?? { kind: 'listening' };
  }, [autoOn, plan, learnerBusy, currentlyPlayingId, state, allowedFor]);

  const autoPick = autoOn && plan?.trackId === currentlyPlayingId ? plan.pick : null;
  const autoStyle = useMemo(
    () => (autoPick ? styleFor(autoPick, transition) : null),
    // `from` moves the tempo the echo is timed to, so the label follows it.
    [autoPick, transition, styleFor, from],
  );
  return useMemo<DjSession>(() => ({
    playlists,
    folderSources,
    sourceValue,
    setSourceId,
    request,
    setRequest,
    speakEnabled,
    setSpeakEnabled,
    state,
    from,
    currentTrack,
    queued,
    queueNow,
    spoken,
    voiceState: voice.state,
    transition,
    setTransition,
    auto: {
      on: autoOn,
      setOn: setAutoOn,
      style: autoStyle,
      status,
      pick: autoPick,
      swap,
      choose,
    },
    mix,
  }), [
    playlists, folderSources, sourceValue, request, speakEnabled, state, from, currentTrack,
    queued, queueNow, spoken, voice.state, transition, setTransition, autoOn, setAutoOn, autoStyle, status, autoPick,
    swap, choose, mix,
  ]);
}

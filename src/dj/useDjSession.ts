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
import { addToQueue, getPlaybackState, getQueue, invalidateQueueCache, next as spotifyNext } from '../spotify/api';
import { upNextCount } from '../state/upNext';
import { waitingCount } from '../state/queueMode';
import {
  clearHandedOff,
  clearPendingPick,
  markHandedOff,
  setPendingPick,
  untilQueued,
  wasHandedOff,
} from '../state/appNext';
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
  AFTER_HOLD_S,
  chooseStyle,
  INTRO_GAP_S,
  leadMs,
  planSeam,
  SCHEDULE_AHEAD_MS,
  SEAM_DUCK_DB,
  SPOTIFY_SKIP_LATENCY_MS,
  switchInMs,
  VOICE_GAP_MS,
  type IntroFrom,
  type SeamInfo,
  type SeamPlan,
  type TransitionChoice,
  type TransitionStyle,
} from './transitions';
import { resetSeam, scheduleSeam, startIntroNow, type TransitionNodes } from './seam';
import {
  appQueuedAdd,
  appQueuedAfterRead,
  appQueuedAhead,
  lanesForStyle,
  mixNowBlock,
  mixNowMode,
  mixNowSchedule,
  mixNowStep,
  mixQueueFacts,
  upNextPick,
  type AppQueued,
  type MixNowFacts,
  type UpNextFrom,
} from './mixControls';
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
  /** AudioContext seconds of the predicted switch, once scheduled. For a
   *  Mix now, the end of its outro. */
  switchAt: number | null;
  /** Who scheduled it. Auto DJ's tick leaves a 'hand' seam (Mix now) alone:
   *  its drift check reads an outro ending minutes before the song does as
   *  a seek, and would pull it. */
  origin: 'auto' | 'hand';
  /** A hand seam's incoming half has started. Its outro is scheduled alone
   *  and nothing brings the sound back up but `startIntroNow`, so this is
   *  what stops it being started twice. */
  introStarted: boolean;
  /** AudioContext seconds the incoming half starts. An auto seam schedules
   *  both halves at once, so it is `switchAt + INTRO_GAP_S`. A hand seam's
   *  intro waits on Spotify answering the skip, so it is null until it has
   *  actually started: the handover view draws from this, and an intro drawn
   *  at the switch would show the song coming back while it is silent. */
  introAt: number | null;
  /** What the stage held when `startIntroNow` started the intro, which the
   *  handover view draws it from. Null for an intro `scheduleSeam`
   *  scheduled with the outro, which starts where the plan says. */
  introFrom: IntroFrom | null;
  /** The stage its automation is scheduled on, once it is. `switchAt` and
   *  `introAt` are that stage's clock, and a rebuilt stage on a new
   *  AudioContext starts again near 0. */
  nodes: TransitionNodes | null;
}

/** The playing song as of one poll, and when that poll arrived. */
interface Clock {
  trackId: string | null;
  ms: number;
  at: number;
  playing: boolean;
  durationMs: number;
}

/** A seam handed back to the AI, unscheduled. Its plan is planned again at
 *  full length: a scheduled one may be squeezed into the few seconds that
 *  were left (Mix now's, or the AI's own after a pause or seek inside the
 *  outro window), and after a seek back Auto DJ's tick would play that short
 *  outro at the song's real end. */
function backToAuto(s: Seam, bpm: number | null): Seam {
  return {
    ...s,
    plan: s.style ? planSeam(s.style, bpm) : s.plan,
    origin: 'auto',
    introStarted: false,
    switchAt: null,
    introAt: null,
    introFrom: null,
    nodes: null,
  };
}

/** Time to Spotify's own move to the next song, interpolated from the last
 *  poll. `Infinity` when the song or its length is unknown, never NaN:
 *  mixNowBlock reads NaN as too close. */
function naturalSwitchIn(c: Clock): number {
  if (c.trackId === null || !(c.durationMs > 0)) return Number.POSITIVE_INFINITY;
  return switchInMs(c.ms + (c.playing ? performance.now() - c.at : 0), c.durationMs);
}

/** A Mix now in progress, from the press until the next song arrives.
 *
 *  Kept apart from the seam because the seam is dropped the moment the poll
 *  sees a new song, and the poll can beat Spotify's answer to the skip. With
 *  only the seam to go on, nothing would be left to bring the new song in:
 *  the outro is scheduled without its intro, so it would play on at the
 *  outro's end level, silent on a fade, until the next song's outro. */
interface MixRun {
  /** `mixGenRef` when the run started. Whatever ends a run bumps that, and
   *  every continuation compares after its await. Whoever bumps it owns
   *  putting the sound back, so a continuation that finds it moved only
   *  returns. */
  gen: number;
  /** The song playing at the press: the one being mixed out of. */
  forTrackId: string;
  /** The stage the outro is on, and what it plays. Null until an outro is
   *  scheduled, and for a straight cut, which schedules nothing. */
  nodes: TransitionNodes | null;
  plan: SeamPlan | null;
  introStarted: boolean;
  /** Whose outro the skip comes out of: Mix now's own, or the AI's, already
   *  audible when Mix now was pressed (skipNow). A failed skip undoes only
   *  what the run itself did, and in the AI's case that is nothing. */
  outro: 'own' | 'ai';
  /** The player as a fresh read found it shortly before the outro ends,
   *  once Spotify has answered; null until then, and if the read failed. */
  fresh: Clock | null;
}

/** `pick` as Spotify took it just now, for the record of what is queued. */
function appEntry(pick: DjPick): AppQueued<DjPick> {
  const linked = pick.track.linked_from?.id;
  return { id: pick.track.id, ids: linked ? [pick.track.id, linked] : [pick.track.id], pick, atMs: performance.now() };
}

/** Where a fresh read of `/me/player` found the player, as a Clock. Null
 *  when the answer names no song (a 204, an empty body, no `item`): that
 *  says nothing about what is playing, and read as "nothing" it beat the
 *  poll and abandoned Mix now mid-song as if the song had changed. */
function clockOf(p: SpotifyPlaybackState | null): Clock | null {
  const item = p?.item;
  if (!p || !item) return null;
  return {
    trackId: item.id,
    ms: p.progress_ms ?? 0,
    at: performance.now(),
    playing: p.is_playing === true,
    durationMs: item.duration_ms,
  };
}

/** Queueing and mixing carry the pick pressed for: the Up next deck, the
 *  handover view and the wheel show it until the next song arrives. */
export type MixNowState =
  | { kind: 'idle' }
  | { kind: 'queueing'; pick: DjPick }
  /** From the outro being scheduled until the next song arrives, including
   *  after Spotify has answered the skip. Ending it on the answer would
   *  re-enable the button over a song that is about to change. */
  | { kind: 'mixing'; outroEndS: number; pick: DjPick }
  | { kind: 'error'; message: string };

const MIX_NOW_IDLE: MixNowState = { kind: 'idle' };

/** Songs Spotify has taken from the DJ panel to follow one playing song: by
 *  its Queue buttons or by Mix now. Nothing else records them: `queueNow`
 *  neither notes them as waiting nor marks the hand-off. Without this, Mix
 *  now pressed after Queue queued the pick a second time and it played
 *  twice; and a runner-up queued from its row was skipped onto and brought
 *  in as though it were the pick. */
interface HandQueued {
  forTrackId: string | null;
  ids: string[];
}

/** `ids` for `trackId`, or none: a new song starts a new list. */
function handQueuedFor(h: HandQueued, trackId: string | null): readonly string[] {
  return trackId !== null && h.forTrackId === trackId ? h.ids : [];
}

function withHandQueued(h: HandQueued, trackId: string | null, id: string): HandQueued {
  if (trackId === null) return h;
  return { forTrackId: trackId, ids: [...handQueuedFor(h, trackId), id] };
}

/** Longest Spotify gets to answer Mix now's skip. Like the queue request, the
 *  API client has no timeout, and a skip that hangs would hold the outro's
 *  end state, silence on a fade, for as long as the socket takes to die. */
const SKIP_TIMEOUT_MS = 5_000;

/** How long after Spotify answers the skip the poll has to show a new song
 *  before the skip is reported as not having landed. The intro has already
 *  brought the sound back by then; this is only so the panel does not sit on
 *  "mixing" over a song that never changed. */
const SKIP_GRACE_MS = 4_000;

/** How long after a skip Spotify never answered Mix now stays refused on
 *  the song it was sent from. The client cannot abort it, and it can still
 *  land: a press in that time sent a second `next` on top of it, which
 *  skipped past the pick. The poll seeing a new song ends the wait sooner. */
const SKIP_SETTLE_MS = 5_000;

/** How long before Mix now's skip is due the player is read fresh. The
 *  skip used to go on the last poll's word, up to 1.5 s old (10 s with the
 *  window covered), and skipped over a song the listener had just started
 *  in Spotify. Long enough for the read to come back before the skip is
 *  due, so the skip is never held for it; a song started after the read is
 *  the window that remains. */
const SKIP_PRECHECK_LEAD_MS = 500;

/** Longest one fresh read of Spotify's queue gets, when Mix now checks
 *  whether a pick whose queue request timed out arrived after all. The
 *  client has no timeout of its own, and the outro waits on the answer. */
const QUEUE_READ_TIMEOUT_MS = 3_000;

/** Bound on `untilQueued`. It stops waiting after its own 3 s
 *  (QUEUED_WAIT_MS in appNext.ts, not exported), but the queue read it has in
 *  flight has no timeout, and a hung one held Mix now at "Queueing the pick"
 *  until the song ended, with no outro. The margin is a normal read's round
 *  trip on top. */
const UNTIL_QUEUED_MARGIN_MS = 1_000;
const UNTIL_QUEUED_LIMIT_MS = 3_000 + UNTIL_QUEUED_MARGIN_MS;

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

/** What a failed queue request reads as. Auto DJ and Mix now share it, so the
 *  same failure is not named two ways on one screen. */
function queueFailure(err: unknown): string {
  return err instanceof TimedOut
    ? "Spotify didn't answer, so the pick may not be queued"
    : String(err).includes('404')
      ? 'No active Spotify device — start playback first'
      : 'Could not queue the pick';
}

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

/** The plan once Spotify has taken `pick` to follow `forTrack`. Auto DJ and
 *  Mix now both queue the pick, and both answer to this. */
function withPickQueued(cur: SongPlan | null, forTrack: string, pick: DjPick): SongPlan | null {
  if (!cur) return cur;
  const queued: AutoStatus = { kind: 'queued' };
  if (cur.trackId === forTrack) return cur.pick?.track.id === pick.track.id ? { ...cur, status: queued } : cur;
  // The song changed while Spotify was answering. The pick is in its queue
  // all the same and plays after this song, so it is this song's plan now
  // rather than something to pick over.
  return cur.status.kind === 'queued' ? cur : { ...cur, pick, status: queued, carried: true };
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
  /** Manual mode: a Queue press still waiting on Spotify ('pending'), or why
   *  the last one failed. Whether a song is queued is `appQueued`'s. */
  queued: Record<string, 'pending' | string>;
  queueNow: (pick: DjPick, sentence: string) => Promise<void>;
  /** Songs the app put in Spotify's queue this session that have not
   *  started playing, in queue order: Auto DJ's, Mix now's and the Queue
   *  buttons'. Ids as the ranking has them. */
  appQueued: readonly string[];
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
  /** The song the DJ view names as next: the Up next deck, the handover
   *  view's incoming song and the wheel's pick. What Mix now hands over to
   *  (`upNextPick`). */
  upNext: DjPick | null;
  /** Where `upNext` came from, which the host card says. */
  upNextFrom: UpNextFrom;
  /** The hand controls on the transition stage. */
  mix: MixControls;
  /** Start the handover to `pick` now. Refuses a pick that is not
   *  `upNext`, and anything `mixNowBlocked` would. Never rejects: a failure
   *  lands in `mixNowState`. */
  mixNow: (pick: DjPick) => Promise<void>;
  mixNowState: MixNowState;
  /** Why Mix now cannot go, or null. As of the last render: `mixNow` checks
   *  again on the press. */
  mixNowBlocked: string | null;
  /** The seam on the stage, read when drawn. A getter over the seam itself,
   *  not a copy, so it cannot miss a write. */
  seamInfoRef: { readonly current: SeamInfo | null };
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
  /** Stems delays what is heard by D, and Auto DJ schedules its transitions
   *  and voice from live playback, so they would land D early. */
  stemsOpen: boolean;
}): DjSession {
  const { playlists, playback, live, recall, audible, duckGainRef, voiceGainRef, transitionRef, learner, stemsOpen } = options;
  const folders = usePlaylistFolders();
  const [sourceId, setSourceId] = useState<string>('');
  const [request, setRequest] = useState<string>('');
  const [speakEnabled, setSpeakEnabled] = useState<boolean>(true);
  const [queued, setQueued] = useState<Record<string, 'pending' | string>>({});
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

  const handQueuedRef = useRef<HandQueued>({ forTrackId: null, ids: [] });
  /** Picks whose queue request timed out, Auto DJ's or Mix now's, per song
   *  as above. A timed-out request may still have reached Spotify, so these
   *  are neither queued nor safe to send again: after Auto DJ's add timed
   *  out, Mix now sent the same pick a second time, and if the first had
   *  landed the skip played it and then played it again. */
  const maybeQueuedRef = useRef<HandQueued>({ forTrackId: null, ids: [] });

  /** What the app has put in Spotify's queue and has not heard play yet
   *  (AppQueued), for the whole session. Mirrored in a ref, written first,
   *  so a press reads what is true now rather than as of the last render. */
  const [appQueued, setAppQueuedState] = useState<readonly AppQueued<DjPick>[]>([]);
  const appQueuedRef = useRef<readonly AppQueued<DjPick>[]>([]);
  const setAppQueued = useCallback((f: (l: readonly AppQueued<DjPick>[]) => readonly AppQueued<DjPick>[]) => {
    const next = f(appQueuedRef.current);
    if (next === appQueuedRef.current) return;
    appQueuedRef.current = next;
    setAppQueuedState(next);
  }, []);
  /** Drop what a fresh queue read, sent at `sentAtMs`, shows has gone. */
  const noteQueueRead = useCallback(
    (q: Awaited<ReturnType<typeof getQueue>>, sentAtMs: number) => {
      if (!q) return;
      const ids = q.queue.flatMap((t) => (t.linked_from?.id ? [t.id, t.linked_from.id] : [t.id]));
      setAppQueued((l) => appQueuedAfterRead(l, { ids, sentAtMs }));
    },
    [setAppQueued],
  );
  /** Adds the app has sent that Spotify has not answered, nor timed out on.
   *  Mix now waits on them: one landing after its pick's is played first. */
  const addsInFlightRef = useRef(0);

  /** Every add the app makes to Spotify's queue goes through here, and is
   *  recorded when Spotify answers it, whatever Auto DJ, the plan or the
   *  playing song are by then. An add recorded only for the song it was
   *  sent for, or only while Auto DJ was on, was forgotten the moment the
   *  listener moved on or switched Auto DJ off, and the same song was
   *  queued again. A timed-out add answered later is recorded then. */
  const addPick = useCallback(
    (pick: DjPick, timeoutMs: number | null): Promise<void> => {
      const add = addToQueue(pick.track.uri);
      // Before the caller's continuation: registered first, so it runs
      // first, and the caller finds the song recorded.
      add.then(
        () => setAppQueued((l) => appQueuedAdd(l, appEntry(pick))),
        () => {},
      );
      addsInFlightRef.current += 1;
      const bounded = timeoutMs === null ? add : withTimeout(add, timeoutMs);
      return bounded.finally(() => {
        addsInFlightRef.current -= 1;
      });
    },
    [setAppQueued],
  );

  // A song that starts playing is no longer to come. One still recorded
  // after a song that was none of them may have gone unseen: skipped
  // through inside one poll, or removed in Spotify. Nothing else reads the
  // queue while it is the next song, since Mix now does not add it again,
  // so without one read here it was named next, and Auto DJ held back for
  // it, for the rest of the session.
  useEffect(() => {
    const item = itemRef.current;
    if (!item) return;
    const ids = item.linked_from?.id ? [item.id, item.linked_from.id] : [item.id];
    setAppQueued((l) => appQueuedAhead(l, ids));
    if (appQueuedRef.current.length === 0) return;
    invalidateQueueCache();
    const sentAtMs = performance.now();
    getQueue().then(
      (q) => noteQueueRead(q, sentAtMs),
      (err) => console.error('Queue read after a song change failed:', err),
    );
  }, [currentlyPlayingId, setAppQueued, noteQueueRead]);

  // A queue error belongs to the song it was pressed over. Kept, "Could not
  // queue" stood under a song for the rest of the session, long after the
  // device came back, and read as that song still refusing. A press still
  // waiting on Spotify stays: its answer is still to come.
  useEffect(() => {
    setQueued((q) => {
      const pending = Object.fromEntries(Object.entries(q).filter(([, v]) => v === 'pending'));
      return Object.keys(pending).length === Object.keys(q).length ? q : pending;
    });
  }, [currentlyPlayingId]);

  const queueNow = useCallback(
    async (pick: DjPick, sentence: string) => {
      const track = pick.track;
      setQueued((q) => ({ ...q, [track.id]: 'pending' }));
      try {
        await addPick(pick, null);
        // Against the song playing now rather than at the press: one that
        // changed while Spotify answered has this song after it.
        handQueuedRef.current = withHandQueued(handQueuedRef.current, clockRef.current.trackId, track.id);
        // Queued is appQueued's to say from here: a mark kept here was never
        // cleared, and named the song "Up next" and refused to queue it again
        // long after it had played.
        setQueued((q) => {
          const { [track.id]: _, ...rest } = q;
          return rest;
        });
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
    [say, addPick],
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
   *  visible and 10 s hidden, so the stored figure is interpolated.
   *
   *  Worked out in render so Mix now's button can read it there: the ref is
   *  only written by the effect below, after the render, so reading the ref
   *  from render saw the poll before last. For a poll after a song change,
   *  that is the old song, and its hand-off read as songs queued by hand. */
  const clock = useMemo<Clock>(
    () => ({
      trackId: currentlyPlayingId,
      ms: playback?.progress_ms ?? 0,
      at: performance.now(),
      playing: playback?.is_playing === true,
      durationMs: currentTrack?.duration_ms ?? 0,
    }),
    [playback, currentlyPlayingId, currentTrack?.duration_ms],
  );
  const clockRef = useRef<Clock>({
    trackId: null,
    ms: 0,
    at: 0,
    playing: false,
    durationMs: 0,
  });
  useEffect(() => {
    clockRef.current = clock;
  }, [clock]);

  // ── The changeover ──────────────────────────────────────────────────────

  const seamRef = useRef<Seam | null>(null);
  /** The seam the new-song effect has just dropped, while its intro is
   *  still moving on `nodes`, the stage it was played on. The seam goes the
   *  moment the poll sees the new song, which is part-way through an intro
   *  of 1.5 to 3 s, and without this the handover view drew the lanes at
   *  rest over a song still coming up. */
  const finishedSeamRef = useRef<{
    plan: SeamPlan;
    switchAt: number | null;
    introAt: number;
    introFrom: IntroFrom | null;
    nodes: TransitionNodes;
  } | null>(null);

  /** That intro, while it is still fading in on the stage it was played
   *  on. Null once it has finished, and on any other stage: its times are
   *  that stage's clock, and a rebuilt stage on a new AudioContext starts
   *  again near 0, so it would read as mid-intro for as long as it took to
   *  catch up. */
  const rampingIntro = useCallback(() => {
    const f = finishedSeamRef.current;
    const n = transitionRef.current;
    if (!f || !n || n !== f.nodes) return null;
    return n.dry.context.currentTime < f.introAt + f.plan.introMs / 1000 ? f : null;
  }, [transitionRef]);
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
  const { dispatch: mixDispatch, handLanesRef, releaseKillsAt } = mix;

  // Mix now's run, and what the button shows. The state is mirrored in a ref
  // so a press reads what is true now rather than as of the last render.
  const [mixNowState, setMixNowStateRaw] = useState<MixNowState>(MIX_NOW_IDLE);
  const mixNowStateRef = useRef<MixNowState>(MIX_NOW_IDLE);
  const setMixNowState = useCallback((s: MixNowState) => {
    mixNowStateRef.current = s;
    setMixNowStateRaw(s);
  }, []);
  const mixGenRef = useRef(0);
  const mixRunRef = useRef<MixRun | null>(null);
  /** The skip waiting for the outro to end, a ridden switch's intro, and
   *  the check that Spotify moved on. */
  const sendTimerRef = useRef<number | null>(null);
  const introTimerRef = useRef<number | null>(null);
  const graceTimerRef = useRef<number | null>(null);
  /** The fresh read of the player shortly before the skip is due. */
  const precheckTimerRef = useRef<number | null>(null);
  /** A skip Spotify never answered, which may still land: the song it was
   *  sent from, and until when Mix now waits on it (SKIP_SETTLE_MS). */
  const skipUnsettledRef = useRef<{ forTrackId: string; untilMs: number } | null>(null);
  const autoOnRef = useRef(autoOn);
  autoOnRef.current = autoOn;

  const stopMixTimers = useCallback(() => {
    if (sendTimerRef.current !== null) window.clearTimeout(sendTimerRef.current);
    if (introTimerRef.current !== null) window.clearTimeout(introTimerRef.current);
    if (graceTimerRef.current !== null) window.clearTimeout(graceTimerRef.current);
    if (precheckTimerRef.current !== null) window.clearTimeout(precheckTimerRef.current);
    sendTimerRef.current = null;
    introTimerRef.current = null;
    graceTimerRef.current = null;
    precheckTimerRef.current = null;
  }, []);

  /** Finish the run: nothing it started may act after this. The caller has
   *  already put the sound where it belongs. */
  const endMixRun = useCallback(
    (next: MixNowState) => {
      mixGenRef.current += 1;
      stopMixTimers();
      mixRunRef.current = null;
      setMixNowState(next);
    },
    [stopMixTimers, setMixNowState],
  );

  /** Undo whatever the changeover has scheduled. The song carries on. */
  const cancelSeam = useCallback(() => {
    // A Mix now goes with it. Its timer would otherwise send the skip after
    // the outro had been pulled, a learning run that started while its pick
    // was being queued would have its song skipped, and the button would say
    // "Already mixing" for the rest of the song.
    if (mixRunRef.current) endMixRun(MIX_NOW_IDLE);
    const seam = seamRef.current;
    if (seam?.switchAt != null) {
      if (transitionRef.current) {
        // A lane held by hand stays where the hand has it.
        resetSeam(transitionRef.current, undefined, handLanesRef.current);
        // Only when the stage is reset. A finished seam's intro left alone
        // is still ramping, and dropping it would draw rest over it.
        finishedSeamRef.current = null;
      }
      voiceRef.current.stop();
      mixDispatch({ kind: 'aiCancelled' });
    }
    // Back to the AI's, unscheduled: a hand seam left 'hand' would keep Auto
    // DJ's tick off it for the rest of the song, and the AI would never hand
    // over at the real end.
    seamRef.current = seam ? backToAuto(seam, fromRef.current?.bpm ?? null) : null;
  }, [transitionRef, handLanesRef, mixDispatch, endMixRun]);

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
    (trackId: string, pick: DjPick, origin: Seam['origin']) => {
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
      finishedSeamRef.current = null;
      seamRef.current = {
        trackId,
        pick,
        preparing: false,
        style,
        plan,
        speech: null,
        text,
        switchAt: null,
        origin,
        introStarted: false,
        introAt: null,
        introFrom: null,
        nodes: null,
      };
      // Not with Auto DJ off: Mix now never speaks then, only shows the line,
      // so the render would be thrown away, and a failed one would still
      // turn the panel's voice status to unavailable.
      if (speakRef.current && autoOnRef.current) renderLine(trackId);
    },
    [styleFor, renderLine],
  );

  /** A seam for `pick` out of `trackId`, keeping one already prepared for
   *  it, whose line may be rendered. There may be none even for a pick that
   *  is queued: Auto DJ prepares only when its song is still playing as
   *  Spotify answers, so a carried pick has none. */
  const ensureSeam = useCallback(
    (trackId: string, pick: DjPick, origin: Seam['origin']) => {
      const s = seamRef.current;
      if (s?.trackId === trackId && s.pick.track.id === pick.track.id) return;
      prepareSeam(trackId, pick, origin);
    },
    [prepareSeam],
  );

  /** Per tick, once the pick is queued: schedule the changeover when the
   *  switch comes into range, and pull it if the song paused or jumped. */
  const seamTick = useCallback(
    (trackId: string, progressMs: number, durationMs: number, playing: boolean) => {
      const seam = seamRef.current;
      if (!seam || seam.trackId !== trackId) return;
      // Mix now's. Its outro ends long before the song does, which the drift
      // check below reads as a seek and would pull mid-outro.
      if (seam.origin === 'hand') return;
      // A Mix now still queueing its pick has this seam prepared for it (so
      // it is here if the run is abandoned), and its own outro is coming.
      // Scheduled now, the AI's would play under it: two outros, the AI's
      // line, and an intro phase whose end hands the lanes back mid-outro.
      if (mixRunRef.current?.forTrackId === trackId) return;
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
      // What is scheduled, and what the seam keeps for the handover view: the
      // plan squeezed into what is left when the outro no longer fits, as
      // scheduleSeam would squeeze it unasked. Resumed from a pause inside
      // the outro window, after a seek into it, or re-planned after a Mix now
      // was abandoned, the full plan drew the first seconds of a 7 s fade
      // over a sound still at full level.
      const fitS = switchAt - (ctx.currentTime + AFTER_HOLD_S);
      const played =
        current.plan && fitS * 1000 < current.plan.outroMs ? { ...current.plan, outroMs: fitS * 1000 } : current.plan;
      if (played && nodes) {
        // `played`, not the Auto DJ `plan` state: that is a SongPlan.
        const p = played;
        // A pad held by hand keeps its lane: the AI neither holds nor
        // schedules it, so the user's sweep or echo is not yanked away.
        scheduleSeam(nodes, p, switchAt, { skip: handLanesRef.current });
        mixDispatch({ kind: 'aiScheduled', lanes: lanesForStyle(p.style) });
        mixDispatch({ kind: 'introStarted', endsAt: switchAt + p.introMs / 1000 });
      }
      // The next song comes in at the intro, not when the poll sees it, and
      // its bands with it. A straight cut has no intro: it starts at the
      // switch. Scheduled on the stage, so it is on time however late the
      // poll is; pulling the seam takes it back (aiCancelled).
      if (nodes) releaseKillsAt(played ? switchAt + INTRO_GAP_S : switchAt);
      if (speech) {
        const at = switchAt - (speech.durationMs + VOICE_GAP_MS) / 1000;
        // Resumed from a pause inside the outro, the line may no longer fit
        // before the switch. Spoken late it would run over the next song,
        // which is the one thing it must not do, so it is shown instead.
        if (at >= ctx.currentTime) voiceRef.current.play(speech, { at, duckDb: SEAM_DUCK_DB });
      }
      if (current.text) setSpoken(current.text);
      seamRef.current = {
        ...current,
        plan: played,
        switchAt,
        introAt: switchAt + INTRO_GAP_S,
        introFrom: null,
        nodes: played && nodes ? nodes : null,
      };
    },
    [transitionRef, duckGainRef, cancelSeam, styleFor, renderLine, handLanesRef, mixDispatch, releaseKillsAt],
  );

  /** A hand seam back to the AI's, unscheduled, once its run is over. Left
   *  'hand', Auto DJ's tick would never touch it again and the AI would not
   *  hand over at the real end; left with its switch, the handover view
   *  would draw an outro that is no longer on the stage. */
  const releaseHandSeam = useCallback((run: MixRun) => {
    const s = seamRef.current;
    if (s?.trackId === run.forTrackId && s.origin === 'hand') {
      seamRef.current = backToAuto(s, fromRef.current?.bpm ?? null);
    }
  }, []);

  /** Bring the next song in: the one path out of a Mix now outro that
   *  succeeded. Its outro is scheduled without an intro, so until this runs
   *  the stage holds the outro's end state, silent on a fade. Called from
   *  Spotify's answer to the skip, from the new-song effect, and from the
   *  timer when it finds the song already changed, and only the first does
   *  anything. */
  const bringInHand = useCallback(
    (run: MixRun) => {
      if (run.introStarted) return;
      run.introStarted = true;
      const n = transitionRef.current;
      // A straight cut faded nothing, and told the mix nothing. Its new song
      // starts on Spotify's answer all the same, and its bands with it.
      if (!run.plan || !run.nodes) {
        if (n) releaseKillsAt(n.dry.context.currentTime);
        return;
      }
      if (n !== run.nodes) {
        // The stage was rebuilt, or Live switched off. The new stage starts
        // at rest with nothing scheduled, so there is no sound to bring back;
        // only the mix's mirror of the outro goes.
        mixDispatch({ kind: 'aiCancelled' });
        return;
      }
      const introFrom = startIntroNow(n, run.plan, handLanesRef.current);
      const now = n.dry.context.currentTime;
      // Straight after, with no await: useMixControls records the stage this
      // was played on as it receives it.
      mixDispatch({ kind: 'introStarted', endsAt: now + run.plan.introMs / 1000 });
      // Kills belong to the song, and this is where it starts. Left to the
      // poll, the pick came in with the band missing for up to 10 s.
      releaseKillsAt(now);
      const s = seamRef.current;
      if (s?.trackId === run.forTrackId && s.origin === 'hand') {
        seamRef.current = { ...s, introStarted: true, introAt: now, introFrom };
      }
    },
    [transitionRef, handLanesRef, mixDispatch, releaseKillsAt],
  );

  /** Put the playing song back as it was: the skip failed, or playback
   *  paused before it went. Only after `stageLost` has said the run's stage
   *  is still the live one. */
  const restHand = useCallback(
    (run: MixRun) => {
      if (run.plan && run.nodes && !run.introStarted) {
        resetSeam(run.nodes, 0.25, handLanesRef.current);
        mixDispatch({ kind: 'aiCancelled' });
      }
      // A line still being said would otherwise carry on over a paused song,
      // or name a pick that is not coming.
      voiceRef.current.stop();
      finishedSeamRef.current = null;
      releaseHandSeam(run);
    },
    [handLanesRef, mixDispatch, releaseHandSeam],
  );

  /** Whether the stage the run's outro is on has gone: rebuilt by the audio
   *  engine, or Live switched off. If so the run ends here with no audio
   *  call. The new stage starts at rest with nothing scheduled, so there is
   *  no sound to undo or bring in, and a skip timed to an outro nobody heard
   *  out would only be a bare cut. */
  const stageLost = useCallback(
    (run: MixRun): boolean => {
      if (!run.nodes || run.nodes === transitionRef.current) return false;
      mixDispatch({ kind: 'aiCancelled' });
      releaseHandSeam(run);
      endMixRun(MIX_NOW_IDLE);
      return true;
    },
    [transitionRef, mixDispatch, releaseHandSeam, endMixRun],
  );

  // A new song while a changeover was set up for the last one. Arriving
  // before the predicted switch, it is brought in now rather than left at
  // the faded level; well before it, it was a skip, and a line still being
  // said about a song that is no longer next is cut.
  useEffect(() => {
    // Mix now's run first: it outlives the seam, which goes below. The new
    // song is usually its own skip landing, and the poll can see that
    // before Spotify answers it; or the listener skipped mid-outro. Either
    // way the new song comes in now, whatever the time, since nothing else
    // is scheduled to bring it up. A hand seam's intro is started only
    // here, through its run, so it is never started twice.
    const run = mixRunRef.current;
    if (run && run.forTrackId !== currentlyPlayingId) {
      bringInHand(run);
      endMixRun(MIX_NOW_IDLE);
    } else if (!run && mixNowStateRef.current.kind === 'error') {
      // An error was about the song that has gone.
      setMixNowState(MIX_NOW_IDLE);
    }
    const seam = seamRef.current;
    if (!seam || seam.trackId === currentlyPlayingId) return;
    const nodes = transitionRef.current;
    // Read after the run above, which sets a hand seam's introAt.
    let introAt = seam.introAt;
    let introFrom = seam.introFrom;
    let introNodes = seam.nodes;
    if (seam.switchAt !== null && nodes) {
      const now = nodes.dry.context.currentTime;
      if (seam.origin === 'auto' && seam.plan && now < seam.switchAt - 0.05) {
        // From where the outro had got to, which the view draws it from.
        // The kills have already gone with the song change (useMixControls,
        // whose effect runs first).
        introFrom = startIntroNow(nodes, seam.plan, handLanesRef.current);
        // Brought forward, so the AI's lanes come back sooner too.
        mixDispatch({ kind: 'introStarted', endsAt: now + seam.plan.introMs / 1000 });
        introAt = now;
        introNodes = nodes;
      }
      if (now < seam.switchAt - SKIP_MARGIN_S) voiceRef.current.stop();
    }
    // Only an intro that is really on a stage, recorded against the stage
    // it was played on rather than whichever is current now: a stage rebuilt
    // between the intro starting and the poll seeing the new song would
    // otherwise pair the new stage with the old one's clock. A hand seam
    // whose intro never started (a cut, or the stage gone) has none to draw.
    finishedSeamRef.current =
      seam.plan && introAt !== null && introNodes
        ? { plan: seam.plan, switchAt: seam.switchAt, introAt, introFrom, nodes: introNodes }
        : null;
    seamRef.current = null;
  }, [currentlyPlayingId, transitionRef, handLanesRef, mixDispatch, bringInHand, endMixRun, setMixNowState]);

  const setAutoOn = useCallback(
    (on: boolean) => {
      // The Stems button is disabled while Auto DJ is on, and this is the
      // other half of that rule: no path may turn it on under an open screen.
      if (on && stemsOpen) return;
      // Not a Mix now: with Auto DJ off every hand control still works, and
      // pulling one mid-outro would cut the song the user just asked to mix
      // out of. One still queueing its pick has no hand seam yet, and is the
      // same press.
      if (!on && !mixRunRef.current && seamRef.current?.origin !== 'hand') {
        cancelSeam();
        seamRef.current = null;
      }
      setAutoOnState(on);
      playedRef.current = new Set(currentlyPlayingId ? [currentlyPlayingId] : []);
      // A pick not yet queued is dropped. One already queued for the playing
      // song stays queued — Spotify gives no way to take it back — so its plan
      // is kept and the panel keeps saying so. The deck's Queue button reads
      // it as queued from appQueued, which recorded it when Spotify answered.
      setPlan((p) => (p && p.status.kind === 'queued' && p.trackId === currentlyPlayingId ? p : null));
      // Back on over that kept pick: its seam went when Auto DJ was switched
      // off (cancelSeam above), and the tick only schedules a seam, never
      // prepares one, so the song hard-cut into the pick at its end under
      // "Queued · plays next".
      const kept = planRef.current;
      if (on && kept?.pick && kept.status.kind === 'queued' && kept.trackId === currentlyPlayingId) {
        ensureSeam(kept.trackId, kept.pick, 'auto');
      }
    },
    [currentlyPlayingId, cancelSeam, ensureSeam, stemsOpen],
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
      // The earliest song the app queued that is still to play is what
      // Spotify plays next, whatever this plan says. Queued from the deck
      // before Auto DJ came on, or Auto DJ's own add answered after it had
      // timed out: the deck named that song while the host card, "Hands over
      // with" and Pick worked on a pick of Auto DJ's nobody could see, and
      // the song came in on a straight cut, because nothing had prepared a
      // seam for it. A timed-out add sits at error with no retry, so this is
      // checked first, from every status.
      const head = appQueuedAhead(appQueuedRef.current, [p.trackId])[0] ?? null;
      const adopted = head !== null && p.status.kind === 'queued' && p.pick?.track.id === head.id;
      if (p.status.kind === 'queued' && (head === null || adopted)) {
        // Armed while it is the song coming: a pick carried onto a song the
        // listener started had no seam, and cut. Not over Mix now's run,
        // whose own seam this would replace.
        if (adopted && p.pick && mixRunRef.current?.forTrackId !== p.trackId) ensureSeam(p.trackId, p.pick, 'auto');
        seamTick(clock.trackId, progressMs, clock.durationMs, clock.playing);
        return;
      }
      // An add still in flight lands ahead of whatever this tick would do,
      // and which song that is is not known until Spotify answers. Acting
      // now queued a second song after it, or adopted the wrong one.
      if (addsInFlightRef.current > 0) return;
      if (head !== null) {
        // Mix now's run owns the seam for its song. It marks the plan
        // queued itself, and a seam prepared here would replace its outro.
        if (mixRunRef.current?.forTrackId === p.trackId) return;
        // As this song ranks it now, where it still does, as the deck shows it.
        const s = stateRef.current;
        const pick = (s.kind === 'ready' ? s.picks.find((x) => x.track.id === head.id) : undefined) ?? head.pick;
        // A changeover already on the stage for another pick comes off it
        // first: a seam prepared over it would schedule a second one.
        const scheduled = seamRef.current;
        if (scheduled?.trackId === p.trackId && scheduled.switchAt !== null && scheduled.pick.track.id !== pick.track.id) {
          cancelSeam();
        }
        setPlan({ ...p, pick, status: { kind: 'queued' } });
        ensureSeam(p.trackId, pick, 'auto');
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
        // Something already went to Spotify to follow this song: Mix now,
        // pressed with Auto DJ off and switched on after, or the app's own
        // hand-off. Queueing the pick as well would put two songs after this
        // one. If what went is this very pick, it is queued: say so, and set
        // the changeover up as Auto DJ's own queueing would.
        if (wasHandedOff(p.trackId)) {
          if (handQueuedFor(handQueuedRef.current, p.trackId).includes(p.pick.track.id)) {
            setPlan({ ...p, status: { kind: 'queued' } });
            ensureSeam(p.trackId, p.pick, 'auto');
            return;
          }
          setPlan({ ...p, status: { kind: 'blocked', reason: 'Songs you queued play first. Auto DJ picks again after them.' } });
          retryAtRef.current = Number.POSITIVE_INFINITY;
          return;
        }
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
            await addPick(pick, QUEUE_TIMEOUT_MS);
            setPlan((cur) => withPickQueued(cur, forTrack, pick));
            // Nothing is said now: the line waits for the changeover, so it
            // lands on the end of this song instead of over the middle of it.
            if (clockRef.current.trackId === forTrack) prepareSeam(forTrack, pick, 'auto');
          } catch (err) {
            console.error('Auto DJ addToQueue failed:', err);
            // A timeout may still have reached Spotify, and a second request
            // would queue the pick twice, so it is reported and not retried.
            const timedOut = err instanceof TimedOut;
            retryAtRef.current = timedOut ? Number.POSITIVE_INFINITY : performance.now() + QUEUE_RETRY_MS;
            // Against the song playing now, as a pick that did land would be.
            if (timedOut) {
              maybeQueuedRef.current = withHandQueued(maybeQueuedRef.current, clockRef.current.trackId, pick.track.id);
            }
            const message = queueFailure(err);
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
  }, [autoOn, learnerBusy, allowedFor, seamTick, prepareSeam, ensureSeam, cancelSeam, addPick]);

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

  // ── Mix now ─────────────────────────────────────────────────────────────

  // Excluding the playing song in render too: the record is pruned by an
  // effect, after the render that first shows the new song.
  const playingIds = useMemo(() => {
    const item = itemRef.current;
    return item?.linked_from?.id ? [item.id, item.linked_from.id] : item ? [item.id] : [];
  }, [itemId]);
  const appAhead = useMemo(() => appQueuedAhead(appQueued, playingIds), [appQueued, playingIds]);
  const appQueuedIds = useMemo(() => appAhead.map((e) => e.id), [appAhead]);
  const appHead = appAhead[0] ?? null;
  // As this song ranks it now, where it still does: the copy recorded was
  // scored against the song it was queued after, and the deck's reasons
  // would describe that pairing instead.
  const appQueuedPick = appHead
    ? ((state.kind === 'ready' ? state.picks.find((p) => p.track.id === appHead.id) : undefined) ?? appHead.pick)
    : null;
  /** The one song next, which the Up next deck, the handover view and the
   *  wheel show, and Mix now hands over to (upNextPick). Worked out here
   *  once rather than by the same expression in the panel: two copies
   *  drifted, and the deck went on to a re-ranked song while Mix now mixed
   *  into the one pressed. A press naming any other song is refused, so the
   *  button cannot mix into one the deck is not showing. */
  const { pick: upNext, from: upNextFrom } = upNextPick<DjPick>({
    run: mixNowState.kind === 'queueing' || mixNowState.kind === 'mixing' ? mixNowState.pick : null,
    planQueued: plan?.trackId === currentlyPlayingId && plan.status.kind === 'queued' ? plan.pick : null,
    appQueued: appQueuedPick,
    autoOn,
    autoPick,
    best: state.kind === 'ready' ? (state.picks[0] ?? null) : null,
  });
  const mixPick = upNext;
  const mixPickRef = useRef(mixPick);
  mixPickRef.current = mixPick;
  const learnerBusyRef = useRef(learnerBusy);
  learnerBusyRef.current = learnerBusy;
  const stemsOpenRef = useRef(stemsOpen);
  stemsOpenRef.current = stemsOpen;
  const queuedRef = useRef(queued);
  queuedRef.current = queued;

  /** Whether Mix now may go, read fresh each time. Up Next, the waiting
   *  list, the hand-off record and the stage all live where nothing
   *  re-renders the session, so the press asks again rather than trusting
   *  the button's last render: a press just past the predicted switch would
   *  otherwise send a skip onto the pick that had just started. */
  const mixNowFacts = useCallback(
    (c: Clock, pick: DjPick | null): { facts: MixNowFacts; alreadyQueued: boolean; pickMaybeQueued: boolean } => {
      const trackId = c.trackId;
      const p = planRef.current;
      // Auto DJ's plan whether Auto DJ is on or not: switched off after
      // queueing, its pick is still in Spotify's queue, and read only with
      // Auto on, Mix now sent the same song a second time (it played twice)
      // or queued another behind it (the skip played the AI's).
      const { alreadyQueued, pickMaybeQueued, queuedByHand } = mixQueueFacts({
        pickId: pick?.track.id ?? null,
        planQueuedId: p?.trackId === trackId && p.status.kind === 'queued' ? (p.pick?.track.id ?? null) : null,
        handIds: handQueuedFor(handQueuedRef.current, trackId),
        appIds: appQueuedAhead(appQueuedRef.current, trackId !== null ? [trackId] : []).map((e) => e.id),
        maybeIds: handQueuedFor(maybeQueuedRef.current, trackId),
        upNextCount: upNextCount(),
        waitingCount: waitingCount(),
        handedOff: trackId !== null && wasHandedOff(trackId),
      });
      const s = mixNowStateRef.current;
      const unsettled = skipUnsettledRef.current;
      return {
        alreadyQueued,
        pickMaybeQueued,
        facts: {
          hasStage: transitionRef.current !== null,
          playing: c.playing,
          hasPick: pick !== null,
          learnerBusy: learnerBusyRef.current,
          stemsOpen: stemsOpenRef.current,
          // Only on the song it was sent from: the poll showing another song
          // is the answer that never came.
          skipUnsettled: unsettled !== null && unsettled.forTrackId === trackId && performance.now() < unsettled.untilMs,
          queuedByHand,
          // Any Queue press still in flight, not only the pick's: one for a
          // runner-up that lands before the pick is where the skip goes, and
          // it is not in handQueuedRef until Spotify answers. Auto DJ's own
          // add counts whoever has switched it off since, or the plan it
          // belonged to has gone (addsInFlightRef).
          queueing:
            s.kind === 'queueing' ||
            (p?.trackId === trackId && p.status.kind === 'queueing') ||
            Object.values(queuedRef.current).includes('pending') ||
            addsInFlightRef.current > 0,
          // A run, or the last one's intro still coming up on this stage: an
          // outro scheduled over it held the half-faded level and stepped up
          // about 6 dB to start its fade from 1, and froze the intro's filter
          // sweep for the whole outro.
          mixing: s.kind === 'mixing' || rampingIntro() !== null,
          switchInMs: naturalSwitchIn(c),
        },
      };
    },
    [transitionRef, rampingIntro],
  );

  /** After an await on the way to the outro: the run is still on, and what
   *  it was pressed for still holds. If not it goes no further, and nothing
   *  was scheduled. The pick may be in Spotify's queue by now; the plan
   *  carries it as Auto DJ's own queueing would. */
  const stageToGoOn = useCallback(
    (run: MixRun): TransitionNodes | null => {
      // Ended while it waited, by whoever ended it, who also set the state.
      if (mixGenRef.current !== run.gen) return null;
      const c = clockRef.current;
      const n = transitionRef.current;
      if (c.trackId === run.forTrackId && c.playing && !learnerBusyRef.current && n) return n;
      endMixRun(MIX_NOW_IDLE);
      return null;
    },
    [transitionRef, endMixRun],
  );

  /** Spotify answered the skip, or was left to move on by itself. If the
   *  poll still shows the same song once `delayMs` has passed, say so. After
   *  a skip the intro has already brought the sound back, so only the seam
   *  goes back to the AI; after a ride the outro's end state is still held,
   *  silent on a fade, and this is what puts the song back. */
  const armMoveOnGrace = useCallback(
    (run: MixRun, delayMs: number, movedOnBy: number) => {
      const check = () => {
        graceTimerRef.current = null;
        if (mixGenRef.current !== run.gen || stageLost(run)) return;
        // Not polled since Spotify should have moved on. Hidden, the poll is
        // 10 s, and the song may well have changed unseen.
        if (clockRef.current.at < movedOnBy) {
          graceTimerRef.current = window.setTimeout(check, SKIP_GRACE_MS);
          return;
        }
        restHand(run);
        endMixRun({ kind: 'error', message: "Spotify hasn't moved on yet" });
      };
      graceTimerRef.current = window.setTimeout(check, delayMs);
    },
    [stageLost, restHand, endMixRun],
  );

  /** The skip: when the outro has run, or at once for a straight cut or an
   *  outro the AI already has playing. */
  const sendNext = useCallback(
    async (run: MixRun) => {
      if (mixGenRef.current !== run.gen || stageLost(run)) return;
      // The fresh read taken just before, unless a poll has come in since.
      // On the last poll's word alone, a song the listener started in
      // Spotify after it was skipped over a moment later.
      const poll = clockRef.current;
      const c = run.fresh !== null && run.fresh.at > poll.at ? run.fresh : poll;
      const naturalSwitchInMs = naturalSwitchIn(c);
      const step = mixNowStep({ forTrackId: run.forTrackId, playingId: c.trackId, playing: c.playing, naturalSwitchInMs });
      if (step === 'abandon') {
        // Moved on already, so a skip would jump past the pick: bring in
        // what came. Or paused, so it would start the pick with nothing
        // mixed: put the song back as it was.
        if (c.trackId !== run.forTrackId) bringInHand(run);
        else restHand(run);
        endMixRun(MIX_NOW_IDLE);
        return;
      }
      if (step === 'ride') {
        // The outro outlasted the song. Spotify is moving on by itself, or
        // already has and the poll has not seen it, and a skip landing after
        // that would skip the pick. The pick is queued by now, since Mix now
        // queues first, so no skip is sent.
        const untilMs = Math.max(0, naturalSwitchInMs);
        // The intro starts at the predicted switch rather than waiting for
        // the poll: left to the poll, the pick plays silent on a fade, or
        // thin on a filter, until the poll sees it, about 10 s with the
        // window hidden. It is the same bet the AI's own handover makes,
        // scheduling its intro at the predicted switch. The new song
        // arriving first starts it instead, and whichever comes second does
        // nothing (bringInHand).
        introTimerRef.current = window.setTimeout(() => {
          introTimerRef.current = null;
          if (mixGenRef.current !== run.gen || stageLost(run)) return;
          bringInHand(run);
        }, untilMs);
        armMoveOnGrace(run, untilMs + SKIP_GRACE_MS, performance.now() + untilMs);
        return;
      }
      try {
        // `next` from the API rather than useSpotify's, which retries a 404
        // on another device and may launch Spotify: a second command racing
        // this one. Mix now needs playback, so a device is active.
        await withTimeout(spotifyNext(), SKIP_TIMEOUT_MS);
      } catch (err) {
        console.error('Mix now skip failed:', err);
        // Before the checks below: a timed-out skip may still land whatever
        // has become of the run.
        if (err instanceof TimedOut) {
          skipUnsettledRef.current = { forTrackId: run.forTrackId, untilMs: performance.now() + SKIP_SETTLE_MS };
        }
        if (mixGenRef.current !== run.gen || stageLost(run)) return;
        if (run.outro === 'ai' && autoOnRef.current) {
          // The AI's outro was never touched: the press only sent the skip.
          // Handed back as it stands, its switch, intro and stage kept, it
          // plays on to the end it was scheduled for, line and all. Through
          // restHand it was reset to full over 0.25 s and handed back
          // unscheduled, and Auto DJ's tick re-scheduled a squeezed fade from
          // full within a second: an audible bump up and back down.
          const s = seamRef.current;
          if (s?.trackId === run.forTrackId && s.origin === 'hand') seamRef.current = { ...s, origin: 'auto' };
        } else {
          // Our own outro, or the AI's with Auto DJ switched off since the
          // press. Handed back to an Auto DJ that is off, nothing ticks it:
          // a pause or a seek never pulls it, and the outro and intro play
          // at a switch that may no longer come.
          restHand(run);
        }
        // A timed-out skip is not aborted, since the client cannot, and may
        // still land: "didn't skip" could be false.
        endMixRun({ kind: 'error', message: err instanceof TimedOut ? "Spotify didn't answer the skip" : "Spotify didn't skip" });
        return;
      }
      // Ended while Spotify answered. Whoever ended it put the sound back:
      // a new song arriving has already been brought in.
      if (mixGenRef.current !== run.gen || stageLost(run)) return;
      // The new-song effect's rule, applied on Spotify's answer rather than
      // at the poll. A skip of the AI's outro lands well before the AI's
      // switch, and its line, timed to end just before that switch, ran on
      // over the pick until the poll cut it mid-word, or with the window
      // hidden could start over the pick.
      const s = seamRef.current;
      const ctx = transitionRef.current?.dry.context;
      if (s?.trackId === run.forTrackId && s.switchAt !== null && ctx && ctx.currentTime < s.switchAt - SKIP_MARGIN_S) {
        voiceRef.current.stop();
      }
      bringInHand(run);
      armMoveOnGrace(run, SKIP_GRACE_MS, performance.now());
    },
    [stageLost, endMixRun, bringInHand, restHand, armMoveOnGrace, transitionRef],
  );

  const mixNow = useCallback(
    async (pick: DjPick): Promise<void> => {
      // A press is the answer to the last error.
      if (mixNowStateRef.current.kind === 'error') setMixNowState(MIX_NOW_IDLE);
      if (pick.track.id !== mixPickRef.current?.track.id) return;
      const c = clockRef.current;
      const forTrackId = c.trackId;
      const nodesAtPress = transitionRef.current;
      const { facts, alreadyQueued, pickMaybeQueued } = mixNowFacts(c, pick);
      if (forTrackId === null || !nodesAtPress || mixNowBlock(facts) !== null) return;

      // The AI's seam already on the stage, if any. Only a pick Auto DJ has
      // queued has one, so a press that has to queue its pick always finds
      // none, and nothing schedules one while it waits: the plan reads
      // 'queueing' and then the seam is ours.
      const ai = seamRef.current;
      const aiSeam = ai?.trackId === forTrackId && ai.origin === 'auto' && ai.switchAt !== null ? ai : null;
      const mode = mixNowMode({
        aiSwitchAtS: aiSeam?.switchAt ?? null,
        aiOutroS: (aiSeam?.plan?.outroMs ?? 0) / 1000,
        nowS: nodesAtPress.dry.context.currentTime,
      });
      // Before the run exists: cancelSeam ends a run too.
      if (mode === 'replaceScheduled') cancelSeam();

      mixGenRef.current += 1;
      const run: MixRun = {
        gen: mixGenRef.current,
        forTrackId,
        nodes: null,
        plan: null,
        introStarted: false,
        outro: mode === 'skipNow' && aiSeam ? 'ai' : 'own',
        fresh: null,
      };
      mixRunRef.current = run;
      // Before anything goes to Spotify, on every path. While the add is in
      // flight, the app's Next button and a skip made in Spotify would
      // otherwise hand the pick over again through queueAppNext. And once
      // the pick is queued, our own skip could be taken for the listener's,
      // and Up Next handed over in its place (useUpNextHandoff). It is also
      // simply true: this song's successor is going to Spotify.
      markHandedOff(forTrackId);
      clearPendingPick(forTrackId);

      let nodes = nodesAtPress;
      if (pickMaybeQueued) {
        // Its last request timed out and may have landed. Sent again, the
        // pick could play twice; so the press asks, once and bounded, and
        // goes on only if Spotify plays the pick next. Fresh, since the
        // cached read is up to 3 s old.
        setMixNowState({ kind: 'queueing', pick });
        let head: SpotifyTrack | null = null;
        try {
          invalidateQueueCache();
          const sentAtMs = performance.now();
          const q = await withTimeout(getQueue(), QUEUE_READ_TIMEOUT_MS);
          noteQueueRead(q, sentAtMs);
          head = q?.queue?.[0] ?? null;
        } catch (err) {
          console.error('Mix now queue read failed:', err);
        }
        const n = stageToGoOn(run);
        if (!n) return;
        if (!isTrack(head, pick.track)) {
          endMixRun({ kind: 'error', message: 'The pick may still be on its way to Spotify' });
          return;
        }
        handQueuedRef.current = withHandQueued(handQueuedRef.current, forTrackId, pick.track.id);
        // In Spotify's queue, which is all an add's answer would have said.
        setAppQueued((l) => appQueuedAdd(l, appEntry(pick)));
        if (autoOnRef.current) {
          setPlan((cur) => withPickQueued(cur, forTrackId, pick));
          // As Auto DJ's own queueing does: a plan marked queued with no
          // seam hard-cuts at the song's end if this run is abandoned.
          ensureSeam(forTrackId, pick, 'auto');
        }
        nodes = n;
      } else if (!alreadyQueued) {
        const p = planRef.current;
        // Auto DJ's own pick: marked as its own queueing marks it, so its
        // tick does not queue it too, and Swap and Pick refuse to change a
        // pick Spotify may be about to take.
        const autoHeld = autoOnRef.current && p?.trackId === forTrackId && p.pick?.track.id === pick.track.id;
        if (autoHeld) {
          queueingRef.current = true;
          setPlan((cur) =>
            cur && cur.trackId === forTrackId && cur.pick?.track.id === pick.track.id
              ? { ...cur, status: { kind: 'queueing' } }
              : cur,
          );
        }
        // With Auto DJ off, the deck's Queue button is the other way to
        // queue this pick, and 'pending' disables it.
        const markedPending = !autoOnRef.current;
        if (markedPending) setQueued((q) => ({ ...q, [pick.track.id]: 'pending' }));
        setMixNowState({ kind: 'queueing', pick });
        try {
          await addPick(pick, QUEUE_TIMEOUT_MS);
          // Spotify has it, whatever becomes of the run from here.
          handQueuedRef.current = withHandQueued(handQueuedRef.current, clockRef.current.trackId, pick.track.id);
          // Auto DJ's state now, not at the press: it may have been switched.
          if (autoOnRef.current) {
            setPlan((cur) => withPickQueued(cur, forTrackId, pick));
            // Its seam too, while the song is still the one, as Auto DJ's own
            // queueing prepares one. A pause, learning run or stage rebuild in
            // the seconds before the outro abandons the run, and the plan,
            // marked queued, then had no seam: the song hard-cut at its end
            // under "Hands over with". The 'hand' seam below keeps this one.
            if (clockRef.current.trackId === forTrackId) ensureSeam(forTrackId, pick, 'auto');
          }
          // Queued is appQueued's to say now (addPick recorded it).
          if (markedPending) {
            setQueued((q) => {
              const { [pick.track.id]: _, ...rest } = q;
              return rest;
            });
          }
        } catch (err) {
          console.error('Mix now addToQueue failed:', err);
          const timedOut = err instanceof TimedOut;
          const message = queueFailure(err);
          // A timeout may still have reached Spotify, so the hand-off stays
          // marked: anything sent after it would play after the pick. And the
          // next press asks Spotify's queue rather than sending it again.
          if (!timedOut) clearHandedOff(forTrackId);
          else maybeQueuedRef.current = withHandQueued(maybeQueuedRef.current, clockRef.current.trackId, pick.track.id);
          if (autoHeld) {
            retryAtRef.current = timedOut ? Number.POSITIVE_INFINITY : performance.now() + QUEUE_RETRY_MS;
            setPlan((cur) =>
              cur && cur.trackId === forTrackId && cur.pick?.track.id === pick.track.id
                ? { ...cur, status: { kind: 'error', message } }
                : cur,
            );
          }
          if (markedPending) setQueued((q) => ({ ...q, [pick.track.id]: message }));
          // Nothing audible has changed: the outro waits for the queue.
          if (mixGenRef.current === run.gen) endMixRun({ kind: 'error', message });
          return;
        } finally {
          if (autoHeld && clockRef.current.trackId === forTrackId) queueingRef.current = false;
        }
        if (!stageToGoOn(run)) return;
        // Spotify does not promise to run commands in the order they were
        // sent, so the skip waits for it to list the pick first (1.5.13,
        // 1.5.16). Sent straight away, it could land on the playlist's next
        // song, which this outro was not built for. Bounded, and either way
        // the outro goes on, as untilQueued itself does after its 3 s.
        await withTimeout(untilQueued(pick.track.id, noteQueueRead), UNTIL_QUEUED_LIMIT_MS).catch(() => {});
        const n = stageToGoOn(run);
        if (!n) return;
        nodes = n;
      }

      const ctx = nodes.dry.context;
      if (mode === 'skipNow' && aiSeam) {
        // The AI's outro is already audible, and replacing it would cut it
        // mid-sweep, so the skip goes now and its intro starts on Spotify's
        // answer like any Mix now. Marked 'hand' before the await, or the
        // drift check could pull it while the skip is in flight. Its own
        // intro stays scheduled, and introAt with it, until that answer.
        run.plan = aiSeam.plan;
        // The stage the AI's outro is scheduled on, which is the one its
        // intro and its finished-seam drawing belong to. If that stage has
        // gone, stageLost ends the run before the skip: nothing audible is
        // mid-outro, and the AI schedules again on the live stage.
        run.nodes = aiSeam.nodes;
        seamRef.current = { ...aiSeam, origin: 'hand' };
        setMixNowState({ kind: 'mixing', outroEndS: aiSeam.switchAt ?? ctx.currentTime, pick });
        void sendNext(run);
        return;
      }

      ensureSeam(forTrackId, pick, 'hand');
      const seam = seamRef.current;
      // ensureSeam has just written one; this only narrows the type, and
      // still ends the run rather than leave it holding the button.
      if (!seam) {
        endMixRun(MIX_NOW_IDLE);
        return;
      }
      // The style the deck names now, which may have changed since the
      // seam was prepared.
      const style = styleFor(pick, transitionChoiceRef.current);
      const seamPlan = style ? planSeam(style, fromRef.current?.bpm ?? null) : null;
      const nowS = ctx.currentTime;
      // Shown whether or not it is said.
      if (seam.text) setSpoken(seam.text);
      if (!seamPlan) {
        // A straight cut has nothing to schedule: the skip goes now.
        seamRef.current = {
          ...seam,
          style,
          plan: null,
          origin: 'hand',
          introStarted: false,
          switchAt: null,
          introAt: null,
          introFrom: null,
          nodes: null,
        };
        setMixNowState({ kind: 'mixing', outroEndS: nowS, pick });
        void sendNext(run);
        return;
      }
      const { outroEndS, sendNextAtS } = mixNowSchedule(
        nowS,
        seamPlan,
        SPOTIFY_SKIP_LATENCY_MS,
        naturalSwitchIn(clockRef.current),
      );
      // Ended early at Spotify's own switch, the outro is the plan squeezed
      // into what is left, and the seam carries that plan, not the full one.
      // scheduleSeam would squeeze it the same way unasked, but the handover
      // view draws from the seam's plan, and the full one drew the first
      // seconds of a 7 s fade over a 2 s outro that was already halfway down.
      const played =
        outroEndS < nowS + seamPlan.outroMs / 1000 ? { ...seamPlan, outroMs: (outroEndS - nowS) * 1000 } : seamPlan;
      // The last intro's phase first, if its end has passed: aiScheduled
      // keeps an 'intro' phase, and one left over from the last handover
      // (rampingIntro clears at its end, the reducer only on its next
      // 250 ms tick) would then end at the next tick, mid-outro, handing
      // this outro's lanes back while they sweep. Before the schedule, so a
      // pad let go during that intro is no longer skipped as the hand's.
      mixDispatch({ kind: 'tick', now: ctx.currentTime });
      // The outro alone. An intro at a fixed time would bring the old song
      // back up while the skip was still in flight.
      scheduleSeam(nodes, played, outroEndS, { intro: false, skip: handLanesRef.current });
      // Straight after, with no await: useMixControls records the stage
      // this was played on as it receives it.
      mixDispatch({ kind: 'aiScheduled', lanes: lanesForStyle(played.style) });
      run.nodes = nodes;
      run.plan = played;
      seamRef.current = {
        ...seam,
        style,
        plan: played,
        origin: 'hand',
        introStarted: false,
        switchAt: outroEndS,
        introAt: null,
        introFrom: null,
        nodes,
      };
      setMixNowState({ kind: 'mixing', outroEndS, pick });
      // Said only with Auto DJ on, and only a line already rendered that
      // ends before the outro does, as seamTick does after a pause: Mix now
      // never waits for the voice. With Auto DJ off it is never said.
      const speech = autoOnRef.current && speakRef.current ? seam.speech : null;
      if (speech) {
        const at = outroEndS - (speech.durationMs + VOICE_GAP_MS) / 1000;
        if (at >= ctx.currentTime) voiceRef.current.play(speech, { at, duckDb: SEAM_DUCK_DB });
      }
      const sendInMs = Math.max(0, (sendNextAtS - nowS) * 1000);
      sendTimerRef.current = window.setTimeout(() => {
        sendTimerRef.current = null;
        void sendNext(run);
      }, sendInMs);
      // Bounded by the lead, so it has answered or given up by the time the
      // skip is due, and the skip never waits on it.
      precheckTimerRef.current = window.setTimeout(() => {
        precheckTimerRef.current = null;
        void withTimeout(getPlaybackState(), SKIP_PRECHECK_LEAD_MS).then(
          (p) => {
            const c = clockOf(p);
            // A failed read, as below: the skip goes on the last poll's word.
            if (c === null) console.error('Mix now player read named no song; the skip goes on the last poll');
            else if (mixGenRef.current === run.gen) run.fresh = c;
          },
          // The skip goes on the last poll's word, as it did before.
          (err) => console.error('Mix now player read failed:', err),
        );
      }, Math.max(0, sendInMs - SKIP_PRECHECK_LEAD_MS));
    },
    [
      setMixNowState, mixNowFacts, transitionRef, cancelSeam, endMixRun, stageToGoOn, sendNext, ensureSeam, styleFor,
      handLanesRef, mixDispatch, setAppQueued, noteQueueRead, addPick,
    ],
  );

  // Unmounted mid-Mix-now: on sign-out, or when the panel's error boundary
  // catches. The stage is App's and outlives this session, and an outro
  // scheduled without its intro would hold every source at its end level,
  // silent on a fade, until the stage is next rebuilt. The ref is read here
  // because useAudioEngine's own cleanup may have nulled it or closed its
  // context already.
  useEffect(
    () => () => {
      const run = mixRunRef.current;
      mixGenRef.current += 1;
      stopMixTimers();
      mixRunRef.current = null;
      if (!run?.plan || !run.nodes || run.introStarted) return;
      const n = transitionRef.current;
      if (!n || n !== run.nodes) return;
      try {
        resetSeam(n, 0.25, handLanesRef.current);
      } catch {
        // A closed context: the sound it would have restored is gone too.
      }
    },
    [transitionRef, handLanesRef, stopMixTimers],
  );

  const mixNowBlocked = mixNowBlock(mixNowFacts(clock, mixPick).facts);
  const seamInfoRef = useMemo<DjSession['seamInfoRef']>(
    () => ({
      get current() {
        const s = seamRef.current;
        if (s) {
          // Scheduled on a stage that has since been rebuilt: its times are
          // the old AudioContext's, and against the new one's clock, which
          // starts again near 0, the view drew rest under a "switch in
          // 29:59" until the drift check or stageLost caught up. As
          // rampingIntro does for the finished seam.
          if (s.nodes !== null && s.nodes !== transitionRef.current) return null;
          return { plan: s.plan, switchAt: s.switchAt, introAt: s.introAt, introFrom: s.introFrom };
        }
        // The last seam, until its intro has finished.
        const f = rampingIntro();
        return f ? { plan: f.plan, switchAt: f.switchAt, introAt: f.introAt, introFrom: f.introFrom } : null;
      },
    }),
    [rampingIntro, transitionRef],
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
    appQueued: appQueuedIds,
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
    upNext,
    upNextFrom,
    mix,
    mixNow,
    mixNowState,
    mixNowBlocked,
    seamInfoRef,
  }), [
    playlists, folderSources, sourceValue, request, speakEnabled, state, from, currentTrack,
    queued, queueNow, appQueuedIds, spoken, voice.state, transition, setTransition, autoOn, setAutoOn, autoStyle, status,
    autoPick, swap, choose, upNext, upNextFrom, mix, mixNow, mixNowState, mixNowBlocked, seamInfoRef,
  ]);
}

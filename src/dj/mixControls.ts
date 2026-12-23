// Who owns each mix control, and when "Mix now" may go. Pure and import-free:
// check:enhancer compiles it standalone, and only `import type` survives that.
import type { KillBand, SeamPlan, TransitionStyle } from './transitions';

// ── Ownership ─────────────────────────────────────────────────────────────

export type PadLane = 'filter' | 'echo';

/**
 * `hand.held` is true while the pad is physically down. `hand.fromAi` records
 * that the user took the lane from the AI: only then does a release during a
 * seam leave it yours until the handover ends. Without it, a pad pressed on an
 * idle lane mid-seam would stay in `handLanes` after release, and Mix now
 * would silently drop that lane's outro.
 */
export type LaneOwner =
  | { kind: 'idle' }
  | { kind: 'ai' }
  | { kind: 'hand'; held: boolean; fromAi: boolean };

export type SeamPhase =
  | { kind: 'none' }
  | { kind: 'scheduled' }
  | { kind: 'intro'; endsAt: number };

export interface MixState {
  lanes: Record<PadLane, LaneOwner>;
  kills: Record<KillBand, boolean>;
  seam: SeamPhase;
}

export type MixEvent =
  | { kind: 'aiScheduled'; lanes: readonly PadLane[] }
  | { kind: 'aiCancelled' }
  | { kind: 'introStarted'; endsAt: number } // AudioContext seconds
  | { kind: 'tick'; now: number }
  | { kind: 'padDown'; lane: PadLane }
  | { kind: 'padUp'; lane: PadLane }
  | { kind: 'toggleKill'; band: KillBand }
  | { kind: 'songChanged' }
  | { kind: 'releaseAll' };

export const INITIAL_MIX: MixState = {
  lanes: { filter: { kind: 'idle' }, echo: { kind: 'idle' } },
  kills: { low: false, mid: false, high: false },
  seam: { kind: 'none' },
};

const IDLE: LaneOwner = { kind: 'idle' };
const LANES: readonly PadLane[] = ['filter', 'echo'];

function mapLanes(s: MixState, f: (o: LaneOwner) => LaneOwner): MixState {
  return { ...s, lanes: { filter: f(s.lanes.filter), echo: f(s.lanes.echo) } };
}

/** The seam is over or abandoned: the AI's lanes and any let-go hand lanes
 *  return to rest. A pad still held stays the user's. */
function handBack(s: MixState): MixState {
  const next = mapLanes(s, (o) =>
    o.kind === 'ai' || (o.kind === 'hand' && !o.held) ? IDLE : o,
  );
  return { ...next, seam: { kind: 'none' } };
}

export function mixReduce(s: MixState, e: MixEvent): MixState {
  switch (e.kind) {
    case 'aiScheduled': {
      // Only idle lanes: a hand lane, held or not, is the user's until handBack.
      // A seam already in its intro stays 'intro': the schedule is for lanes, and
      // overwriting the phase would lose the endsAt that hands them back.
      const lanes = { ...s.lanes };
      for (const lane of e.lanes) if (lanes[lane].kind === 'idle') lanes[lane] = { kind: 'ai' };
      return { ...s, lanes, seam: s.seam.kind === 'none' ? { kind: 'scheduled' } : s.seam };
    }
    case 'aiCancelled':
      return handBack(s);
    case 'introStarted':
      return { ...s, seam: { kind: 'intro', endsAt: e.endsAt } };
    case 'tick':
      return s.seam.kind === 'intro' && e.now >= s.seam.endsAt ? handBack(s) : s;
    case 'padDown': {
      const o = s.lanes[e.lane];
      const fromAi = o.kind === 'ai' || (o.kind === 'hand' && o.fromAi);
      return { ...s, lanes: { ...s.lanes, [e.lane]: { kind: 'hand', held: true, fromAi } } };
    }
    case 'padUp': {
      const o = s.lanes[e.lane];
      if (o.kind !== 'hand') return s;
      const stays = o.fromAi && s.seam.kind !== 'none';
      const next: LaneOwner = stays ? { kind: 'hand', held: false, fromAi: true } : IDLE;
      return { ...s, lanes: { ...s.lanes, [e.lane]: next } };
    }
    case 'toggleKill':
      return { ...s, kills: { ...s.kills, [e.band]: !s.kills[e.band] } };
    case 'songChanged':
      // Kills belong to the song; lanes and the seam outlive it.
      return { ...s, kills: { ...INITIAL_MIX.kills } };
    case 'releaseAll':
      // ai lanes and the seam are kept so a handover in progress is undisturbed.
      return {
        ...mapLanes(s, (o) => (o.kind === 'hand' ? IDLE : o)),
        kills: { ...INITIAL_MIX.kills },
      };
  }
}

export function handLanes(s: MixState): ReadonlySet<PadLane> {
  return new Set(LANES.filter((l) => s.lanes[l].kind === 'hand'));
}

/** True while a kill is latched or a pad is physically down. Released pads do
 *  not count: they are waiting on the seam, not on the user. */
export function anyLatched(s: MixState): boolean {
  if (s.kills.low || s.kills.mid || s.kills.high) return true;
  return LANES.some((l) => {
    const o = s.lanes[l];
    return o.kind === 'hand' && o.held;
  });
}

export function lanesForStyle(style: TransitionStyle): readonly PadLane[] {
  switch (style) {
    case 'filter':
      return ['filter'];
    case 'echo':
      return ['echo'];
    default:
      return [];
  }
}

// ── Mix now ───────────────────────────────────────────────────────────────

/**
 * The one song the DJ view names as next, and the one Mix now hands over to.
 * The Up next deck, the handover view's incoming song and the wheel's pick
 * all read it, so they cannot disagree with each other or with the sound:
 *
 * 1. Mix now's own pick while its run is queueing or mixing. Captured at the
 *    press, because the ranking moves under it: `from` changes with every
 *    enhancer measurement, and the deck, the handover view and the wheel
 *    switched to a re-ranked song while the outro and Spotify went on to the
 *    one pressed.
 * 2. Auto DJ's pick once it is in Spotify's queue for the playing song,
 *    whether Auto DJ is still on or not. Switched off after queueing, its
 *    pick stays queued (Spotify cannot take it back), and the deck showed the
 *    re-ranked best instead: Mix now then queued that one behind it, or the
 *    same song a second time, and the skip played the queued one.
 * 3. With Auto DJ on, its pick, which may still be swapped.
 * 4. Otherwise the best fit right now.
 */
export function upNextPick<P>(f: {
  run: P | null;
  planQueued: P | null;
  autoOn: boolean;
  autoPick: P | null;
  best: P | null;
}): P | null {
  if (f.run !== null) return f.run;
  if (f.planQueued !== null) return f.planQueued;
  return f.autoOn ? f.autoPick : f.best;
}

/**
 * What Spotify is known to have queued after the playing song, as Mix now's
 * press reads it for `pickId`.
 *
 * - `alreadyQueued`: the pick is there, from Auto DJ's plan (on or off) or
 *   from the panel. The outro starts on the press; adding it again would
 *   play it twice.
 * - `pickMaybeQueued`: the pick's own request timed out, and may have
 *   landed. The press asks Spotify's queue rather than sending it again.
 * - `queuedByHand`: something else is ahead of the pick and the skip would
 *   land on it. A hand-off this session did not make for the pick counts;
 *   one made for the pick (its add timed out, or it is already queued) does
 *   not, or the button sat at "queued by hand" for the rest of the song.
 */
export function mixQueueFacts(f: {
  pickId: string | null;
  /** The pick of Auto DJ's plan for the playing song, when that plan is
   *  `queued`; null otherwise. */
  planQueuedId: string | null;
  /** Songs the panel's Queue buttons or Mix now got into Spotify's queue
   *  for the playing song. */
  handIds: readonly string[];
  /** Songs whose queue request for the playing song timed out. */
  maybeIds: readonly string[];
  upNextCount: number;
  waitingCount: number;
  handedOff: boolean;
}): { alreadyQueued: boolean; pickMaybeQueued: boolean; queuedByHand: boolean } {
  const { pickId } = f;
  const alreadyQueued = pickId !== null && (f.planQueuedId === pickId || f.handIds.includes(pickId));
  const pickMaybeQueued = pickId !== null && !alreadyQueued && f.maybeIds.includes(pickId);
  const queuedByHand =
    f.upNextCount > 0 ||
    f.waitingCount > 0 ||
    (f.handedOff && !alreadyQueued && !pickMaybeQueued) ||
    f.handIds.some((id) => id !== pickId) ||
    f.maybeIds.some((id) => id !== pickId);
  return { alreadyQueued, pickMaybeQueued, queuedByHand };
}

/**
 * `switchInMs` is time to the next scheduled switch. Pass `Infinity` when it is
 * unknown (Auto DJ off, no seam, progress unknown). `NaN` blocks as too close:
 * the test fails closed, so a bad value cannot silently enable the button. A negative value (switch already passed)
 * blocks as too close, which is right. `queuedByHand` counts even with Auto off,
 * since the skip would land on the user's own song.
 */
export interface MixNowFacts {
  hasStage: boolean;
  playing: boolean;
  hasPick: boolean;
  learnerBusy: boolean;
  queuedByHand: boolean;
  queueing: boolean;
  mixing: boolean;
  switchInMs: number;
}

const MIX_NOW_MIN_SWITCH_MS = 300;

export function mixNowBlock(f: MixNowFacts): string | null {
  // Without the stage there is no outro to play, and the skip would be a bare cut.
  if (!f.hasStage) return 'Live audio is off';
  // A skip while paused would start the pick with no outro heard.
  if (!f.playing) return 'Nothing playing';
  // Nothing to skip to: the skip would land on whatever Spotify queued.
  if (!f.hasPick) return 'No pick yet';
  // The learner owns the queue; adding to it mid-run corrupts its playlists.
  if (f.learnerBusy) return 'Paused while Learn playlists runs';
  // The skip would play the user's queued song, not the pick the outro was built for.
  if (f.queuedByHand) return 'Songs you queued play first';
  // A second press while the pick is in flight would queue it twice.
  if (f.queueing) return 'Queueing the pick\u2026';
  // A second outro on top of a running one would double-schedule the lanes.
  if (f.mixing) return 'Already mixing';
  // Too late for an outro: the song moves on before it could be heard.
  if (!(f.switchInMs >= MIX_NOW_MIN_SWITCH_MS)) return 'Too close to the end';
  return null;
}

export function mixNowMode(f: {
  aiSwitchAtS: number | null;
  aiOutroS: number;
  nowS: number;
}): 'fresh' | 'replaceScheduled' | 'skipNow' {
  if (f.aiSwitchAtS === null) return 'fresh';
  // Before its outro is audible the AI seam can be replaced; once audible,
  // replacing it would cut the outro mid-sweep, so the skip goes out now.
  return f.nowS < f.aiSwitchAtS - f.aiOutroS ? 'replaceScheduled' : 'skipNow';
}

/** Shortest outro Mix now asks for, seconds: what scheduleSeam squeezes an
 *  outro to anyway. */
const MIX_NOW_MIN_OUTRO_S = 0.05;

/**
 * `naturalSwitchInMs` is time to Spotify's own move to the next song, as
 * `mixNowStep` takes it: `Infinity` when unknown, never NaN.
 */
export function mixNowSchedule(
  nowS: number,
  plan: SeamPlan,
  skipLatencyMs: number,
  naturalSwitchInMs: number,
): { outroEndS: number; sendNextAtS: number } {
  // An outro that would outlast the song ends at Spotify's own switch
  // instead. Left running, it fades the pick's own opening, under the old
  // song's sweep or into its echo, until the poll sees the new song. The send
  // then finds the switch within the margin and rides it.
  const outroEndS = Math.min(
    nowS + plan.outroMs / 1000,
    nowS + Math.max(MIX_NOW_MIN_OUTRO_S, naturalSwitchInMs / 1000),
  );
  // Clamped to now: a latency longer than the outro would otherwise ask for a
  // send in the past.
  return { outroEndS, sendNextAtS: Math.max(nowS, outroEndS - skipLatencyMs / 1000) };
}

/**
 * How close Spotify's own move to the next song may be when Mix now's skip
 * is due before the skip is not sent at all. It covers Spotify moving on
 * early by its own ±0.1 s spread around SPOTIFY_EARLY_MS, and the error in
 * interpolating progress between polls. A skip sent after Spotify has already
 * moved onto the queued pick, but before the poll has seen it, skips the pick.
 *
 * Coupled to SPOTIFY_SKIP_LATENCY_MS (transitions.ts), which is 0 and
 * unmeasured: a skip sent with just over this margin left has to land
 * within it. Once that latency is measured, the margin has to cover it too,
 * so measuring one means revisiting the other.
 */
export const NATURAL_SWITCH_MARGIN_MS = 1_000;

/**
 * `forTrackId` is the song playing at the press (the outgoing one), not the
 * pick. `playingId: null` abandons too: nothing is known to be playing.
 * `naturalSwitchInMs` is time to Spotify's own move to the next song, fresh
 * from the clock: `Infinity` when unknown, never NaN.
 *
 * 'ride' sends no skip: the pick is already queued, so Spotify moving on by
 * itself lands on it, and the new song arriving brings the intro in.
 */
export function mixNowStep(f: {
  forTrackId: string;
  playingId: string | null;
  playing: boolean;
  naturalSwitchInMs: number;
}): 'sendNext' | 'ride' | 'abandon' {
  // Another skip already moved on, or playback paused: a second skip would
  // jump past the pick, or start it with nothing mixed.
  if (f.playingId !== f.forTrackId || !f.playing) return 'abandon';
  // The outro outlasted the song: Spotify is moving on, or has already.
  return f.naturalSwitchInMs <= NATURAL_SWITCH_MARGIN_MS ? 'ride' : 'sendNext';
}

// ── Overlay ───────────────────────────────────────────────────────────────

export function overlayMayClose(f: {
  autoOn: boolean;
  djShowing: boolean;
  stage: boolean;
  latched: boolean;
}): boolean {
  // A latched kill or held pad closing with the overlay would drop it unseen.
  return !(f.autoOn && f.djShowing) && !f.stage && !f.latched;
}

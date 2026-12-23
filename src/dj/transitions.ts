/**
 * How Auto DJ hands one song to the next, worked out as numbers.
 *
 * Spotify plays one song at a time and the app cannot reach the next one
 * early, so two songs can never play side by side — the copy protection that
 * rules out beatmatching rules that out too. What the app does hold is the
 * song that is ending, as it plays. Every transition here is built from
 * that: the outgoing song is faded, filtered or echoed in the seconds before
 * Spotify moves on, and the echo's tail carries on under the start of the
 * next one, which is the only way the two ever overlap.
 *
 * The audio itself is scheduled in `seam.ts`. This file only decides which
 * transition and when, so `check:enhancer` can compile it standalone and run
 * it under plain node: keep it import-free (`import type` is fine).
 */

import type { LaneOwner } from './mixControls';

export type TransitionStyle = 'fade' | 'filter' | 'echo';
export type TransitionChoice = 'auto' | TransitionStyle | 'off';

// ── Timing ───────────────────────────────────────────────────────────────

/** How long before `progress_ms` reaches the song's length Spotify actually
 *  moves on. Measured at 2.0 to 2.2 s on the desktop client; the learner
 *  allows a wider 3 s because it only needs a bound, where this needs the
 *  moment itself. */
export const SPOTIFY_EARLY_MS = 2_100;

/**
 * How long Spotify takes to act on a skip: from `POST /me/player/next` to the
 * new song's audio arriving at the capture. Mix now sends its skip this long
 * before its outro ends, so the new song lands as the outro does.
 *
 * NOT MEASURED. 0 is safe because Mix now's intro waits for the skip to
 * succeed rather than starting at a fixed time: a slow skip only holds the
 * outro's end state (silence on a fade, thin on a filter, the tail on an
 * echo) for as long as the skip takes, and never brings the old song back up
 * while it is in flight. Measuring it only closes that gap. Measure it the
 * way SPOTIFY_EARLY_MS was: on the desktop client, from the `next` call to the
 * new song's audio at the capture, at least 10 times, and record the median
 * and the spread here.
 *
 * Coupled to NATURAL_SWITCH_MARGIN_MS (mixControls.ts): within that margin of
 * Spotify's own switch Mix now sends no skip, and a skip sent just outside
 * it has to land inside it. Once this is measured, that margin has to cover
 * it, so measuring one means revisiting the other.
 */
export const SPOTIFY_SKIP_LATENCY_MS = 0;

/** Scheduled this far ahead of the outro starting, so a tick that lands late
 *  still has the whole outro in front of it. */
export const SCHEDULE_AHEAD_MS = 1_500;

/** Silence between the last word and the switch, so the sentence finishes on
 *  the outgoing song rather than running into the next one. Talking over
 *  the next song's opening is what made the old voice feel in the way. */
export const VOICE_GAP_MS = 400;

/** How far the outgoing song drops under the voice at the changeover, in dB.
 *  Deeper than the -11 dB the voice uses mid-song, because here the song is
 *  on its way out anyway and the sentence is the point. */
export const SEAM_DUCK_DB = -16;

/** The filter's resting and fully swept cutoffs, in Hz. Resting is a
 *  high-pass well below anything audible, so the stage is transparent when
 *  no transition is running: 2nd-order Butterworth at 5 Hz is -0.02 dB at
 *  20 Hz. Swept, it has taken the bass and most of the body away. */
export const FILTER_REST_HZ = 5;
export const FILTER_SWEPT_HZ = 1_200;

/** Echo feedback. Each repeat is about 7 dB down on the one before, so the
 *  tail is gone in roughly six beats: long enough to be heard under the
 *  next song, short enough not to smear its first bar. */
export const ECHO_FEEDBACK = 0.45;

/** How long the predicted switch is from here. Negative once it has passed. */
export function switchInMs(progressMs: number, durationMs: number): number {
  return durationMs - SPOTIFY_EARLY_MS - progressMs;
}

// ── Choosing ─────────────────────────────────────────────────────────────

/** What the choice needs to know about the pair, from `MixScore`. */
export interface PairFacts {
  /** Tempo of the outgoing song, BPM, or null if never measured. */
  bpm: number | null;
  /** Signed tempo difference in percent, or null. */
  tempoPercent: number | null;
  /** How the keys relate, as `mixCompatibility` names it. */
  relation: 'same' | 'relative' | 'neighbour' | 'near' | 'clash' | 'unknown';
}

/** Close enough in tempo for an echo on the outgoing beat to sit under the
 *  incoming one. Past this the repeats audibly drift against the new song. */
export const ECHO_MAX_TEMPO_PERCENT = 6;

/**
 * The transition for a pair.
 *
 * Auto picks by what would go wrong. Keys that fight, or a key never heard,
 * get the filter sweep: it strips the bass and body out of the outgoing song
 * before the next one starts, so a clash is never heard against it. A close
 * tempo gets the echo, timed to the outgoing beat. Anything else fades.
 *
 * An echo asked for by name without a tempo falls back to a fade: the
 * repeats are timed to the beat, and with no beat they would land anywhere.
 */
export function chooseStyle(choice: TransitionChoice, pair: PairFacts): TransitionStyle | null {
  if (choice === 'off') return null;
  const hasBeat = pair.bpm !== null && pair.bpm > 0;
  if (choice !== 'auto') return choice === 'echo' && !hasBeat ? 'fade' : choice;
  if (pair.relation === 'clash' || pair.relation === 'unknown') return 'filter';
  if (hasBeat && pair.tempoPercent !== null && Math.abs(pair.tempoPercent) <= ECHO_MAX_TEMPO_PERCENT) return 'echo';
  return 'fade';
}

// ── Planning ─────────────────────────────────────────────────────────────

export interface SeamPlan {
  style: TransitionStyle;
  /** How long before the switch the outgoing song starts to change, ms. */
  outroMs: number;
  /** How long the incoming song takes to come fully in, ms. */
  introMs: number;
  /** Echo only: the repeat time, one beat of the outgoing song, seconds. */
  echoDelayS: number | null;
}

/** Most and least the echo outro may run, ms. One bar of the outgoing song,
 *  held inside these so a mismeasured tempo cannot produce a 10 s bar. */
const ECHO_OUTRO_MIN_MS = 1_500;
const ECHO_OUTRO_MAX_MS = 3_500;

/** Longest repeat the delay line is built for, seconds. A beat at 40 BPM. */
export const ECHO_DELAY_MAX_S = 1.5;

export function planSeam(style: TransitionStyle, bpm: number | null): SeamPlan {
  switch (style) {
    case 'fade':
      return { style, outroMs: 7_000, introMs: 2_500, echoDelayS: null };
    case 'filter':
      return { style, outroMs: 9_000, introMs: 3_000, echoDelayS: null };
    case 'echo': {
      const beatS = bpm && bpm > 0 ? 60 / bpm : 0.5;
      const bar = Math.round(beatS * 4 * 1000);
      return {
        style,
        outroMs: Math.min(ECHO_OUTRO_MAX_MS, Math.max(ECHO_OUTRO_MIN_MS, bar)),
        introMs: 1_500,
        echoDelayS: Math.min(ECHO_DELAY_MAX_S, beatS),
      };
    }
  }
}

// ── Curves and lanes ─────────────────────────────────────────────────────

export type SeamLane = 'volume' | 'filter' | 'echo';

/** What the three lanes hold at one instant: the dry gain, the filter's
 *  cutoff in Hz and the echo send gain. */
export interface LaneValues {
  dry: number;
  cutoffHz: number;
  send: number;
}

/** Every lane at rest: full level, the filter parked below hearing, no echo. */
export const REST_LANES: LaneValues = { dry: 1, cutoffHz: FILTER_REST_HZ, send: 0 };

/** Equal-power halves: the out curve is cos, the in curve sin, so a fade
 *  keeps its loudness through the middle instead of sagging as a linear
 *  gain ramp does. x runs 0..1 and is clamped. `scheduleSeam` samples this
 *  and so does the Mix deck's plot: if they each kept their own copy, the
 *  drawing would drift from what is heard and nothing would error. */
export function equalPowerAt(from: number, to: number, shape: 'out' | 'in', x: number): number {
  const c = Math.min(1, Math.max(0, x));
  const w = shape === 'out' ? Math.cos((c * Math.PI) / 2) : Math.sin((c * Math.PI) / 2);
  // w runs 1→0 (out) or 0→1 (in); map it onto from→to.
  return shape === 'out' ? to + (from - to) * w : from + (to - from) * w;
}

/** How far a filter seam takes the dry gain down, and how long after the
 *  switch the incoming curve starts and the echo send takes to close. All
 *  three are what `scheduleSeam` uses. */
export const FILTER_DRY_FLOOR = 0.55;
export const INTRO_GAP_S = 0.001;
export const ECHO_SEND_OPEN = 0.8;
export const ECHO_SEND_CLOSE_S = 0.03;

/** Gap after a held event before the next curve starts. setValueCurveAtTime
 *  throws if any other event falls inside its span, including one at its
 *  own start time. Here rather than in seam.ts because the handover view
 *  draws `startIntroNow`'s curve, which starts this long after the hold, and
 *  Auto DJ squeezes a late outro by it as `scheduleSeam` does. */
export const AFTER_HOLD_S = 0.005;

// ── Isolator, kills and pads ─────────────────────────────────────────

/** The three bands the isolator splits the sound into, and a kill silences. */
export type KillBand = 'low' | 'mid' | 'high';

/** Where the isolator splits low from mid and mid from high. */
export const ISOLATOR_LOW_HZ = 250;
export const ISOLATOR_HIGH_HZ = 2_500;

/** A kill's gain ramp. Instant would click; much longer would smear a cut
 *  that is meant to land on the beat. */
export const KILL_RAMP_S = 0.01;

/** What a held echo pad opens the send to: the same level a seam's echo
 *  reaches, so the pad and the Auto DJ transition sound alike. */
export const ECHO_PAD_SEND = ECHO_SEND_OPEN;

/** How long a held filter pad takes to sweep down, and back up on release:
 *  this many beats, or the fallback when the song's tempo is unknown. */
export const FILTER_PAD_SWEEP_BEATS = 2;
export const FILTER_PAD_SWEEP_FALLBACK_S = 1.5;

/**
 * What `scheduleSeam` puts on each lane `tFromSwitchS` seconds from the
 * switch (negative before it), assuming the whole outro fits, so the outro
 * starts at -outroMs. Lanes a style does not drive stay at rest.
 */
export function plannedLaneValues(plan: SeamPlan, tFromSwitchS: number): LaneValues {
  const t = tFromSwitchS;
  const outroS = plan.outroMs / 1000;
  const introS = plan.introMs / 1000;
  if (t < -outroS) return { ...REST_LANES };

  const dryEnd = plan.style === 'filter' ? FILTER_DRY_FLOOR : 0;
  let dry: number;
  if (t < 0) dry = equalPowerAt(1, dryEnd, 'out', (t + outroS) / outroS);
  else if (t < INTRO_GAP_S) dry = dryEnd;
  else dry = equalPowerAt(dryEnd, 1, 'in', (t - INTRO_GAP_S) / introS);

  let cutoffHz = FILTER_REST_HZ;
  if (plan.style === 'filter') {
    // Exponential both ways, as scheduled: pitch is, so a linear sweep would
    // sound like it jumped at the end.
    if (t < 0) cutoffHz = FILTER_REST_HZ * (FILTER_SWEPT_HZ / FILTER_REST_HZ) ** ((t + outroS) / outroS);
    else if (t < introS) cutoffHz = FILTER_SWEPT_HZ * (FILTER_REST_HZ / FILTER_SWEPT_HZ) ** (t / introS);
  }

  let send = 0;
  if (plan.style === 'echo') {
    // Opens over one beat, held to the switch, closed over 30 ms so the
    // edge does not click into the delay line.
    const beatS = Math.min(outroS, plan.echoDelayS ?? 0.5);
    if (t < 0) send = ECHO_SEND_OPEN * Math.min(1, (t + outroS) / beatS);
    else if (t < ECHO_SEND_CLOSE_S) send = ECHO_SEND_OPEN * (1 - t / ECHO_SEND_CLOSE_S);
  }
  return { dry, cutoffHz, send };
}

/** What the stage held when `startIntroNow` brought the incoming song in,
 *  which is where its intro curves start from: the dry gain, and the cutoff
 *  as it ramps it (never below rest). */
export interface IntroFrom {
  dry: number;
  cutoffHz: number;
}

/** The seam on the stage, as the handover view reads it: its plan, the
 *  switch and the intro's start in the stage's AudioContext seconds, and,
 *  for an intro `startIntroNow` started, what it started from. Null for an
 *  intro `scheduleSeam` scheduled with the outro, which starts from the
 *  outro's end as the plan says. */
export interface SeamInfo {
  plan: SeamPlan | null;
  switchAt: number | null;
  introAt: number | null;
  introFrom: IntroFrom | null;
}

/**
 * What the stage will hold at `t` (AudioContext seconds) for the seam that is
 * on it, from the same curve function scheduleSeam plays.
 *
 * `plannedLaneValues` alone runs the intro straight after the switch. That is
 * the AI's own seam, but under Mix now the intro waits for Spotify's answer
 * to the skip (`introAt` null until then), and drawing it from the switch
 * would show the song coming back while it is silent. So the outro's end is
 * held from the switch to `introAt`, and the intro is drawn from `introAt`,
 * offset so its curve starts where the stage's did. Not
 * `plannedLaneValues(plan, 0)` for the hold: the echo send is still open at
 * 0 and closes over the next 30 ms, and the cutoff at 0 is the swept one
 * only by the intro's formula.
 *
 * The intro is tested first because it can start BEFORE the switch: the new
 * song arriving early pulls an AI intro in (`startIntroNow`), and a Mix now
 * whose song changes mid-outro brings its intro in then. Tested second, the
 * outro would go on being drawn down to the predicted switch while the song
 * was already coming back up.
 *
 * An intro `startIntroNow` started is drawn from `introFrom`, the values the
 * stage actually held, with the curves it plays: equal power on the dry gain
 * from there after its hold, and the cutoff exponentially down to rest. Drawn
 * from the plan, an intro started mid-outro began at the plan's floor: Mix
 * now pressed 1 s into the AI's 7 s fade drew the volume diving to 0 and
 * climbing back while the sound sat near full, and 2 s into a filter outro
 * drew the cutoff jumping to 1.2 kHz while the stage held 17 Hz. The send is
 * drawn shut: `startIntroNow` closes it in 30 ms, under a pixel.
 */
export function seamLanesAt(seam: SeamInfo | null, t: number): LaneValues {
  if (!seam || !seam.plan || seam.switchAt === null) return REST_LANES;
  const { plan, switchAt, introAt, introFrom } = seam;
  if (introAt !== null && t >= introAt) {
    if (!introFrom) return plannedLaneValues(plan, t - introAt + INTRO_GAP_S);
    const introS = plan.introMs / 1000;
    const x = Math.min(1, (t - introAt) / introS);
    return {
      dry: equalPowerAt(introFrom.dry, 1, 'in', (t - introAt - AFTER_HOLD_S) / introS),
      cutoffHz: introFrom.cutoffHz * (FILTER_REST_HZ / introFrom.cutoffHz) ** x,
      send: 0,
    };
  }
  if (t < switchAt) return plannedLaneValues(plan, t - switchAt);
  const end = plannedLaneValues(plan, -1e-6);
  return { dry: end.dry, cutoffHz: end.cutoffHz, send: plannedLaneValues(plan, t - switchAt).send };
}

/**
 * Where the handover view draws the switch: the seam's own, or where its
 * intro started when that was before it. A skip landing mid-outro (Mix now
 * pressed over the AI's audible outro, a listener skip, Spotify moving on
 * early) changes the songs there, and a line left at the predicted switch
 * marked a changeover that had already happened.
 */
export function drawnSwitchAt(seam: SeamInfo): number | null {
  if (seam.switchAt === null) return null;
  return seam.introAt !== null && seam.introAt < seam.switchAt ? seam.introAt : seam.switchAt;
}

/**
 * What the handover view draws ahead of now on one lane, given who owns it:
 * `planned` is `seamLanesAt` at that instant, `live` the lane's AudioParam
 * now. A number rather than a LaneValues: it runs for every lane at every
 * 2 px of every frame.
 *
 * Only a lane the AI owns follows the plan. A pad held when the seam was
 * scheduled is skipped by `scheduleSeam`, its outro and its own scheduled
 * intro both; let go during the outro it is idle, not the AI's, and drawn
 * from the plan it showed a sweep the stage was never going to play. An
 * intro `startIntroNow` starts later is another matter: it skips only lanes
 * still the hand's at that moment, so a pad let go before it has the intro's
 * ramp played on it, from wherever the pad's own return had got to. That
 * ramp only ever heads to rest, so idle drawn at rest is at most the
 * remainder of a return drawn early. Idle is rest otherwise too, because
 * scheduling turns every idle lane the style drives into the AI's and the
 * plan holds the others at rest. A hand lane stays where the hand has it.
 * The volume lane is never skipped, so it is always the plan.
 */
export function laneAhead(lane: SeamLane, owner: LaneOwner['kind'], planned: LaneValues, live: number): number {
  if (lane === 'volume') return planned.dry;
  if (owner === 'hand') return live;
  if (lane === 'filter') return owner === 'ai' ? planned.cutoffHz : REST_LANES.cutoffHz;
  return owner === 'ai' ? planned.send : REST_LANES.send;
}

/**
 * How long before the switch the changeover has to start: the outro, or the
 * sentence plus its gap if that is longer. A sentence longer than the outro
 * starts over the end of the song, ducked, rather than spilling into the
 * next one.
 */
export function leadMs(plan: SeamPlan | null, speechMs: number | null): number {
  const outro = plan?.outroMs ?? 0;
  const voice = speechMs !== null ? speechMs + VOICE_GAP_MS : 0;
  return Math.max(outro, voice);
}

/** How a transition is named on screen. */
export function styleLabel(style: TransitionStyle | null): string {
  switch (style) {
    case 'fade':
      return 'Fade';
    case 'filter':
      return 'Filter sweep';
    case 'echo':
      return 'Echo out';
    default:
      return 'Straight cut';
  }
}

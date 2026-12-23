import { useEffect, useRef } from 'react';
import { camelotFor } from '../audio/musicalKey';
import type { LaneOwner } from '../dj/mixControls';
import type { MixControls } from '../dj/useMixControls';
import type { DjSession } from '../dj/useDjSession';
import type { DjPick } from '../dj/useDjSuggestions';
import {
  ECHO_SEND_OPEN,
  FILTER_REST_HZ,
  FILTER_SWEPT_HZ,
  INTRO_GAP_S,
  plannedLaneValues,
  REST_LANES,
  switchInMs,
  type LaneValues,
} from '../dj/transitions';
import { formatDuration } from '../shared/format';
import { rgbaOf, type AtWorkSources } from './DjAtWork';
import './DjMix.css';

// ── Time ─────────

/** Seconds of past and future on screen. "Now" sits at PAST_S / WINDOW_S of
 *  the width, 44%: enough past to see a sweep that just happened, enough
 *  future for a filter seam's 9 s outro and its intro. */
const PAST_S = 20;
const FUTURE_S = 25;
const WINDOW_S = PAST_S + FUTURE_S;

/** How often the past is sampled, and how much of it is kept: 20 s. */
const SAMPLE_MS = 100;
const RING_POINTS = 200;
/** Samples further apart than this are not joined. Sampling stops while the
 *  window is hidden or covered, and joining across that would draw a minute
 *  away as a few seconds of something that never happened. */
const GAP_S = 0.25;

/** The same frame cap and idle recheck as DjAtWork's plot. */
const PLOT_FRAME_MS = 33;
const IDLE_RECHECK_MS = 250;

// ── Scales ─────────

/** The loudness axis, shared by the outgoing trace and the incoming song's
 *  level, so the two can be compared by eye. Short-term loudness of a
 *  mastered song sits around -14 to -6; -40 is a quiet intro. */
const LUFS_FLOOR = -40;
const LUFS_CEIL = -5;
/** The echo tail's floor: below it the delay line is ringing out inaudibly. */
const ECHO_FLOOR_DB = -60;
/** The silhouette's range either side of flat. A stored shape is mean-zero
 *  and rarely leaves ±8 dB. */
const SHAPE_RANGE_DB = 12;
/** A length the eye can hold against the lanes. It shows how long 8 beats
 *  are and claims no phase: where the beats fall is not measured. */
const SCALE_BEATS = 8;

// ── Layout, CSS pixels ─────────

const HEAD_PX = 18;
const FOOT_PX = 14;
const LANE_GAP_PX = 3;
/** Future curves are evaluated this far apart. */
const FUTURE_STEP_PX = 2;

// ── Colour ─────────

/** The AI's own colour, as DjAtWork draws its work: whose move it is reads
 *  at a glance against the album accent the hand's moves are drawn in. */
const AI_RGBA = (a: number) => `rgba(73, 214, 255, ${a})`;
const IDLE_RGBA = (a: number) => `rgba(255, 255, 255, ${a * 0.55})`;
const FONT = '-apple-system, system-ui, sans-serif';

// ── The plan, as drawn ─────────

export type SeamInfo = NonNullable<DjSession['seamInfoRef']['current']>;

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
 */
export function seamLanesAt(seam: SeamInfo | null, t: number): LaneValues {
  if (!seam || !seam.plan || seam.switchAt === null) return REST_LANES;
  const { plan, switchAt, introAt } = seam;
  if (t < switchAt) return plannedLaneValues(plan, t - switchAt);
  if (introAt === null || t < introAt) {
    const end = plannedLaneValues(plan, -1e-6);
    return { dry: end.dry, cutoffHz: end.cutoffHz, send: plannedLaneValues(plan, t - switchAt).send };
  }
  return plannedLaneValues(plan, t - introAt + INTRO_GAP_S);
}

// ── History ─────────

interface Ring {
  t: Float64Array;
  cols: Float64Array[];
  head: number;
  size: number;
}

const makeRing = (cols: number): Ring => ({
  t: new Float64Array(RING_POINTS),
  cols: Array.from({ length: cols }, () => new Float64Array(RING_POINTS)),
  head: 0,
  size: 0,
});

function pushRing(r: Ring, t: number, values: readonly number[]): void {
  r.t[r.head] = t;
  for (let c = 0; c < values.length; c++) r.cols[c][r.head] = values[c];
  r.head = (r.head + 1) % RING_POINTS;
  r.size = Math.min(RING_POINTS, r.size + 1);
}

/** Index of the k-th oldest sample. */
const ringAt = (r: Ring, k: number): number => (r.head - r.size + k + RING_POINTS) % RING_POINTS;

// Lane ring columns. Owners are stored per sample so a hand move stays in
// the hand's colour after the lane is handed back.
const C_DRY = 0;
const C_CUTOFF = 1;
const C_SEND = 2;
const C_ECHO_DB = 3;
const C_OWN_VOLUME = 4;
const C_OWN_FILTER = 5;
const C_OWN_ECHO = 6;
const LANE_COLS = 7;

type OwnerKind = LaneOwner['kind'];
const OWNER_CODE: Record<OwnerKind, number> = { idle: 0, ai: 1, hand: 2 };

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const LOG_SWEEP = Math.log(FILTER_SWEPT_HZ / FILTER_REST_HZ);
const cutoffNorm = (hz: number) => clamp01(Math.log(Math.max(FILTER_REST_HZ, hz) / FILTER_REST_HZ) / LOG_SWEEP);
const echoBuf = new Float32Array(256);

/** The clock everything here is drawn against. The stage's, because the
 *  seam's switch and intro are AudioContext seconds; the loudness tap shares
 *  that context, so it stands in when the stage is down. */
function clockOf(s: AtWorkSources): BaseAudioContext | null {
  return s.transitionRef.current?.dry.context ?? s.loudnessTapRef.current?.node.context ?? null;
}

interface Props {
  sources: AtWorkSources;
  seamInfoRef: DjSession['seamInfoRef'];
  /** Who owns each lane. A lane the hand has taken is skipped by the seam,
   *  so drawing the AI's plan on it would show a sweep that is not
   *  scheduled. */
  mix: MixControls;
  progressMs: number;
  durationMs: number;
  playing: boolean;
  /** The playing song. The loudness trace restarts when it changes. */
  trackId: string | null;
  incoming: DjPick | null;
  /** The playing song's tempo, for the scale bar. */
  bpm: number | null;
  /** The pair's fit, 0..1. */
  score: number | null;
}

/**
 * The handover on a time axis, between the decks: the playing song's
 * loudness, what the stage has done to it, what is scheduled for it, and
 * where the next song comes in.
 *
 * Drawn on its own loop straight from refs, like DjAtWork's plot. Props are
 * read through a ref, not effect dependencies: progress re-renders this
 * twice a second, and keying the loop on it would tear the loop and its
 * history down each time. Nothing here eases or pulses, so reduced motion
 * has nothing to stop: every pixel is a reading or the plan.
 */
export function DjHandover(props: Props) {
  const { sources, seamInfoRef, incoming, score, progressMs, durationMs } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = (): void => {
      dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let accent = rgbaOf(ctx, '');
    let bright = rgbaOf(ctx, '');
    let coloursAt = -Infinity;

    const loud = makeRing(1);
    const lanes = makeRing(LANE_COLS);
    let loudTrack: string | null = propsRef.current.trackId;
    // A new AudioContext (the stage rebuilt) starts its clock again near 0,
    // so history stamped on the old one would land far off to the right.
    let clock: BaseAudioContext | null = null;
    let anchor = { progressMs: NaN, durationMs: NaN, at: 0 };
    const syncClock = (c: BaseAudioContext | null): void => {
      if (c === clock) return;
      clock = c;
      loud.size = 0;
      lanes.size = 0;
      anchor = { progressMs: NaN, durationMs: NaN, at: 0 };
    };

    const ownerCodes = (): [number, number, number] => {
      const s = propsRef.current.mix.state;
      return [
        s.seam.kind !== 'none' ? OWNER_CODE.ai : OWNER_CODE.idle,
        OWNER_CODE[s.lanes.filter.kind],
        OWNER_CODE[s.lanes.echo.kind],
      ];
    };

    // ── Sampling ──
    const sample = (): void => {
      if (!sources.activeRef.current) return;
      const c = clockOf(sources);
      syncClock(c);
      if (!c) return;
      const t = c.currentTime;
      const trackId = propsRef.current.trackId;
      if (trackId !== loudTrack) {
        loudTrack = trackId;
        loud.size = 0;
      }
      // -Infinity for the first 3 s after every reset: kept as a break in
      // the line, not a point, or the path would run off to infinity.
      const lufs = sources.loudnessTapRef.current?.meter.shortTermLufs() ?? NaN;
      pushRing(loud, t, [Number.isFinite(lufs) ? lufs : NaN]);
      const n = sources.transitionRef.current;
      if (!n) return;
      n.echoTap.getFloatTimeDomainData(echoBuf);
      let sum = 0;
      for (let i = 0; i < echoBuf.length; i++) sum += echoBuf[i] * echoBuf[i];
      // The stage sits on the uncompensated path: added back, or the tail
      // would read 30 dB low with the macOS slider at half.
      const echoDb = 10 * Math.log10(sum / echoBuf.length + 1e-12) + sources.compensationDbRef.current;
      // AudioParam.value is what the audio thread computed last quantum,
      // automation included: what the stage did, not what was asked of it.
      pushRing(lanes, t, [n.dry.gain.value, n.filter.frequency.value, n.send.gain.value, echoDb, ...ownerCodes()]);
    };
    const sampler = window.setInterval(sample, SAMPLE_MS);

    // ── Drawing ──
    let raf = 0;
    let timer = 0;
    let last = 0;
    let stopped = false;

    const schedule = (): void => {
      if (stopped) return;
      if (sources.activeRef.current) raf = requestAnimationFrame(frame);
      else timer = window.setTimeout(schedule, IDLE_RECHECK_MS);
    };

    const frame = (now: number): void => {
      if (now - last < PLOT_FRAME_MS) {
        schedule();
        return;
      }
      last = now;
      draw(now);
      schedule();
    };

    const ownerColour = (code: number): ((a: number) => string) =>
      code === OWNER_CODE.ai ? AI_RGBA : code === OWNER_CODE.hand ? bright : IDLE_RGBA;

    const draw = (frameNow: number): void => {
      if (w <= 0 || h <= 0) return;
      if (frameNow - coloursAt > 1000) {
        const cs = getComputedStyle(canvas);
        accent = rgbaOf(ctx, cs.getPropertyValue('--accent').trim());
        bright = rgbaOf(ctx, cs.getPropertyValue('--accent-bright').trim());
        coloursAt = frameNow;
      }
      const p = propsRef.current;
      const n = sources.transitionRef.current;
      const c = clockOf(sources);
      syncClock(c);
      const now = c ? c.currentTime : performance.now() / 1000;

      // The switch, on the same clock as everything else. A scheduled seam's
      // own switch when there is one: under Mix now that is seconds away
      // while the song's natural end is minutes off, and drawing the latter
      // would put the line nowhere near the outro drawn ending at it.
      // Otherwise the predicted end, carried between progress ticks by the
      // audio clock rather than the 500 ms re-render.
      if (p.progressMs !== anchor.progressMs || p.durationMs !== anchor.durationMs) {
        anchor = { progressMs: p.progressMs, durationMs: p.durationMs, at: now };
      }
      const seam = n ? seamInfoRef.current : null;
      let switchAt: number | null = null;
      if (seam && seam.switchAt !== null) switchAt = seam.switchAt;
      else if (p.durationMs > 0) {
        const inMs = switchInMs(p.progressMs, p.durationMs);
        switchAt = p.playing ? anchor.at + inMs / 1000 : now + inMs / 1000;
      }

      const pxPerS = w / WINDOW_S;
      const nowX = PAST_S * pxPerS;
      const xOf = (t: number) => nowX + (t - now) * pxPerS;
      const tMin = now - PAST_S - 1;

      const bandTop = HEAD_PX;
      const lanesBot = h - FOOT_PX;
      const bandH = Math.max(16, Math.round((lanesBot - bandTop) * 0.4));
      const bandBot = bandTop + bandH;
      const lanesTop = bandBot + 6;
      const laneH = Math.max(6, (lanesBot - lanesTop - 2 * LANE_GAP_PX) / 3);
      const laneTop = (i: number) => lanesTop + i * (laneH + LANE_GAP_PX);
      const laneY = (i: number, v: number) => laneTop(i) + laneH - 1 - clamp01(v) * (laneH - 2);
      const lufsY = (l: number) => bandBot - clamp01((l - LUFS_FLOOR) / (LUFS_CEIL - LUFS_FLOOR)) * (bandH - 2);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setLineDash([]);
      ctx.textBaseline = 'alphabetic';

      // ── lane wells and names ──
      const LANE_NAMES = ['Volume', 'Filter', 'Echo'];
      ctx.font = `9.5px ${FONT}`;
      ctx.textAlign = 'left';
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
        ctx.fillRect(0, laneTop(i), w, laneH);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
        ctx.fillText(LANE_NAMES[i], 4, laneTop(i) + 10);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, bandBot, w, 1);

      // ── the playing song's loudness, as it was ──
      const g = ctx.createLinearGradient(0, bandTop, 0, bandBot);
      g.addColorStop(0, accent(0.5));
      g.addColorStop(1, accent(0.06));
      const runs: Array<Array<[number, number]>> = [];
      let run: Array<[number, number]> = [];
      let prevT = -Infinity;
      for (let k = 0; k < loud.size; k++) {
        const i = ringAt(loud, k);
        const t = loud.t[i];
        const v = loud.cols[0][i];
        if (t < tMin) continue;
        if (!Number.isFinite(v) || t - prevT > GAP_S) {
          if (run.length > 1) runs.push(run);
          run = [];
        }
        prevT = t;
        if (Number.isFinite(v)) run.push([xOf(t), lufsY(v)]);
      }
      if (run.length > 1) runs.push(run);
      for (const r of runs) {
        ctx.beginPath();
        ctx.moveTo(r[0][0], bandBot);
        for (const [x, y] of r) ctx.lineTo(x, y);
        ctx.lineTo(r[r.length - 1][0], bandBot);
        ctx.closePath();
        ctx.fillStyle = g;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(r[0][0], r[0][1]);
        for (const [x, y] of r) ctx.lineTo(x, y);
        ctx.strokeStyle = bright(0.85);
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      // ── lanes: the past as sampled ──
      const laneValue = [
        (v: number) => v, // dry gain is already 0..1
        cutoffNorm,
        (v: number) => v / ECHO_SEND_OPEN,
      ];
      const valueCols = [C_DRY, C_CUTOFF, C_SEND];
      const ownerCols = [C_OWN_VOLUME, C_OWN_FILTER, C_OWN_ECHO];

      // The echo's measured tail under its send line, so the repeats that
      // ring on after the send closes show as the sound they are.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      prevT = -Infinity;
      let tailOpen = false;
      let tailX = 0;
      const closeTail = () => {
        if (!tailOpen) return;
        ctx.lineTo(tailX, laneY(2, 0));
        ctx.closePath();
        ctx.fill();
        tailOpen = false;
      };
      for (let k = 0; k < lanes.size; k++) {
        const i = ringAt(lanes, k);
        const t = lanes.t[i];
        if (t < tMin) continue;
        if (t - prevT > GAP_S) closeTail();
        prevT = t;
        const x = xOf(t);
        const y = laneY(2, (lanes.cols[C_ECHO_DB][i] - ECHO_FLOOR_DB) / -ECHO_FLOOR_DB);
        if (!tailOpen) {
          ctx.beginPath();
          ctx.moveTo(x, laneY(2, 0));
          tailOpen = true;
        }
        ctx.lineTo(x, y);
        tailX = x;
      }
      closeTail();

      ctx.lineWidth = 1.5;
      for (let lane = 0; lane < 3; lane++) {
        let open = false;
        let owner = -1;
        prevT = -Infinity;
        for (let k = 0; k < lanes.size; k++) {
          const i = ringAt(lanes, k);
          const t = lanes.t[i];
          if (t < tMin) continue;
          const x = xOf(t);
          const y = laneY(lane, laneValue[lane](lanes.cols[valueCols[lane]][i]));
          const o = lanes.cols[ownerCols[lane]][i];
          if (open && t - prevT > GAP_S) {
            ctx.stroke();
            open = false;
          }
          prevT = t;
          if (!open) {
            ctx.beginPath();
            ctx.strokeStyle = ownerColour(o)(0.95);
            ctx.moveTo(x, y);
            open = true;
            owner = o;
          } else if (o !== owner) {
            // Joined to the new owner's first point, so a handover between
            // owners reads as one line changing colour, not a gap.
            ctx.lineTo(x, y);
            ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = ownerColour(o)(0.95);
            ctx.moveTo(x, y);
            owner = o;
          } else {
            ctx.lineTo(x, y);
          }
        }
        if (open) ctx.stroke();
      }

      // ── lanes: the future as scheduled ──
      // Only with a stage: without one nothing is scheduled on anything.
      if (n) {
        const s = p.mix.state;
        const owners: OwnerKind[] = [s.seam.kind !== 'none' ? 'ai' : 'idle', s.lanes.filter.kind, s.lanes.echo.kind];
        // A lane the hand holds is skipped by the seam and held by the hand,
        // so it stays where it is now rather than following the AI's plan.
        const held = [NaN, n.filter.frequency.value, n.send.gain.value];
        ctx.setLineDash([3, 3]);
        for (let lane = 0; lane < 3; lane++) {
          ctx.beginPath();
          ctx.strokeStyle = ownerColour(OWNER_CODE[owners[lane]])(0.75);
          let first = true;
          for (let x = nowX; x <= w + FUTURE_STEP_PX; x += FUTURE_STEP_PX) {
            const t = now + (x - nowX) / pxPerS;
            let v: number;
            if (owners[lane] === 'hand') v = held[lane];
            else {
              const lv = seamLanesAt(seam, t);
              v = lane === 0 ? lv.dry : lane === 1 ? lv.cutoffHz : lv.send;
            }
            const y = laneY(lane, laneValue[lane](v));
            if (first) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            first = false;
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // ── now ──
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillRect(Math.round(nowX), bandTop, 1, lanesBot - bandTop);

      // ── the switch ──
      const sx = switchAt !== null ? xOf(switchAt) : null;
      const switchShown = sx !== null && sx >= 0 && sx <= w;
      if (switchShown) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.fillRect(Math.round(sx) - 0.5, 2, 1.5, lanesBot - 2);
      }

      // ── the incoming song ──
      if (p.incoming) {
        const lufs = p.incoming.profile.lufs;
        // Its measured level, from where it comes in to the edge. Nothing
        // when the switch is past the window: the song is not on screen yet.
        if (lufs !== null && sx !== null && sx <= w) {
          const x0 = Math.max(nowX, sx);
          const y = lufsY(lufs);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
          ctx.fillRect(x0, y, w - x0, bandBot - y);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
          ctx.fillRect(x0, Math.round(y) - 0.75, w - x0, 1.5);
        }
      } else {
        ctx.font = `12px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.fillText('No pick yet', (nowX + w) / 2, bandTop + bandH / 2 + 4);
      }

      // ── fit, top corner ──
      ctx.textAlign = 'right';
      ctx.font = `700 15px ${FONT}`;
      const fitText = p.score !== null ? `${Math.round(p.score * 100)}` : '\u2014';
      ctx.fillStyle = bright(0.95);
      ctx.fillText(fitText, w - 1, 14);
      const fitW = ctx.measureText(fitText).width;
      ctx.font = `600 9px ${FONT}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText('FIT', w - fitW - 5, 13);
      const headRight = w - fitW - 5 - ctx.measureText('FIT').width - 10;

      if (p.incoming) drawIncoming(p.incoming, sx, nowX, headRight);

      // ── foot: a switch off the edge, the scale bar, now, the switch ──
      // Placed in that order and each only where it clears the ones before
      // it: in a 320 px column "8 beats" and "switch" landed on each other.
      ctx.font = `9.5px ${FONT}`;
      ctx.textBaseline = 'alphabetic';
      const footY = h - 3;
      const taken: Array<[number, number]> = [];
      const label = (text: string, x: number, align: CanvasTextAlign, alpha: number): void => {
        const tw = ctx.measureText(text).width;
        const x0 = align === 'left' ? x : align === 'right' ? x - tw : x - tw / 2;
        const lo = Math.max(0, Math.min(w - tw, x0));
        const hi = lo + tw;
        if (taken.some(([a, b]) => lo < b + 6 && hi > a - 6)) return;
        taken.push([lo, hi]);
        ctx.textAlign = 'left';
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.fillText(text, lo, footY);
      };
      if (switchAt !== null && sx !== null && sx > w) {
        label(`switch in ${formatDuration((switchAt - now) * 1000)} \u2192`, w - 1, 'right', 0.75);
      }
      if (p.bpm !== null && p.bpm > 0 && Number.isFinite(p.bpm)) {
        const len = ((SCALE_BEATS * 60) / p.bpm) * pxPerS;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.fillRect(1, footY - 4, len, 1);
        ctx.fillRect(1, footY - 7, 1, 7);
        ctx.fillRect(1 + len - 1, footY - 7, 1, 7);
        taken.push([0, len]);
        label(`${SCALE_BEATS} beats`, len + 6, 'left', 0.5);
      }
      label('now', nowX, 'center', 0.45);
      if (switchShown && sx !== null) label('switch', sx, 'center', 0.75);
    };

    /** Key, tempo, level and tone of the next song, in the head strip right
     *  of the switch. Anything never measured is drawn hollow, as the decks'
     *  KeyChip is, so a gap in what the app has heard reads as a gap. */
    const drawIncoming = (pick: DjPick, sx: number | null, nowX: number, headRight: number): void => {
      const prof = pick.profile;
      const key = prof.key;
      const camelot =
        key !== null && Number.isInteger(key) && key >= 0 && key < 24 ? camelotFor(key % 12, key >= 12 ? 'minor' : 'major') : null;
      const bpmText = prof.bpm !== null ? `${Math.round(prof.bpm)} BPM` : '\u2014 BPM';
      const lufsText = prof.lufs !== null ? `${Math.round(prof.lufs)} LUFS` : '\u2014 LUFS';
      const shapeKnown = prof.seconds > 0 && prof.shape10.length === 10;

      ctx.font = `600 10px ${FONT}`;
      const CHIP_R = 7.5;
      const GAP = 7;
      const BAR_W = 2;
      const BAR_STEP = 3;
      const shapeW = 10 * BAR_STEP - 1;
      const bpmW = ctx.measureText(bpmText).width;
      const lufsW = ctx.measureText(lufsText).width;
      // Dropped right to left when the strip is narrow: the level is on the
      // axis below anyway, the key and tempo are not.
      const space = headRight - (nowX + 4);
      let parts = CHIP_R * 2 + GAP + bpmW + GAP + shapeW + GAP + lufsW;
      let showLufs = true;
      let showShape = true;
      if (parts > space) {
        showLufs = false;
        parts -= GAP + lufsW;
      }
      if (parts > space) {
        showShape = false;
        parts -= GAP + shapeW;
      }
      const want = sx !== null && sx <= headRight ? Math.max(nowX, sx) + 6 : headRight - parts;
      let x = Math.max(nowX + 4, Math.min(want, headRight - parts));
      const cy = 9;

      // key chip
      ctx.beginPath();
      ctx.arc(x + CHIP_R, cy, CHIP_R, 0, Math.PI * 2);
      if (camelot) {
        ctx.fillStyle = accent(0.18);
        ctx.fill();
        ctx.strokeStyle = accent(0.6);
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.setLineDash([2, 2]);
      }
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `600 ${camelot && camelot.length > 2 ? 7.5 : 8.5}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = camelot ? bright(1) : 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(camelot ?? '\u00b7', x + CHIP_R, cy + 3);
      x += CHIP_R * 2 + GAP;

      const text = (s: string, width: number, known: boolean) => {
        ctx.font = `600 10px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.fillStyle = known ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.38)';
        ctx.fillText(s, x, cy + 3.5);
        if (!known) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(x - 3, cy - 6.5, width + 6, 13);
          ctx.setLineDash([]);
        }
        x += width + GAP;
      };
      text(bpmText, bpmW, prof.bpm !== null);

      if (showShape) {
        const top = cy - 6;
        const H = 12;
        if (shapeKnown) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
          for (let b = 0; b < 10; b++) {
            const f = Math.max(0.12, clamp01(0.5 + prof.shape10[b] / (2 * SHAPE_RANGE_DB)));
            ctx.fillRect(x + b * BAR_STEP, top + H - f * H, BAR_W, f * H);
          }
        } else {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(x, top, shapeW, H);
          ctx.setLineDash([]);
        }
        x += shapeW + GAP;
      }
      if (showLufs) text(lufsText, lufsW, prof.lufs !== null);
    };

    schedule();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.clearInterval(sampler);
      ro.disconnect();
    };
  }, [sources, seamInfoRef]);

  // Read by a screen reader in place of the canvas. Changes with the second,
  // as progress re-renders, never per frame.
  const fit = score !== null ? Math.round(score * 100) : null;
  const seamOn = seamInfoRef.current?.switchAt != null;
  const switchIn = durationMs > 0 ? switchInMs(progressMs, durationMs) : null;
  const label = !incoming
    ? 'Handover: no pick yet'
    : `Handover to ${incoming.track.name}${fit !== null ? `, fit ${fit}` : ''}${
        seamOn ? ', handing over now' : switchIn !== null && switchIn > 0 ? `, switch in ${formatDuration(switchIn)}` : ''
      }`;

  return (
    <div className="dj-handover-view">
      <canvas ref={canvasRef} className="dj-handover-canvas" role="img" aria-label={label} />
    </div>
  );
}

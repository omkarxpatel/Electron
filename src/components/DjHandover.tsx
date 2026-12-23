import { useEffect, useRef } from 'react';
import { camelotFor } from '../audio/musicalKey';
import type { LaneOwner } from '../dj/mixControls';
import type { MixControls } from '../dj/useMixControls';
import type { DjSession } from '../dj/useDjSession';
import type { DjPick } from '../dj/useDjSuggestions';
import {
  drawnSwitchAt,
  ECHO_SEND_OPEN,
  FILTER_REST_HZ,
  FILTER_SWEPT_HZ,
  laneAhead,
  seamLanesAt,
  switchInMs,
  type SeamLane,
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
const LANE_FONT = `9.5px ${FONT}`;
const FOOT_FONT = `9.5px ${FONT}`;
const NO_PICK_FONT = `12px ${FONT}`;
const FIT_FONT = `700 15px ${FONT}`;
const FIT_LABEL_FONT = `600 9px ${FONT}`;
const HEAD_FONT = `600 10px ${FONT}`;
const CHIP_FONT = `600 8.5px ${FONT}`;
const CHIP_FONT_SMALL = `600 7.5px ${FONT}`;
const FOOT_STRONG = 'rgba(255, 255, 255, 0.75)';
const FOOT_SCALE = 'rgba(255, 255, 255, 0.5)';
const FOOT_NOW = 'rgba(255, 255, 255, 0.45)';
const SCALE_TEXT = `${SCALE_BEATS} beats`;
const NO_DASH: number[] = [];
const AHEAD_DASH = [3, 3];
const HOLLOW_DASH = [2, 2];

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

function pushRing(r: Ring, t: number, values: ArrayLike<number>): void {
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

/** The three lanes, top to bottom: name, which seam lane, how a value maps
 *  to 0..1 of the lane's height, and its ring columns. */
const LANE_NAMES = ['Volume', 'Filter', 'Echo'] as const;
const LANE_KEYS: readonly SeamLane[] = ['volume', 'filter', 'echo'];
const LANE_NORM: ReadonlyArray<(v: number) => number> = [
  (v) => v, // dry gain is already 0..1
  cutoffNorm,
  (v) => v / ECHO_SEND_OPEN,
];
const VALUE_COLS = [C_DRY, C_CUTOFF, C_SEND] as const;
const OWNER_COLS = [C_OWN_VOLUME, C_OWN_FILTER, C_OWN_ECHO] as const;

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

    // One row of each ring, reused for every sample.
    const loudRow = new Float64Array(1);
    const laneRow = new Float64Array(LANE_COLS);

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
      loudRow[0] = Number.isFinite(lufs) ? lufs : NaN;
      pushRing(loud, t, loudRow);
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
      const ms = propsRef.current.mix.state;
      laneRow[C_DRY] = n.dry.gain.value;
      laneRow[C_CUTOFF] = n.filter.frequency.value;
      laneRow[C_SEND] = n.send.gain.value;
      laneRow[C_ECHO_DB] = echoDb;
      laneRow[C_OWN_VOLUME] = ms.seam.kind !== 'none' ? OWNER_CODE.ai : OWNER_CODE.idle;
      laneRow[C_OWN_FILTER] = OWNER_CODE[ms.lanes.filter.kind];
      laneRow[C_OWN_ECHO] = OWNER_CODE[ms.lanes.echo.kind];
      pushRing(lanes, t, laneRow);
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

    // ── Made once, used every frame ──
    // The loop runs at up to 30 fps and builds nothing per point, and
    // nothing per frame it can avoid: the open app already spends about
    // 5 ms of main thread a frame that nobody has accounted for. Geometry is
    // set at the top of each draw and read by these helpers, rather than the
    // helpers being made afresh each frame around it.
    let fNow = 0;
    let fNowX = 0;
    let fPxPerS = 1;
    let fLanesTop = 0;
    let fLaneH = 6;
    let fBandBot = 0;
    let fBandH = 16;
    const xOf = (t: number): number => fNowX + (t - fNow) * fPxPerS;
    const laneTop = (i: number): number => fLanesTop + i * (fLaneH + LANE_GAP_PX);
    const laneY = (i: number, v: number): number => laneTop(i) + fLaneH - 1 - clamp01(v) * (fLaneH - 2);
    const lufsY = (l: number): number =>
      fBandBot - clamp01((l - LUFS_FLOOR) / (LUFS_CEIL - LUFS_FLOOR)) * (fBandH - 2);

    // Styles that change only with the album accent, rebuilt with it.
    const pastStroke = ['', '', '']; // by owner code
    const aheadStroke = ['', '', ''];
    let loudStroke = '';
    let fitFill = '';
    let chipFill = '';
    let chipStroke = '';
    let chipText = '';
    let loudFill: CanvasGradient | null = null;
    let loudFillTop = NaN;
    let loudFillBot = NaN;
    const refreshColours = (): void => {
      const cs = getComputedStyle(canvas);
      accent = rgbaOf(ctx, cs.getPropertyValue('--accent').trim());
      bright = rgbaOf(ctx, cs.getPropertyValue('--accent-bright').trim());
      pastStroke[OWNER_CODE.idle] = IDLE_RGBA(0.95);
      pastStroke[OWNER_CODE.ai] = AI_RGBA(0.95);
      pastStroke[OWNER_CODE.hand] = bright(0.95);
      aheadStroke[OWNER_CODE.idle] = IDLE_RGBA(0.75);
      aheadStroke[OWNER_CODE.ai] = AI_RGBA(0.75);
      aheadStroke[OWNER_CODE.hand] = bright(0.75);
      loudStroke = bright(0.85);
      fitFill = bright(0.95);
      chipFill = accent(0.18);
      chipStroke = accent(0.6);
      chipText = bright(1);
      loudFill = null;
    };

    // measureText returns a new TextMetrics on every call, so widths are
    // kept, one cache per font.
    const footWidths = new Map<string, number>();
    const fitWidths = new Map<string, number>();
    const widthIn = (cache: Map<string, number>, text: string): number => {
      let v = cache.get(text);
      if (v === undefined) {
        if (cache.size >= 64) cache.clear();
        v = ctx.measureText(text).width;
        cache.set(text, v);
      }
      return v;
    };
    let fitFor: number | null | undefined;
    let fitText = '';
    let fitLabelW = NaN;
    let switchSecs = NaN;
    let switchText = '';

    // The lanes ahead, one y per FUTURE_STEP_PX, filled in a single pass so
    // the plan is worked out once per step for all three lanes.
    const aheadY = [new Float32Array(0), new Float32Array(0), new Float32Array(0)];
    const aheadOwner: OwnerKind[] = ['idle', 'idle', 'idle'];
    const aheadLive = new Float64Array(3);

    /** One run of joined loudness samples, ring positions [from, to),
     *  filled and then stroked straight off the ring. */
    const drawLoudRun = (from: number, to: number): void => {
      if (to - from < 2 || !loudFill) return;
      ctx.beginPath();
      ctx.moveTo(xOf(loud.t[ringAt(loud, from)]), fBandBot);
      for (let k = from; k < to; k++) {
        const i = ringAt(loud, k);
        ctx.lineTo(xOf(loud.t[i]), lufsY(loud.cols[0][i]));
      }
      ctx.lineTo(xOf(loud.t[ringAt(loud, to - 1)]), fBandBot);
      ctx.closePath();
      ctx.fillStyle = loudFill;
      ctx.fill();
      ctx.beginPath();
      for (let k = from; k < to; k++) {
        const i = ringAt(loud, k);
        if (k === from) ctx.moveTo(xOf(loud.t[i]), lufsY(loud.cols[0][i]));
        else ctx.lineTo(xOf(loud.t[i]), lufsY(loud.cols[0][i]));
      }
      ctx.strokeStyle = loudStroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    };

    let tailOpen = false;
    let tailX = 0;
    const closeTail = (): void => {
      if (!tailOpen) return;
      ctx.lineTo(tailX, laneY(2, 0));
      ctx.closePath();
      ctx.fill();
      tailOpen = false;
    };

    // The foot's labels placed so far this frame, as lo, hi pairs.
    const taken = new Float64Array(12);
    let takenN = 0;
    const footLabel = (text: string, x: number, align: CanvasTextAlign, style: string, footY: number): void => {
      const tw = widthIn(footWidths, text);
      const x0 = align === 'left' ? x : align === 'right' ? x - tw : x - tw / 2;
      const lo = Math.max(0, Math.min(w - tw, x0));
      const hi = lo + tw;
      for (let j = 0; j < takenN; j += 2) if (lo < taken[j + 1] + 6 && hi > taken[j] - 6) return;
      if (takenN < taken.length) {
        taken[takenN++] = lo;
        taken[takenN++] = hi;
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = style;
      ctx.fillText(text, lo, footY);
    };

    const draw = (frameNow: number): void => {
      if (w <= 0 || h <= 0) return;
      if (frameNow - coloursAt > 1000) {
        refreshColours();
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
      let switchAt: number | null = seam ? drawnSwitchAt(seam) : null;
      if (switchAt === null && p.durationMs > 0) {
        const inMs = switchInMs(p.progressMs, p.durationMs);
        switchAt = p.playing ? anchor.at + inMs / 1000 : now + inMs / 1000;
      }

      const pxPerS = w / WINDOW_S;
      const nowX = PAST_S * pxPerS;
      const tMin = now - PAST_S - 1;

      const bandTop = HEAD_PX;
      const lanesBot = h - FOOT_PX;
      const bandH = Math.max(16, Math.round((lanesBot - bandTop) * 0.4));
      const bandBot = bandTop + bandH;
      fNow = now;
      fNowX = nowX;
      fPxPerS = pxPerS;
      fBandBot = bandBot;
      fBandH = bandH;
      fLanesTop = bandBot + 6;
      fLaneH = Math.max(6, (lanesBot - fLanesTop - 2 * LANE_GAP_PX) / 3);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setLineDash(NO_DASH);
      ctx.textBaseline = 'alphabetic';

      // ── lane wells and names ──
      ctx.font = LANE_FONT;
      ctx.textAlign = 'left';
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
        ctx.fillRect(0, laneTop(i), w, fLaneH);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
        ctx.fillText(LANE_NAMES[i], 4, laneTop(i) + 10);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, bandBot, w, 1);

      // ── the playing song's loudness, as it was ──
      if (!loudFill || loudFillTop !== bandTop || loudFillBot !== bandBot) {
        loudFill = ctx.createLinearGradient(0, bandTop, 0, bandBot);
        loudFill.addColorStop(0, accent(0.5));
        loudFill.addColorStop(1, accent(0.06));
        loudFillTop = bandTop;
        loudFillBot = bandBot;
      }
      let runFrom = -1;
      let prevT = -Infinity;
      for (let k = 0; k < loud.size; k++) {
        const i = ringAt(loud, k);
        const t = loud.t[i];
        const v = loud.cols[0][i];
        if (t < tMin) continue;
        if (!Number.isFinite(v) || t - prevT > GAP_S) {
          if (runFrom >= 0) drawLoudRun(runFrom, k);
          runFrom = -1;
        }
        prevT = t;
        if (Number.isFinite(v) && runFrom < 0) runFrom = k;
      }
      if (runFrom >= 0) drawLoudRun(runFrom, loud.size);

      // ── lanes: the past as sampled ──
      // The echo's measured tail under its send line, so the repeats that
      // ring on after the send closes show as the sound they are.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      prevT = -Infinity;
      tailOpen = false;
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
          const y = laneY(lane, LANE_NORM[lane](lanes.cols[VALUE_COLS[lane]][i]));
          const o = lanes.cols[OWNER_COLS[lane]][i];
          if (open && t - prevT > GAP_S) {
            ctx.stroke();
            open = false;
          }
          prevT = t;
          if (!open) {
            ctx.beginPath();
            ctx.strokeStyle = pastStroke[o];
            ctx.moveTo(x, y);
            open = true;
            owner = o;
          } else if (o !== owner) {
            // Joined to the new owner's first point, so a handover between
            // owners reads as one line changing colour, not a gap.
            ctx.lineTo(x, y);
            ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = pastStroke[o];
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
      // Each lane follows the plan only while the AI owns it (laneAhead): a
      // lane the hand holds stays where it is now, and a pad lane the seam
      // skipped and the hand has since let go is at rest, not the AI's.
      if (n) {
        const s = p.mix.state;
        aheadOwner[0] = s.seam.kind !== 'none' ? 'ai' : 'idle';
        aheadOwner[1] = s.lanes.filter.kind;
        aheadOwner[2] = s.lanes.echo.kind;
        aheadLive[1] = n.filter.frequency.value;
        aheadLive[2] = n.send.gain.value;
        const cap = Math.ceil(w / FUTURE_STEP_PX) + 3;
        if (aheadY[0].length < cap) for (let lane = 0; lane < 3; lane++) aheadY[lane] = new Float32Array(cap * 2);
        let steps = 0;
        for (let x = nowX; x <= w + FUTURE_STEP_PX && steps < aheadY[0].length; x += FUTURE_STEP_PX) {
          const lv = seamLanesAt(seam, now + (x - nowX) / pxPerS);
          for (let lane = 0; lane < 3; lane++) {
            const v = laneAhead(LANE_KEYS[lane], aheadOwner[lane], lv, aheadLive[lane]);
            aheadY[lane][steps] = laneY(lane, LANE_NORM[lane](v));
          }
          steps++;
        }
        ctx.setLineDash(AHEAD_DASH);
        for (let lane = 0; lane < 3; lane++) {
          const ys = aheadY[lane];
          ctx.beginPath();
          ctx.strokeStyle = aheadStroke[OWNER_CODE[aheadOwner[lane]]];
          for (let j = 0; j < steps; j++) {
            if (j === 0) ctx.moveTo(nowX, ys[0]);
            else ctx.lineTo(nowX + j * FUTURE_STEP_PX, ys[j]);
          }
          ctx.stroke();
        }
        ctx.setLineDash(NO_DASH);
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
        ctx.font = NO_PICK_FONT;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.fillText('No pick yet', (nowX + w) / 2, bandTop + bandH / 2 + 4);
      }

      // ── fit, top corner ──
      ctx.textAlign = 'right';
      ctx.font = FIT_FONT;
      if (p.score !== fitFor) {
        fitFor = p.score;
        fitText = p.score !== null ? `${Math.round(p.score * 100)}` : '\u2014';
      }
      ctx.fillStyle = fitFill;
      ctx.fillText(fitText, w - 1, 14);
      const fitW = widthIn(fitWidths, fitText);
      ctx.font = FIT_LABEL_FONT;
      if (Number.isNaN(fitLabelW)) fitLabelW = ctx.measureText('FIT').width;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText('FIT', w - fitW - 5, 13);
      const headRight = w - fitW - 5 - fitLabelW - 10;

      if (p.incoming) drawIncoming(p.incoming, sx, nowX, headRight);

      // ── foot: a switch off the edge, the scale bar, now, the switch ──
      // Placed in that order and each only where it clears the ones before
      // it: in a 320 px column "8 beats" and "switch" landed on each other.
      ctx.font = FOOT_FONT;
      ctx.textBaseline = 'alphabetic';
      const footY = h - 3;
      takenN = 0;
      if (switchAt !== null && sx !== null && sx > w) {
        const secs = Math.max(0, Math.floor(switchAt - now));
        if (secs !== switchSecs) {
          switchSecs = secs;
          switchText = `switch in ${formatDuration(secs * 1000)} \u2192`;
        }
        footLabel(switchText, w - 1, 'right', FOOT_STRONG, footY);
      }
      if (p.bpm !== null && p.bpm > 0 && Number.isFinite(p.bpm)) {
        const len = ((SCALE_BEATS * 60) / p.bpm) * pxPerS;
        ctx.fillStyle = FOOT_SCALE;
        ctx.fillRect(1, footY - 4, len, 1);
        ctx.fillRect(1, footY - 7, 1, 7);
        ctx.fillRect(1 + len - 1, footY - 7, 1, 7);
        taken[takenN++] = 0;
        taken[takenN++] = len;
        footLabel(SCALE_TEXT, len + 6, 'left', FOOT_SCALE, footY);
      }
      footLabel('now', nowX, 'center', FOOT_NOW, footY);
      if (switchShown && sx !== null) footLabel('switch', sx, 'center', FOOT_STRONG, footY);
    };

    // The incoming song's facts as text, kept until the pick changes.
    let incFor: DjPick | null = null;
    let incCamelot: string | null = null;
    let incBpmText = '';
    let incLufsText = '';
    let incBpmW = 0;
    let incLufsW = 0;
    const CHIP_R = 7.5;
    const GAP = 7;
    const BAR_W = 2;
    const BAR_STEP = 3;
    const SHAPE_W = 10 * BAR_STEP - 1;

    /** One fact in the head strip, from `x`; returns where the next starts. */
    const headFact = (text: string, width: number, known: boolean, x: number, cy: number): number => {
      ctx.font = HEAD_FONT;
      ctx.textAlign = 'left';
      ctx.fillStyle = known ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.38)';
      ctx.fillText(text, x, cy + 3.5);
      if (!known) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.setLineDash(HOLLOW_DASH);
        ctx.strokeRect(x - 3, cy - 6.5, width + 6, 13);
        ctx.setLineDash(NO_DASH);
      }
      return x + width + GAP;
    };

    /** Key, tempo, level and tone of the next song, in the head strip right
     *  of the switch. Anything never measured is drawn hollow, as the decks'
     *  KeyChip is, so a gap in what the app has heard reads as a gap. */
    const drawIncoming = (pick: DjPick, sx: number | null, nowX: number, headRight: number): void => {
      const prof = pick.profile;
      if (pick !== incFor) {
        incFor = pick;
        const key = prof.key;
        incCamelot =
          key !== null && Number.isInteger(key) && key >= 0 && key < 24 ? camelotFor(key % 12, key >= 12 ? 'minor' : 'major') : null;
        incBpmText = prof.bpm !== null ? `${Math.round(prof.bpm)} BPM` : '\u2014 BPM';
        incLufsText = prof.lufs !== null ? `${Math.round(prof.lufs)} LUFS` : '\u2014 LUFS';
        ctx.font = HEAD_FONT;
        incBpmW = ctx.measureText(incBpmText).width;
        incLufsW = ctx.measureText(incLufsText).width;
      }
      const camelot = incCamelot;
      const shapeKnown = prof.seconds > 0 && prof.shape10.length === 10;

      // Dropped right to left when the strip is narrow: the level is on the
      // axis below anyway, the key and tempo are not.
      const space = headRight - (nowX + 4);
      let parts = CHIP_R * 2 + GAP + incBpmW + GAP + SHAPE_W + GAP + incLufsW;
      let showLufs = true;
      let showShape = true;
      if (parts > space) {
        showLufs = false;
        parts -= GAP + incLufsW;
      }
      if (parts > space) {
        showShape = false;
        parts -= GAP + SHAPE_W;
      }
      const want = sx !== null && sx <= headRight ? Math.max(nowX, sx) + 6 : headRight - parts;
      let x = Math.max(nowX + 4, Math.min(want, headRight - parts));
      const cy = 9;

      // key chip
      ctx.beginPath();
      ctx.arc(x + CHIP_R, cy, CHIP_R, 0, Math.PI * 2);
      if (camelot) {
        ctx.fillStyle = chipFill;
        ctx.fill();
        ctx.strokeStyle = chipStroke;
        ctx.setLineDash(NO_DASH);
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.setLineDash(HOLLOW_DASH);
      }
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash(NO_DASH);
      ctx.font = camelot && camelot.length > 2 ? CHIP_FONT_SMALL : CHIP_FONT;
      ctx.textAlign = 'center';
      ctx.fillStyle = camelot ? chipText : 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(camelot ?? '\u00b7', x + CHIP_R, cy + 3);
      x += CHIP_R * 2 + GAP;

      x = headFact(incBpmText, incBpmW, prof.bpm !== null, x, cy);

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
          ctx.setLineDash(HOLLOW_DASH);
          ctx.strokeRect(x, top, SHAPE_W, H);
          ctx.setLineDash(NO_DASH);
        }
        x += SHAPE_W + GAP;
      }
      if (showLufs) headFact(incLufsText, incLufsW, prof.lufs !== null, x, cy);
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
  // as progress re-renders, never per frame. "Handing over now" only once the
  // outro is audible: an AI seam is scheduled up to 10 s before that, and
  // saying so from then announced a handover nobody could hear yet. Until
  // then the time is the seam's own switch when one is scheduled, on the
  // stage's clock as the canvas draws it, not the song's natural end.
  const fit = score !== null ? Math.round(score * 100) : null;
  const seam = seamInfoRef.current;
  const seamSwitchAt = seam ? drawnSwitchAt(seam) : null;
  const clockNow = clockOf(sources)?.currentTime ?? null;
  let when = '';
  if (seam && seam.switchAt !== null && seamSwitchAt !== null && clockNow !== null) {
    const outroS = (seam.plan?.outroMs ?? 0) / 1000;
    when =
      clockNow >= seam.switchAt - outroS || clockNow >= seamSwitchAt
        ? ', handing over now'
        : `, switch in ${formatDuration((seamSwitchAt - clockNow) * 1000)}`;
  } else if (durationMs > 0) {
    const switchIn = switchInMs(progressMs, durationMs);
    if (switchIn > 0) when = `, switch in ${formatDuration(switchIn)}`;
  }
  const label = !incoming
    ? 'Handover: no pick yet'
    : `Handover to ${incoming.track.name}${fit !== null ? `, fit ${fit}` : ''}${when}`;

  return (
    <div className="dj-handover-view">
      <canvas ref={canvasRef} className="dj-handover-canvas" role="img" aria-label={label} />
    </div>
  );
}

import { useEffect, useMemo, useRef } from 'react';
import { camelotFor } from '../audio/musicalKey';
import { wheelStepsBetween, type HarmonicRelation } from '../audio/mixCompatibility';
import type { DjPick } from '../dj/useDjSuggestions';
import {
  parseCamelot,
  relationAlpha,
  wheelAngleRad,
  wheelPath,
  wheelPulseLevel,
  type WheelPos,
} from '../dj/wheel';
import { rgbaOf, type AtWorkSources } from './DjAtWork';
import './DjMix.css';

// ── Timing ─────────

/** The same frame cap and idle recheck as DjAtWork's plot. */
const PLOT_FRAME_MS = 33;
const IDLE_RECHECK_MS = 250;
/** How often the onset envelope is read. envelope() copies the whole ring
 *  (~1300 floats) on every call, so at the frame cap it would allocate 30
 *  arrays a second for a pulse that only moves when an onset lands. */
const PULSE_READ_MS = 100;
/** Per frame, how much of the last pulse is kept. A read every 100 ms would
 *  otherwise step the halo; this lets it fall away between reads. */
const PULSE_DECAY = 0.82;

// ── Geometry ─────────

/** Position 0..11 are the A ring (inner), 12..23 the B ring (outer). */
const POSITIONS = 24;
const INNER_FRAC = 0.5;
const OUTER_FRAC = 0.78;
const LABEL_FRAC = 0.95;
/** Below this radius the numbers would be unreadable specks. */
const LABELS_MIN_RADIUS_PX = 70;
const DOT_FRAC = 0.082;
const HIT_MIN_PX = 9;
const MAX_COUNT = 9;

const NO_DASH: number[] = [];
const PATH_DASH = [3, 3];
const COUNT_TEXT = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '9+'];
const NUMBER_TEXT = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

const idxOf = (p: WheelPos): number => p.num - 1 + (p.letter === 'B' ? 12 : 0);

/** The stored key code (0..23) at each wheel position, so a position can be
 *  asked "how far round are you from the playing key" through the scorer's
 *  own `wheelStepsBetween` rather than a second copy of that maths. */
const CODE_AT: number[] = (() => {
  const out = new Array<number>(POSITIONS).fill(0);
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const minor of [false, true]) {
      const p = parseCamelot(camelotFor(tonic, minor ? 'minor' : 'major'));
      if (p) out[idxOf(p)] = tonic + (minor ? 12 : 0);
    }
  }
  return out;
})();

/** Wheel position of a stored key code, or -1 when it was never measured. */
function idxOfCode(code: number | null): number {
  if (code === null || !Number.isInteger(code) || code < 0 || code >= 24) return -1;
  const p = parseCamelot(camelotFor(code % 12, code >= 12 ? 'minor' : 'major'));
  return p ? idxOf(p) : -1;
}

const relationOf = (pick: DjPick): HarmonicRelation =>
  pick.result.known.harmonic ? pick.result.harmonic.relation : 'unknown';

// ── Model ─────────

/** Songs that share a key, drawn as one dot. Hover and click go to `target`:
 *  the best-ranked runner in the stack, or the pick when it stands alone. */
interface Stack {
  idx: number;
  target: DjPick;
  ids: string[];
  count: number;
  alpha: number;
}

interface WheelModel {
  nowIdx: number;
  pickIdx: number;
  /** Position indices from the playing key to the pick; empty for none. */
  pathIdx: number[];
  /** 0 none, 1 neighbour, 2 relative, per position. */
  shade: Uint8Array;
  stacks: Stack[];
  unmeasured: number;
}

function buildModel(nowKey: number | null, pick: DjPick | null, runners: DjPick[]): WheelModel {
  const nowIdx = idxOfCode(nowKey);
  const pickIdx = pick ? idxOfCode(pick.profile.key) : -1;

  const shade = new Uint8Array(POSITIONS);
  if (nowKey !== null && nowIdx >= 0) {
    const nowLetterB = nowIdx >= 12;
    for (let i = 0; i < POSITIONS; i++) {
      const steps = Math.abs(wheelStepsBetween(nowKey, CODE_AT[i]));
      const sameRing = i >= 12 === nowLetterB;
      if (sameRing && steps === 1) shade[i] = 1;
      else if (!sameRing && steps === 0) shade[i] = 2;
    }
  }

  // Walked in the playing key's own letter then crossed last, as wheelPath
  // says, so a relative pick is one hop across rings.
  const pathIdx: number[] = [];
  if (nowIdx >= 0 && pickIdx >= 0 && nowKey !== null && pick) {
    const from = parseCamelot(camelotFor(nowKey % 12, nowKey >= 12 ? 'minor' : 'major'));
    const to = parseCamelot(camelotFor(pick.profile.key! % 12, pick.profile.key! >= 12 ? 'minor' : 'major'));
    if (from && to) for (const p of wheelPath(from, to)) pathIdx.push(idxOf(p));
  }

  const at: (Stack | null)[] = new Array<Stack | null>(POSITIONS).fill(null);
  const stacks: Stack[] = [];
  let unmeasured = 0;
  const place = (p: DjPick, isPick: boolean): void => {
    const idx = idxOfCode(p.profile.key);
    if (idx < 0) {
      unmeasured++;
      return;
    }
    let s = at[idx];
    if (!s) {
      s = { idx, target: p, ids: [], count: 0, alpha: relationAlpha(relationOf(p)) };
      at[idx] = s;
      stacks.push(s);
    } else if (isPick === false && s.target === pick) {
      // A runner on the pick's key outranks the pick as the click target: the
      // pick is already chosen, so a click on this dot is about the runner.
      s.target = p;
      s.alpha = relationAlpha(relationOf(p));
    }
    s.ids.push(p.track.id);
    s.count++;
  };
  if (pick) place(pick, true);
  for (const r of runners) place(r, false);

  return { nowIdx, pickIdx, pathIdx, shade, stacks, unmeasured };
}

// ── Component ─────────

export interface DjKeyWheelProps {
  /** The playing song's stored key code, 0..23, or null when not measured. */
  nowKey: number | null;
  pick: DjPick | null;
  runners: DjPick[];
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onChoose: (pick: DjPick) => void;
  /** Per pick, not a flag: the row's button is disabled for some picks and
   *  not others (one already queued, one pending). */
  canChoose: (pick: DjPick) => boolean;
  sources: AtWorkSources;
}

/**
 * The Camelot wheel: the playing key, the pick and how it is reached, and the
 * runners-up as dots. A canvas on its own loop, like the plots beside it.
 *
 * Props are held in a ref and the effect depends on `sources` alone: hover,
 * the pick and the runners change on most renders, and tearing the loop down
 * for each would restart it on every mouse move. No shadowBlur.
 */
export function DjKeyWheel(props: DjKeyWheelProps) {
  const { nowKey, pick, runners, sources } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const model = useMemo(() => buildModel(nowKey, pick, runners), [nowKey, pick, runners]);
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    // ── size ──
    let w = 0;
    let h = 0;
    let dpr = 1;
    let cx = 0;
    let cy = 0;
    let radius = 0;
    let dotR = 0;
    // Built on resize, not per stacked dot per frame.
    let countFont = '';
    const px = new Float32Array(POSITIONS);
    const py = new Float32Array(POSITIONS);
    const lx = new Float32Array(12);
    const ly = new Float32Array(12);
    const resize = (): void => {
      dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      radius = Math.max(0, Math.min(w, h) / 2 - 2);
      cx = w / 2;
      // Top of the box when it is taller than the wheel: the box takes the
      // rows' height, and a wheel floating in the middle of that sits half a
      // screen from its own header.
      cy = Math.min(h / 2, radius + 2);
      dotR = radius * DOT_FRAC;
      countFont = `bold ${Math.max(8, Math.round(dotR * 1.4))}px -apple-system, system-ui, sans-serif`;
      for (let i = 0; i < POSITIONS; i++) {
        const a = wheelAngleRad((i % 12) + 1);
        const r = radius * (i >= 12 ? OUTER_FRAC : INNER_FRAC);
        px[i] = cx + Math.cos(a) * r;
        py[i] = cy + Math.sin(a) * r;
      }
      for (let n = 1; n <= 12; n++) {
        const a = wheelAngleRad(n);
        lx[n - 1] = cx + Math.cos(a) * radius * LABEL_FRAC;
        ly[n - 1] = cy + Math.sin(a) * radius * LABEL_FRAC;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    // Reduced motion: data still updates; the pulse and its decay stop.
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionQuery.matches;
    const onMotion = (e: MediaQueryListEvent): void => {
      reduced = e.matches;
    };
    motionQuery.addEventListener('change', onMotion);

    // ── colours, rebuilt now and then because the accent follows the art ──
    let accent = rgbaOf(ctx, '');
    let bright = rgbaOf(ctx, '');
    let coloursAt = -Infinity;
    let neighbourFill = '';
    let relativeFill = '';
    let playingFill = '';
    let pickStroke = '';
    let pathStroke = '';
    const stackAlphas = new Map<number, string>();
    const refreshColours = (): void => {
      const cs = getComputedStyle(canvas);
      accent = rgbaOf(ctx, cs.getPropertyValue('--accent').trim());
      bright = rgbaOf(ctx, cs.getPropertyValue('--accent-bright').trim());
      neighbourFill = accent(0.16);
      relativeFill = accent(0.26);
      playingFill = bright(1);
      pickStroke = bright(1);
      pathStroke = bright(0.55);
      stackAlphas.clear();
    };
    /** One fill string per distinct alpha, so a frame builds none. */
    const fillFor = (alpha: number): string => {
      const k = Math.round(alpha * 100);
      let s = stackAlphas.get(k);
      if (s === undefined) {
        s = accent(k / 100);
        stackAlphas.set(k, s);
      }
      return s;
    };
    const haloFor = (level: number): string => {
      const k = Math.round(level * 20);
      let s = stackAlphas.get(1000 + k);
      if (s === undefined) {
        s = bright(0.15 + (k / 20) * 0.6);
        stackAlphas.set(1000 + k, s);
      }
      return s;
    };

    // ── pulse ──
    let pulseReadAt = -Infinity;
    let pulse = 0;
    let pulseShown = 0;

    // ── draw ──
    const draw = (now: number): void => {
      if (w <= 0 || h <= 0 || radius < 8) return;
      if (now - coloursAt > 1000) {
        refreshColours();
        coloursAt = now;
      }
      const p = propsRef.current;
      const m = modelRef.current;

      if (reduced) {
        pulse = 0;
        pulseShown = 0;
      } else {
        if (now - pulseReadAt >= PULSE_READ_MS) {
          pulseReadAt = now;
          const level = wheelPulseLevel(sources.onsetTapRef.current?.envelope() ?? null);
          pulse = level ?? 0;
        }
        pulseShown = Math.max(pulse, pulseShown * PULSE_DECAY);
        // The cached read stays until the next read, so let it fall too.
        pulse *= PULSE_DECAY;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // ── numbers ──
      if (radius >= LABELS_MIN_RADIUS_PX) {
        ctx.font = '9px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        for (let n = 1; n <= 12; n++) ctx.fillText(NUMBER_TEXT[n], lx[n - 1], ly[n - 1]);
      }

      // ── the two rings, faint, so the dots read as a wheel ──
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * INNER_FRAC, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, radius * OUTER_FRAC, 0, Math.PI * 2);
      ctx.stroke();

      // ── positions: shaded around the playing key, small dots elsewhere ──
      for (let i = 0; i < POSITIONS; i++) {
        const s = m.shade[i];
        if (s === 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
          ctx.beginPath();
          ctx.arc(px[i], py[i], dotR * 0.3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = s === 2 ? relativeFill : neighbourFill;
          ctx.beginPath();
          ctx.arc(px[i], py[i], dotR * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ── the way round to the pick ──
      const path = m.pathIdx;
      if (path.length > 1) {
        ctx.strokeStyle = pathStroke;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(PATH_DASH);
        ctx.beginPath();
        ctx.moveTo(px[path[0]], py[path[0]]);
        for (let i = 1; i < path.length; i++) ctx.lineTo(px[path[i]], py[path[i]]);
        ctx.stroke();
        ctx.setLineDash(NO_DASH);
      }

      // ── the playing key: lit, and pulsing on the onset envelope ──
      if (m.nowIdx >= 0) {
        const x = px[m.nowIdx];
        const y = py[m.nowIdx];
        if (pulseShown > 0.02) {
          ctx.fillStyle = haloFor(pulseShown);
          ctx.beginPath();
          ctx.arc(x, y, dotR * (1.3 + pulseShown * 0.9), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = playingFill;
        ctx.beginPath();
        ctx.arc(x, y, dotR * 1.05, 0, Math.PI * 2);
        ctx.fill();
      }

      // ── runners-up (and the pick's own position): dots, counted when stacked ──
      const hovered = p.hoveredId;
      const stacks = m.stacks;
      for (let k = 0; k < stacks.length; k++) {
        const s = stacks[k];
        const x = px[s.idx];
        const y = py[s.idx];
        ctx.fillStyle = fillFor(s.alpha);
        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
        ctx.fill();
        if (s.count > 1) {
          ctx.font = countFont;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#fff';
          ctx.fillText(COUNT_TEXT[Math.min(s.count, MAX_COUNT + 1)], x, y + 0.5);
        }
        if (hovered !== null) {
          let on = false;
          for (let j = 0; j < s.ids.length; j++) if (s.ids[j] === hovered) on = true;
          if (on) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(x, y, dotR + 2.5, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // ── the pick: a ring on top, so a runner on its key stays visible under it ──
      if (m.pickIdx >= 0) {
        ctx.strokeStyle = pickStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px[m.pickIdx], py[m.pickIdx], dotR * 1.65, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    // ── loop, the same shape as DjAtWork's plot ──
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

    // ── pointer: hit-tested in CSS pixels, not canvas pixels ──
    let hoverId: string | null = null;
    const hit = (clientX: number, clientY: number): Stack | null => {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const reach = Math.max(HIT_MIN_PX, dotR * 1.6);
      const stacks = modelRef.current.stacks;
      let best: Stack | null = null;
      let bestD = reach * reach;
      for (let k = 0; k < stacks.length; k++) {
        const dx = px[stacks[k].idx] - x;
        const dy = py[stacks[k].idx] - y;
        const d = dx * dx + dy * dy;
        if (d <= bestD) {
          bestD = d;
          best = stacks[k];
        }
      }
      return best;
    };
    const setHover = (id: string | null): void => {
      if (id === hoverId) return;
      hoverId = id;
      propsRef.current.onHover(id);
    };
    const onMove = (e: PointerEvent): void => {
      const s = hit(e.clientX, e.clientY);
      setHover(s ? s.target.track.id : null);
      const choosable = !!s && propsRef.current.canChoose(s.target);
      const cursor = choosable ? 'pointer' : '';
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
      const title = s
        ? `${s.target.track.name}${s.count > 1 ? ` and ${s.count - 1} more in this key` : ''}`
        : '';
      if (canvas.title !== title) canvas.title = title;
    };
    const onLeave = (): void => {
      setHover(null);
      canvas.style.cursor = '';
      canvas.title = '';
    };
    const onClick = (e: MouseEvent): void => {
      const s = hit(e.clientX, e.clientY);
      if (s && propsRef.current.canChoose(s.target)) propsRef.current.onChoose(s.target);
    };
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('click', onClick);

    schedule();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      ro.disconnect();
      motionQuery.removeEventListener('change', onMotion);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('click', onClick);
    };
  }, [sources]);

  return (
    <div className="dj-wheel">
      <div className="dj-wheel-box">
        {/* The rows' buttons are the keyboard and screen-reader path. */}
        <canvas ref={canvasRef} className="dj-wheel-canvas" aria-hidden />
      </div>
      {model.unmeasured > 0 && (
        <span className="dj-wheel-caption">
          {model.unmeasured} {model.unmeasured === 1 ? 'song' : 'songs'} not measured
        </span>
      )}
    </div>
  );
}

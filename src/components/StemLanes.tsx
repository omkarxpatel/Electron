import { useEffect, useRef } from 'react';
import { laneValue, levelFraction, type EnvelopeRing } from '../audio/stemEnvelopes';
import { ENVELOPE_INTERVAL_MS, STEM_DISPLAY_ORDER, STEM_ORDER, type StemMix } from '../audio/stemsTiming';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { PART_COLOURS } from './stemColours';

/**
 * What the separation model found for each part over the last 30 s, before
 * any gain: the rows' controls change what is heard, never what is drawn here.
 * A part that is muted, or not soloed while another is, is drawn dim.
 */

const WINDOW_S = 30;
const POINTS = (WINDOW_S * 1000) / ENVELOPE_INTERVAL_MS;
// Axis ticks, in seconds before now. The newest 5 s are not labelled: the
// pill already says how far behind live the sound is.
const AXIS_TICKS_S = [30, 25, 20, 15, 10, 5];
// A muted or not-soloed part stays visible, so it can be un-muted by sight.
const DIMMED_ALPHA = 0.35;

interface Props {
  envelopes: EnvelopeRing;
  mix: StemMix;
  /** False once nobody can see the window: no frame is scheduled. */
  active: boolean;
  /** What the macOS slider took off the capture, in dB, to add back to readings. */
  compensationDb: number;
}

export function StemLanes({ envelopes, mix, active, compensationDb }: Props) {
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const drawActive = active && budgetActive;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Row boxes in canvas device pixels, read from the real rows at layout time.
  const rowsRef = useRef<Array<{ top: number; height: number }>>([]);
  // Bumped by every layout. Setting canvas.width clears the bitmap even at the
  // same size, so a frame after any layout must draw, whatever else changed.
  const layoutCountRef = useRef(0);
  const mixRef = useRef(mix);
  mixRef.current = mix;
  const compensationDbRef = useRef(compensationDb);
  compensationDbRef.current = compensationDb;
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;

  // Size to the box at device-pixel resolution, and re-read where the rows
  // are. The lanes must sit level with each row's own controls, and the pitch
  // is the screen's (--stems-row-h plus the grid gap), not a number of ours.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const layout = (): void => {
      const dpr = window.devicePixelRatio || 1;
      const box = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(box.width * dpr));
      canvas.height = Math.max(1, Math.round(box.height * dpr));
      const rows = canvas.closest('.stems-body')?.querySelectorAll('.stems-row');
      const rects = rows ? Array.from(rows, (el) => el.getBoundingClientRect()) : [];
      rowsRef.current = STEM_DISPLAY_ORDER.map((_, row) => {
        // Without rows to follow, share the box out evenly.
        const r = rects[row];
        return r
          ? { top: (r.top - box.top) * dpr, height: r.height * dpr }
          : { top: (row * canvas.height) / 4, height: canvas.height / 4 };
      });
      layoutCountRef.current += 1;
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    const body = canvas.closest('.stems-body');
    if (body) observer.observe(body);
    return () => observer.disconnect();
  }, []);

  // The player mutates the ring in place and nothing re-renders when it does,
  // so the lanes are drawn from a frame loop. Inactive: no frame is scheduled.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!drawActive || !canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    let rafId = 0;
    let lastTick = 0;
    // What the last frame was drawn from. The lanes are drawn by age, and the
    // ring only moves when an envelope post lands, 20 times a second, so at
    // 120 Hz five frames in six repainted the same pixels. The colours are
    // PART_COLOURS, fixed. Reset with the effect, so the first frame after
    // mount or re-activation always draws.
    let drawnHead = -1;
    let drawnCount = -1;
    let drawnMix: StemMix | null = null;
    let drawnLayout = -1;
    let drawnDpr = 0;
    let drawnCompensationDb = NaN;
    // One column buffer for every row and frame, reallocated only when the
    // canvas changes width.
    let top = new Float32Array(0);
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      lastTick = now;
      const mix = mixRef.current;
      const dpr = window.devicePixelRatio || 1;
      const compensationDb = compensationDbRef.current;
      // A slider move changes no ring point, so it needs its own place in the
      // key or the lanes would keep the old scale until the next envelope.
      if (
        envelopes.head === drawnHead && envelopes.count === drawnCount && mix === drawnMix
        && layoutCountRef.current === drawnLayout && dpr === drawnDpr
        && compensationDb === drawnCompensationDb
      ) return;
      drawnHead = envelopes.head;
      drawnCount = envelopes.count;
      drawnMix = mix;
      drawnLayout = layoutCountRef.current;
      drawnDpr = dpr;
      drawnCompensationDb = compensationDb;
      if (top.length !== canvas.width) top = new Float32Array(canvas.width);
      drawLanes(g, canvas.width, canvas.height, rowsRef.current, envelopes, mix, compensationDb, top);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [drawActive, envelopes]);

  return (
    <>
      <canvas className="stems-canvas" ref={canvasRef} aria-hidden />
      <div className="stems-axis" aria-hidden>
        {AXIS_TICKS_S.map((s) => (
          <span key={s} style={{ left: `${((WINDOW_S - s) / WINDOW_S) * 100}%` }}>
            {`\u2212${s} s`}
          </span>
        ))}
      </div>
    </>
  );
}

function drawLanes(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  rows: ReadonlyArray<{ top: number; height: number }>,
  envelopes: EnvelopeRing,
  mix: StemMix,
  compensationDb: number,
  /** width long, overwritten for each row. */
  top: Float32Array,
): void {
  g.clearRect(0, 0, width, height);
  const dpr = window.devicePixelRatio || 1;

  g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  g.lineWidth = Math.max(1, Math.round(dpr));
  g.beginPath();
  for (const s of AXIS_TICKS_S) {
    const x = Math.round(((WINDOW_S - s) / WINDOW_S) * width) + 0.5;
    g.moveTo(x, 0);
    g.lineTo(x, height);
  }
  g.stroke();

  const anySolo = STEM_ORDER.some((s) => mix[s].solo);
  STEM_DISPLAY_ORDER.forEach((name, row) => {
    const box = rows[row];
    if (!box) return;
    // The ring is in STEM_ORDER and the rows are not.
    const stem = STEM_ORDER.indexOf(name);
    const heard = !mix[name].mute && (!anySolo || mix[name].solo);
    const mid = box.top + box.height / 2;
    const reach = box.height / 2 - 3 * dpr;

    g.globalAlpha = heard ? 1 : DIMMED_ALPHA;
    g.fillStyle = PART_COLOURS[name];
    g.strokeStyle = PART_COLOURS[name];
    // One column per device pixel, each the loudest of the points it spans.
    for (let x = 0; x < width; x++) {
      const from = Math.floor(((width - 1 - x) / width) * POINTS);
      const to = Math.max(from + 1, Math.floor(((width - x) / width) * POINTS));
      let peak = 0;
      for (let age = from; age < to; age++) peak = Math.max(peak, laneValue(envelopes, stem, age));
      top[x] = levelFraction(peak, compensationDb) * reach;
    }
    g.beginPath();
    g.moveTo(0, mid);
    for (let x = 0; x < width; x++) g.lineTo(x, mid - top[x]);
    for (let x = width - 1; x >= 0; x--) g.lineTo(x, mid + top[x]);
    g.closePath();
    g.fill();
    g.lineWidth = Math.max(1, Math.round(dpr));
    g.globalAlpha *= 0.5;
    g.beginPath();
    g.moveTo(0, mid);
    g.lineTo(width, mid);
    g.stroke();
  });
  g.globalAlpha = 1;
}

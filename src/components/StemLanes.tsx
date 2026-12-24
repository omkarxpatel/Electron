import { useEffect, useRef } from 'react';
import { laneValue, type EnvelopeRing } from '../audio/stemEnvelopes';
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
// Envelope peaks are drawn on a dB scale this deep. Linear made a quiet part
// a hairline beside a loud one.
const LANE_FLOOR_DB = -48;

interface Props {
  envelopes: EnvelopeRing;
  mix: StemMix;
  /** False once nobody can see the window: no frame is scheduled. */
  active: boolean;
}

export function StemLanes({ envelopes, mix, active }: Props) {
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const drawActive = active && budgetActive;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Row boxes in canvas device pixels, read from the real rows at layout time.
  const rowsRef = useRef<Array<{ top: number; height: number }>>([]);
  const mixRef = useRef(mix);
  mixRef.current = mix;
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
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      lastTick = now;
      drawLanes(g, canvas.width, canvas.height, rowsRef.current, envelopes, mixRef.current);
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
    const top = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const from = Math.floor(((width - 1 - x) / width) * POINTS);
      const to = Math.max(from + 1, Math.floor(((width - x) / width) * POINTS));
      let peak = 0;
      for (let age = from; age < to; age++) peak = Math.max(peak, laneValue(envelopes, stem, age));
      const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
      top[x] = Math.min(1, Math.max(0, 1 - db / LANE_FLOOR_DB)) * reach;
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

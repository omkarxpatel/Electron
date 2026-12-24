import { useEffect, useRef } from 'react';
import {
  connectSpectrumTaps,
  createSpectrumAnalysers,
  disconnectSpectrumTaps,
} from '../audio/stemSpectrumTaps';
import type { StemsPlayer } from '../audio/stemsPlayer';
import { STEM_ORDER, effectiveGains, type StemMix } from '../audio/stemsTiming';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { PART_COLOURS } from './stemColours';

/**
 * What is heard, part by part: each part's spectrum scaled by the gain it is
 * actually played at, as filled layers on the EQ graph's log axis. The lanes
 * show what the model found; this shows what the sliders left of it.
 */

const MIN_HZ = 20;
const MAX_HZ = 20000;
const GRID_HZ = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
// A layer under this after gain draws nothing, outline included. A muted part
// is at gain 0, so it is -Infinity and falls out the same way.
const SILENT_DBFS = -90;
// The vertical span: the silence floor to a little under full scale.
const TOP_DBFS = -10;
const AXIS_PAD_PX = 16;

interface Props {
  player: StemsPlayer | null;
  mix: StemMix;
  /** False once nobody can see the window: no frame is scheduled. */
  active: boolean;
  /** What the macOS slider took off the capture, in dB, to add back to readings. */
  compensationDb: number;
}

interface Taps {
  ctx: BaseAudioContext;
  analysers: AnalyserNode[];
  bins: Array<Float32Array<ArrayBuffer>>;
}

export function StemSpectrum({ player, mix, active, compensationDb }: Props) {
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const drawActive = active && budgetActive;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tapsRef = useRef<Taps | null>(null);
  // The player the analysers are on now, null while there is none.
  const connectedRef = useRef<StemsPlayer | null>(null);
  const gainsRef = useRef(effectiveGains(mix).gains);
  gainsRef.current = effectiveGains(mix).gains;
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;
  const compensationDbRef = useRef(compensationDb);
  compensationDbRef.current = compensationDb;

  // A graph rebuild makes a new player, and the old node goes with its
  // analysers still hanging off it. Take them off the old one, guarded as it
  // may be disposed already, and hang them on the new. One set per context.
  useEffect(() => {
    if (!player) return;
    const ctx = player.node.context;
    let taps = tapsRef.current;
    if (!taps || taps.ctx !== ctx) {
      const analysers = createSpectrumAnalysers(ctx);
      taps = { ctx, analysers, bins: analysers.map((a) => new Float32Array(a.frequencyBinCount)) };
      tapsRef.current = taps;
    }
    const node = player.node;
    const analysers = taps.analysers;
    connectSpectrumTaps(node, analysers);
    connectedRef.current = player;
    return () => {
      disconnectSpectrumTaps(node, analysers);
      if (connectedRef.current === player) connectedRef.current = null;
    };
  }, [player]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const layout = (): void => {
      const dpr = window.devicePixelRatio || 1;
      const box = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(box.width * dpr));
      canvas.height = Math.max(1, Math.round(box.height * dpr));
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // The analysers fill on their own, and nothing re-renders as they do: draw
  // from a frame loop. Inactive: no frame is scheduled.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!drawActive || !canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    let rafId = 0;
    let lastTick = 0;
    // One column buffer for every layer and frame, reallocated only when the
    // canvas changes width. The spectrum moves every frame, so unlike the
    // lanes there is no frame to skip.
    let ys = new Float32Array(0);
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      lastTick = now;
      if (ys.length !== canvas.width) ys = new Float32Array(canvas.width);
      const taps = connectedRef.current ? tapsRef.current : null;
      drawSpectrum(g, canvas.width, canvas.height, taps, gainsRef.current, compensationDbRef.current, ys);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [drawActive]);

  return <canvas className="stems-canvas" ref={canvasRef} aria-hidden />;
}

const xOfHz = (hz: number, width: number): number => (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * width;
const hzOfX = (x: number, width: number): number => MIN_HZ * (MAX_HZ / MIN_HZ) ** (x / width);
/** A level's height on the plot, from the silence floor up to TOP_DBFS. */
const yOfDb = (db: number, plotH: number, dpr: number): number => {
  const t = Math.min(1, Math.max(0, (db - SILENT_DBFS) / (TOP_DBFS - SILENT_DBFS)));
  return plotH - t * (plotH - 4 * dpr);
};

function drawSpectrum(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  taps: Taps | null,
  gains: readonly number[],
  compensationDb: number,
  /** width long, overwritten for each layer. */
  ys: Float32Array,
): void {
  g.clearRect(0, 0, width, height);
  const dpr = window.devicePixelRatio || 1;
  const pad = AXIS_PAD_PX * dpr;
  const plotH = height - pad;

  g.lineWidth = Math.max(1, Math.round(dpr));
  g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  g.fillStyle = 'rgba(255, 255, 255, 0.4)';
  g.font = `${10 * dpr}px system-ui, sans-serif`;
  g.textBaseline = 'bottom';
  g.beginPath();
  for (const hz of GRID_HZ) {
    const x = Math.round(xOfHz(hz, width)) + 0.5;
    g.moveTo(x, 0);
    g.lineTo(x, plotH);
  }
  g.stroke();
  for (const hz of GRID_HZ) {
    const x = xOfHz(hz, width);
    const label = hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
    g.textAlign = hz === MIN_HZ ? 'left' : hz === MAX_HZ ? 'right' : 'center';
    g.fillText(label, x, height - 2 * dpr);
  }
  if (!taps) return;

  const sampleRate = taps.ctx.sampleRate;
  const binHz = sampleRate / taps.analysers[0].fftSize;
  const nyquistBin = taps.analysers[0].frequencyBinCount - 1;
  // Drawn bottom of the pile first, so the part that is loudest low down does
  // not hide the rest.
  for (const name of ['other', 'bass', 'drums', 'vocals'] as const) {
    const stem = STEM_ORDER.indexOf(name);
    const gain = gains[stem];
    if (!(gain > 0)) continue;
    const gainDb = 20 * Math.log10(gain);
    const bins = taps.bins[stem];
    taps.analysers[stem].getFloatFrequencyData(bins);

    // Each column takes the loudest bin it spans; narrower than a bin, it
    // reads the bin it falls in.
    let peak = -Infinity;
    for (let x = 0; x < width; x++) {
      const lo = Math.min(nyquistBin, Math.floor(hzOfX(x, width) / binHz));
      const hi = Math.min(nyquistBin, Math.max(lo, Math.ceil(hzOfX(x + 1, width) / binHz) - 1));
      let db = -Infinity;
      for (let b = lo; b <= hi; b++) if (bins[b] > db) db = bins[b];
      // The analyser sits before the gain, so what is heard is its reading plus it.
      // The capture was turned down by the Mac's slider before it got here:
      // without the offset every layer sits that far low.
      db += gainDb + compensationDb;
      if (db > peak) peak = db;
      ys[x] = db;
    }
    if (!(peak >= SILENT_DBFS)) continue;

    g.beginPath();
    g.moveTo(0, plotH);
    for (let x = 0; x < width; x++) g.lineTo(x, yOfDb(ys[x], plotH, dpr));
    g.lineTo(width, plotH);
    g.closePath();
    g.globalAlpha = 0.3;
    g.fillStyle = PART_COLOURS[name];
    g.fill();
    g.globalAlpha = 1;
    // The outline lifts off the floor with the layer. Run along it, a part's
    // line would lie over the baseline of every part drawn before it.
    g.beginPath();
    let inLine = false;
    for (let x = 0; x < width; x++) {
      if (!(ys[x] > SILENT_DBFS)) {
        inLine = false;
      } else if (inLine) {
        g.lineTo(x, yOfDb(ys[x], plotH, dpr));
      } else {
        g.moveTo(x, yOfDb(ys[x], plotH, dpr));
        inLine = true;
      }
    }
    g.strokeStyle = PART_COLOURS[name];
    g.lineWidth = Math.max(1, Math.round(1.5 * dpr));
    g.stroke();
  }
}

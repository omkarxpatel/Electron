import { useEffect, useRef } from 'react';
import type { ResolvedSettings, WaveformStyle } from '../../state/settings';
import type { Palette } from '../../visualizers/palettes';

// ── Style previews ────────────────────────────────────────────────────────

/**
 * A still of each style, drawn by the visualizer's own drawFrame from a
 * synthetic couple of seconds of music, in the palette and knobs of the
 * visualizer being edited.
 *
 * Up to 1.7.0 the tiles were CSS-gradient sketches, and in the app they drew
 * nothing at all: every tile was an empty dark box, so a style could only be
 * judged by picking it. A render of the real code cannot drift from what the
 * style looks like the way a sketch did.
 *
 * A still, never a loop. Fourteen more animating canvases behind the sheet
 * would cost as much as the visualizer itself. The frames that build the
 * still are simulated back to back, 15-80 ms a tile on the main thread
 * (Particles is the dear one), so tiles take turns with a frame's gap between
 * them, and draw only while the sheet is open: it stays mounted while closed,
 * and every album-tint change would otherwise redraw all fourteen unseen.
 */

type DrawModule = typeof import('../../visualizers/worker/draw');

/** Loaded on first use: draw.ts is ~4000 lines the main bundle otherwise has
 *  no use for (the visualizer runs it in its worker). */
let drawModule: Promise<DrawModule> | null = null;
function loadDraw(): Promise<DrawModule> {
  drawModule ??= import('../../visualizers/worker/draw');
  return drawModule;
}

// One tile at a time, a frame apart, in the order they were asked for. A
// timer rather than requestAnimationFrame: rAF is throttled in windows that
// are not on screen, which held the last tiles back for seconds. A job
// returns false when it was cancelled before its turn, and costs no frame:
// a settings change cancels a whole page of tiles at once, and spending a
// frame on each dead one held the live ones back by fourteen frames.
const queue: (() => boolean)[] = [];
let pumping = false;
function enqueue(job: () => boolean): void {
  queue.push(job);
  if (pumping) return;
  pumping = true;
  window.setTimeout(pump, TILE_GAP_MS);
}
function pump(): void {
  while (queue.length > 0 && !queue.shift()!()) {
    // cancelled; try the next
  }
  if (queue.length > 0) window.setTimeout(pump, TILE_GAP_MS);
  else pumping = false;
}

/** 0.8 s at 60 Hz: enough for the styles that build up (Scope's phosphor,
 *  particles, ripples on the beat) to show their shape. */
const SIM_FRAMES = 48;
const FRAME_MS = 1000 / 60;
const SAMPLE_RATE = 48000;
/** Matches the analysers in useAudioEngine: 2048-point mono, 1024 per side. */
const FFT_SIZE = 2048;
const SIDE_FFT_SIZE = 1024;
/** Sliders drag at about 60 Hz; redraw once they settle. */
const SETTLE_MS = 150;
/** Room for a frame between two tiles. */
const TILE_GAP_MS = 16;

export function StylePreview({
  style,
  settings,
  palette,
  active,
}: {
  /** Whether the sheet is open. Nothing draws while it is closed. */
  active: boolean;
  style: WaveformStyle;
  settings: ResolvedSettings;
  palette: Palette | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // resolveFor() builds a new object every render, so redraw on what it
  // holds rather than on its identity.
  const key = JSON.stringify(settings) + JSON.stringify(palette);
  const latest = useRef({ settings, palette });
  latest.current = { settings, palette };
  /** What the canvas last drew, so reopening the sheet costs nothing. */
  const painted = useRef<string | null>(null);

  useEffect(() => {
    const want = style + key;
    if (!active || painted.current === want) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadDraw().then((draw) => {
        if (cancelled) return;
        enqueue(() => {
          const canvas = ref.current;
          if (cancelled || !canvas) return false;
          const { settings: s, palette: p } = latest.current;
          // Not marked painted if the canvas had no size yet, so the next
          // change or reopen tries again rather than leaving it blank.
          if (paint(canvas, draw, { ...s, waveformStyle: style }, p)) painted.current = want;
          return true;
        });
      });
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [style, key, active]);

  return <canvas ref={ref} className="st-tile-canvas" />;
}

function paint(
  canvas: HTMLCanvasElement,
  draw: DrawModule,
  settings: ResolvedSettings,
  palette: Palette | null,
): boolean {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW === 0 || cssH === 0) return false;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Drawn at the tile's own size, not as a strip shrunk to fit. Shrinking
  // the strip's 110 px into the tile thinned Silk's, Scope's and Bloom's fine
  // strands below a device pixel, and those three tiles came out empty.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const state = draw.createDrawState();
  const audio = createSynth();
  try {
    for (let i = 0; i < SIM_FRAMES; i++) {
      audio.step(i);
      // drawFrame times motion off the wall clock; back-to-back calls would
      // read as 0.1 frames each and nothing would have moved.
      state.lastDrawTimeMs = performance.now() - FRAME_MS;
      draw.drawFrame(
        ctx, cssW, cssH, audio.time, audio.freq, SAMPLE_RATE,
        settings, state, palette, audio.timeL, audio.timeR,
      );
    }
  } catch (err) {
    // A tile that fails to draw stays blank; the picker still works.
    console.warn('style preview failed', settings.waveformStyle, err);
  }
  return true;
}

// ── Synthetic music ───────────────────────────────────────────────────────

/** Deterministic, so a tile looks the same every time it is drawn. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Byte frames shaped like an AnalyserNode's for a record: a falling spectrum
 * with a kick every half second and a snare between, and a waveform built
 * from the same parts. Left and right differ in phase and harmony so the
 * stereo styles draw a figure rather than a diagonal line.
 */
function createSynth() {
  const freq = new Uint8Array(FFT_SIZE / 2);
  const time = new Uint8Array(FFT_SIZE);
  const timeL = new Uint8Array(SIDE_FFT_SIZE);
  const timeR = new Uint8Array(SIDE_FFT_SIZE);
  const rand = mulberry32(7);
  const texture = Float32Array.from({ length: freq.length }, () => rand() * 2 - 1);
  const binHz = SAMPLE_RATE / FFT_SIZE;
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(128 + 127 * v)));

  const step = (frame: number) => {
    const beat = frame % 30;
    const kick = Math.exp(-beat / 5);
    const snare = beat >= 15 ? Math.exp(-(beat - 15) / 4) : 0;
    for (let b = 0; b < freq.length; b++) {
      const hz = (b + 0.5) * binHz;
      let v = 224 - 17 * Math.log2(hz / 40 + 1);
      v += texture[b] * 14 + Math.sin(frame * 0.09 + b * 0.21) * 10;
      if (hz < 160) v += 26 * kick;
      if (hz > 1200 && hz < 6000) v += 20 * snare;
      freq[b] = Math.max(0, Math.min(255, Math.round(v)));
    }
    const t0 = frame * FRAME_MS / 1000;
    for (let n = 0; n < time.length; n++) {
      const t = t0 + n / SAMPLE_RATE;
      const v =
        0.4 * kick * Math.sin(2 * Math.PI * 55 * t) +
        0.22 * Math.sin(2 * Math.PI * 220 * t) +
        0.12 * Math.sin(2 * Math.PI * 330 * t + 0.6) +
        0.06 * Math.sin(2 * Math.PI * 1250 * t) +
        0.05 * snare * (rand() * 2 - 1);
      time[n] = toByte(v);
    }
    for (let n = 0; n < SIDE_FFT_SIZE; n++) {
      const t = t0 + n / SAMPLE_RATE;
      timeL[n] = toByte(0.45 * Math.sin(2 * Math.PI * 220 * t) + 0.18 * Math.sin(2 * Math.PI * 330 * t));
      timeR[n] = toByte(0.42 * Math.sin(2 * Math.PI * 220 * t + 1.1) + 0.2 * Math.sin(2 * Math.PI * 440 * t));
    }
  };

  return { freq, time, timeL, timeR, step };
}

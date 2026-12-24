import { useEffect, useRef } from 'react';
import {
  STAGE_BANDS_PER_OCTAVE,
  STAGE_FFT_SIZE,
  STAGE_HI_HZ,
  STAGE_LO_HZ,
  createStageBands,
  measureStageBands,
  stageBandCentresHz,
  stageBandEdgeHz,
  stageBandEdges,
  summarizeStagePart,
  type StageBands,
} from '../audio/stemStage';
import { connectStageTaps, createStageTaps, disconnectStageTaps, type StageTaps } from '../audio/stemStageTaps';
import type { StemsPlayer } from '../audio/stemsPlayer';
import { STEM_ORDER, effectiveGains, type StemMix, type StemName } from '../audio/stemsTiming';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { PART_COLOURS, PART_LABELS } from './stemColours';

/**
 * Where each part sits: across is pan, hard left to hard right, and up is
 * frequency on a log scale. Every band of every heard part draws dots at its
 * measured pan, scattered across by how unrelated its two channels are, more
 * and brighter the louder it is. The spectrum beside it says how loud each
 * part is at each frequency; this says where in the stereo field it is.
 */

const LO_LOG2 = Math.log2(STAGE_LO_HZ);
const HI_LOG2 = Math.log2(STAGE_HI_HZ);
const GRID_PANS = [-1, -0.5, 0, 0.5, 1];
const GRID_HZ = [100, 1000, 10000];
const GRID_LABELS = ['100 Hz', '1 kHz', '10 kHz'];
// The plot's margins. The bottom one is the spectrum's AXIS_PAD_PX, so the
// two boxes' axis labels sit on one line across the panel.
const PAD_LEFT_PX = 44;
const PAD_RIGHT_PX = 12;
const PAD_TOP_PX = 10;
const PAD_BOTTOM_PX = 16;
const AXIS_FONT_PX = 10;
// The stage draws at most this often, under any tier cap as well. Its dots
// only reshuffle at DOT_SHUFFLE_HZ, and a drawn frame cost about 1.5 ms of
// main thread, about half of it the twelve analyser reads: at a 120 Hz
// display's rate that was about 18% of a core spent redrawing what had barely
// moved.
// The analysers smooth per read, so at this rate their 0.7 spans a longer time.
const STAGE_MAX_HZ = 30;

// In the spectrum's order, and it matters: the dots are painted over each
// other, so where centred parts overlap the vocals, painted last, stay on top.
// It also decides whose name keeps its place when two would collide.
const DRAW_ORDER = ['other', 'bass', 'drums', 'vocals'] as const;

// ── Dots ──────────────────────────────────────────────────────────────────
// A band's level as heard (after its part's gain, with the capture
// compensation added back), from where it starts to draw to where it draws
// every dot at full brightness.
const STAGE_FLOOR_DB = -72;
const STAGE_TOP_DB = -32;
const STAGE_MAX_DOTS_PER_BAND = 5;
// A dot keeps its scatter between shuffles and follows its band's pan and
// spread in between. Scattered afresh every frame, the cloud reads as noise
// rather than as something sitting in one place.
const DOT_SHUFFLE_HZ = 12;
// The mean size. Each dot is 0.6 to 1.4 times it, so a busy band reads as a
// cloud rather than a stack of identical squares.
const DOT_SIZE_PX = 2;
// At the floor; it rises to 1 at the top, as the square root of the level.
// Painted over each other, overlapping dots no longer brighten a busy band as
// they did when they were added: on a straight line the real-loop set drew 5
// to 18% less light per part, and a higher floor lifts only the faint dots.
const DOT_MIN_ALPHA = 0.25;
// In pan units, each side of a band's pan. A point source has spread 0, and
// drawn exactly as measured its dots stacked into a one-pixel column that read
// as a rendering bug. A measured spread wider than this still widens it.
const STAGE_MIN_SCATTER = 0.05;

// ── Glow and name ─────────────────────────────────────────────────────────
// A part needs this much more than one band at the floor to get a glow and a
// name, so a part down to a band or two of hiss is not labelled.
const NAME_ABOVE_FLOOR_DB = 10;
const GLOW_ALPHA = 0.5;
// The glow's radii in standard deviations of the part's pan and log frequency.
const GLOW_SIGMAS = 1;
const GLOW_MIN_RADIUS_PX = 14;
const NAME_FONT_PX = 11;
const NAME_GAP_PX = 8;

interface Props {
  player: StemsPlayer | null;
  mix: StemMix;
  /** False once nobody can see the window: no frame is scheduled. */
  active: boolean;
  /** What the macOS slider took off the capture, in dB, added back to every reading. */
  compensationDb: number;
}

/** The band layout a sample rate gives, and a set of readings for each stem. */
interface Layout {
  sampleRate: number;
  edges: Int32Array;
  centresHz: Float32Array;
  /** log2 of each band's lower and upper edge in Hz: a dot lands anywhere inside its band. */
  loLog2: Float32Array;
  hiLog2: Float32Array;
  /** In STEM_ORDER. */
  bands: StageBands[];
}

interface Taps {
  ctx: BaseAudioContext;
  stage: StageTaps;
  /** Bin buffers in STEM_ORDER, one per analyser. */
  left: Array<Float32Array<ArrayBuffer>>;
  right: Array<Float32Array<ArrayBuffer>>;
  mid: Array<Float32Array<ArrayBuffer>>;
  layout: Layout;
}

function createLayout(sampleRate: number): Layout {
  const edges = stageBandEdges(sampleRate, STAGE_FFT_SIZE, STAGE_LO_HZ, STAGE_HI_HZ, STAGE_BANDS_PER_OCTAVE);
  const count = edges.length - 1;
  const loLog2 = new Float32Array(count);
  const hiLog2 = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    // Clamped to the plot's floor: the lowest band reaches under STAGE_LO_HZ
    // (to 26.9 Hz at 44.1 kHz, 11.7 Hz at 96 kHz), and its dots would land
    // among the axis labels under the plot. No edge reaches past STAGE_HI_HZ.
    loLog2[b] = Math.max(LO_LOG2, Math.log2(stageBandEdgeHz(edges[b], sampleRate, STAGE_FFT_SIZE)));
    hiLog2[b] = Math.log2(stageBandEdgeHz(edges[b + 1], sampleRate, STAGE_FFT_SIZE));
  }
  return {
    sampleRate,
    edges,
    centresHz: stageBandCentresHz(edges, sampleRate, STAGE_FFT_SIZE),
    loLog2,
    hiLog2,
    bands: STEM_ORDER.map(() => createStageBands(count)),
  };
}

export function StemStage({ player, mix, active, compensationDb }: Props) {
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const drawActive = active && budgetActive;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tapsRef = useRef<Taps | null>(null);
  // The player the analysers are on now, null while there is none.
  const connectedRef = useRef<StemsPlayer | null>(null);
  const gainsRef = useRef(effectiveGains(mix).gains);
  gainsRef.current = effectiveGains(mix).gains;
  const compensationDbRef = useRef(compensationDb);
  compensationDbRef.current = compensationDb;
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;
  // Bumped by every layout, as in StemLanes. Setting canvas.width clears the
  // bitmap, and the ResizeObserver runs after the frame has drawn, so with only
  // the 30 Hz cap deciding, the stage stayed blank for up to three frames each
  // time the lyric space opened or closed. A frame after a layout draws whatever
  // the cap says.
  const layoutCountRef = useRef(0);

  // As the spectrum's: a graph rebuild makes a new player, and the old node
  // goes with the analysers still hanging off it. Take them off the old one,
  // guarded as it may be disposed already, and hang them on the new. One set
  // per context; a new context with the old sample rate keeps the bands.
  useEffect(() => {
    if (!player) return;
    const ctx = player.node.context;
    let taps = tapsRef.current;
    if (!taps || taps.ctx !== ctx) {
      const stage = createStageTaps(ctx);
      const bins = (): Array<Float32Array<ArrayBuffer>> => stage.mid.map((a) => new Float32Array(a.frequencyBinCount));
      const layout = taps?.layout.sampleRate === ctx.sampleRate ? taps.layout : createLayout(ctx.sampleRate);
      taps = { ctx, stage, left: bins(), right: bins(), mid: bins(), layout };
      tapsRef.current = taps;
    }
    const node = player.node;
    const stage = taps.stage;
    connectStageTaps(node, stage);
    connectedRef.current = player;
    return () => {
      disconnectStageTaps(node, stage);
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
      layoutCountRef.current += 1;
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // The analysers fill on their own, and nothing re-renders as they do: draw
  // from a frame loop, reading them only on the frames that draw. Inactive:
  // no frame is scheduled.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!drawActive || !canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    let rafId = 0;
    let lastTick = 0;
    let drawnLayout = -1;
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      // frameDue reads null as uncapped, so the stage's own cap stands alone then.
      const tierCapHz = frameCapHzRef.current;
      const capHz = tierCapHz === null ? STAGE_MAX_HZ : Math.min(tierCapHz, STAGE_MAX_HZ);
      if (layoutCountRef.current === drawnLayout && !frameDue(now, lastTick, capHz)) return;
      lastTick = now;
      drawnLayout = layoutCountRef.current;
      const taps = connectedRef.current ? tapsRef.current : null;
      drawStage(g, canvas.width, canvas.height, taps, gainsRef.current, compensationDbRef.current, now);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [drawActive]);

  return <canvas className="stems-canvas" ref={canvasRef} aria-hidden />;
}

/** In [0, 1), and the same for the same key: unlike Math.random, a dot keeps
 *  its scatter from frame to frame until the shuffle moves on. */
function hash01(n: number): number {
  n = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  n ^= n >>> 13;
  n = Math.imul(n, 0xc2b2ae35);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

interface Centroid {
  name: StemName;
  x: number;
  y: number;
}

function drawStage(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  taps: Taps | null,
  gains: readonly number[],
  compensationDb: number,
  nowMs: number,
): void {
  g.clearRect(0, 0, width, height);
  const dpr = window.devicePixelRatio || 1;
  const left = PAD_LEFT_PX * dpr;
  const top = PAD_TOP_PX * dpr;
  const plotW = Math.max(1, width - left - PAD_RIGHT_PX * dpr);
  const plotH = Math.max(1, height - top - PAD_BOTTOM_PX * dpr);
  const xOfPan = (pan: number): number => left + ((pan + 1) / 2) * plotW;
  const yOfLog2 = (l: number): number => top + (1 - (l - LO_LOG2) / (HI_LOG2 - LO_LOG2)) * plotH;

  // The spectrum's grid and axis colours, so the two boxes read as one panel.
  const line = Math.max(1, Math.round(dpr));
  g.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (const pan of GRID_PANS) {
    const x = Math.min(Math.round(xOfPan(pan)), width - line);
    g.fillRect(x, top, line, plotH);
  }
  for (const hz of GRID_HZ) g.fillRect(left, Math.round(yOfLog2(Math.log2(hz))), plotW, line);
  g.fillStyle = 'rgba(255, 255, 255, 0.4)';
  g.font = `${AXIS_FONT_PX * dpr}px system-ui, sans-serif`;
  g.textBaseline = 'middle';
  g.textAlign = 'right';
  GRID_HZ.forEach((hz, i) => g.fillText(GRID_LABELS[i], left - 6 * dpr, yOfLog2(Math.log2(hz))));
  g.textBaseline = 'bottom';
  g.textAlign = 'left';
  g.fillText('Left', xOfPan(-1), height - 2 * dpr);
  g.textAlign = 'center';
  g.fillText('Centre', xOfPan(0), height - 2 * dpr);
  g.textAlign = 'right';
  g.fillText('Right', xOfPan(1), height - 2 * dpr);
  if (!taps) return;

  const { stage, layout } = taps;
  const dotPx = DOT_SIZE_PX * dpr;
  const shuffle = Math.imul(Math.floor((nowMs * DOT_SHUFFLE_HZ) / 1000), 0x27d4eb2d);
  const centroids: Centroid[] = [];
  // The parts with a gain this frame, in DRAW_ORDER, and what each adds to its readings.
  const heard: Array<{ name: StemName; stem: number; offsetDb: number }> = [];

  // The glows add, so where two parts' glows meet the light builds up.
  g.globalCompositeOperation = 'lighter';
  for (const name of DRAW_ORDER) {
    const stem = STEM_ORDER.indexOf(name);
    const gain = gains[stem];
    // Muted, or not soloed while another part is: gone, as from the spectrum.
    if (!(gain > 0)) continue;
    // The analysers sit before the gain and after the macOS slider, so what
    // is heard is their reading plus the gain, with the slider's cut put back.
    const offsetDb = 20 * Math.log10(gain) + compensationDb;
    stage.left[stem].getFloatFrequencyData(taps.left[stem]);
    stage.right[stem].getFloatFrequencyData(taps.right[stem]);
    stage.mid[stem].getFloatFrequencyData(taps.mid[stem]);
    const bands = layout.bands[stem];
    measureStageBands(taps.left[stem], taps.right[stem], taps.mid[stem], layout.edges, bands);
    const colour = PART_COLOURS[name];

    // The glow and the name summarise the same bands the dots draw.
    const part = summarizeStagePart(bands, layout.centresHz, 10 ** ((STAGE_FLOOR_DB - offsetDb) / 10));
    const partDb = part.powerDb + offsetDb;
    if (partDb >= STAGE_FLOOR_DB + NAME_ABOVE_FLOOR_DB) {
      const x = xOfPan(part.pan);
      const y = yOfLog2(part.log2Hz);
      const minR = GLOW_MIN_RADIUS_PX * dpr;
      const rx = Math.max(minR, GLOW_SIGMAS * part.panSpread * (plotW / 2));
      const ry = Math.max(minR, GLOW_SIGMAS * part.log2HzSpread * (plotH / (HI_LOG2 - LO_LOG2)));
      const strength = Math.min(1, (partDb - STAGE_FLOOR_DB - NAME_ABOVE_FLOOR_DB) / (STAGE_TOP_DB - STAGE_FLOOR_DB));
      // A circle squashed to an ellipse: a radial gradient is always round.
      g.setTransform(rx / ry, 0, 0, 1, x, y);
      const glow = g.createRadialGradient(0, 0, 0, 0, 0, ry);
      glow.addColorStop(0, colour);
      // PART_COLOURS are #rrggbb, so this is the same colour fully transparent.
      // Any other form there and addColorStop throws mid-frame.
      glow.addColorStop(1, `${colour}00`);
      g.globalAlpha = GLOW_ALPHA * strength;
      g.fillStyle = glow;
      g.beginPath();
      g.arc(0, 0, ry, 0, 2 * Math.PI);
      g.fill();
      g.setTransform(1, 0, 0, 1, 0, 0);
      centroids.push({ name, x, y });
    }
    heard.push({ name, stem, offsetDb });
  }

  // The dots are painted over each other, not added: added, centred parts that
  // share bands (bass and the vocal's harmonics, 220 to 400 Hz) washed to white
  // there, and neither could be told from the other.
  g.globalCompositeOperation = 'source-over';
  for (const { name, stem, offsetDb } of heard) {
    const bands = layout.bands[stem];
    g.fillStyle = PART_COLOURS[name];
    for (let b = 0; b < bands.power.length; b++) {
      // Silence is 0 power, -Infinity dB, and falls out here.
      const db = 10 * Math.log10(bands.power[b]) + offsetDb;
      if (!(db >= STAGE_FLOOR_DB)) continue;
      const level = Math.min(1, (db - STAGE_FLOOR_DB) / (STAGE_TOP_DB - STAGE_FLOOR_DB));
      const dots = Math.max(1, Math.ceil(level * STAGE_MAX_DOTS_PER_BAND));
      g.globalAlpha = DOT_MIN_ALPHA + (1 - DOT_MIN_ALPHA) * Math.sqrt(level);
      const pan = bands.pan[b];
      // At spread 1 the dots reach whichever edge is nearer, so a measured
      // scatter never leaves the plot. The minimum can, beside an edge.
      const reach = Math.max(STAGE_MIN_SCATTER, bands.spread[b] * (1 - Math.abs(pan)));
      const lo = layout.loLog2[b];
      const span = layout.hiLog2[b] - lo;
      for (let d = 0; d < dots; d++) {
        const key = shuffle ^ (((stem * 256 + b) * 8 + d) * 4);
        let p = pan + reach * (2 * hash01(key) - 1);
        // Folded back, not clamped: clamped, every dot past the edge would
        // stack in one column on it.
        if (p > 1) p = 2 - p;
        else if (p < -1) p = -2 - p;
        const x = xOfPan(p);
        const y = yOfLog2(lo + hash01(key + 1) * span);
        const size = dotPx * (0.6 + 0.8 * hash01(key + 2));
        g.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
  }
  g.globalAlpha = 1;
  drawNames(g, centroids, width, height, dpr);
}

/** Each name beside its part's centroid, inside the canvas. One that would
 *  overlap a name placed before it moves up or down to the nearest free row. */
function drawNames(g: CanvasRenderingContext2D, centroids: readonly Centroid[], width: number, height: number, dpr: number): void {
  g.font = `600 ${NAME_FONT_PX * dpr}px system-ui, sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  // A dark edge keeps a name legible over its own part's brightest dots.
  g.lineJoin = 'round';
  g.lineWidth = 3 * dpr;
  g.strokeStyle = 'rgba(10, 10, 12, 0.85)';
  const rowH = (NAME_FONT_PX + 4) * dpr;
  const edge = 2 * dpr;
  const clampY = (y: number): number => Math.min(height - rowH / 2, Math.max(rowH / 2, y));
  const placed: Array<{ x0: number; x1: number; y: number }> = [];
  for (const { name, x, y } of centroids) {
    const text = PART_LABELS[name];
    const w = g.measureText(text).width;
    // Right of the centroid, or left of it where the right would run off.
    let x0 = x + NAME_GAP_PX * dpr;
    if (x0 + w > width - edge) x0 = x - NAME_GAP_PX * dpr - w;
    x0 = Math.max(edge, Math.min(width - edge - w, x0));
    const free = (cy: number): boolean => !placed.some((p) => p.x0 < x0 + w && x0 < p.x1 && Math.abs(p.y - cy) < rowH);
    // Its own row, then one down, one up, two down, two up...
    let ny = clampY(y);
    for (let step = 0; step <= 2 * centroids.length; step++) {
      const cy = clampY(y + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * rowH);
      if (free(cy)) {
        ny = cy;
        break;
      }
    }
    placed.push({ x0, x1: x0 + w, y: ny });
    g.strokeText(text, x0, ny);
    g.fillStyle = PART_COLOURS[name];
    g.fillText(text, x0, ny);
  }
}

// The timeline's canvas. Drawing and hit-testing share one set of numbers
// (`blockBox`, `paintOrder`, `xOfMs`), so a press lands on exactly what was
// drawn under it: two copies of the geometry drift, and a drag then grabs the
// block beside the one under the pointer.
import type { LaneInfo } from '../director';
import { LANE_COLORS } from '../perform';
import type { BeatGrid, Block } from '../takeEdit';
import type { LaneId, SectionId } from '../types';

// ── Layout ─────────
export const RULER_H_PX = 22;
export const SECTIONS_H_PX = 16;
export const ROW_H_PX = 24;
export const LANES_Y_PX = RULER_H_PX + SECTIONS_H_PX;
const BOTTOM_PAD_PX = 6;
const LABEL_W_PX = 132;
const LABEL_W_NARROW_PX = 96;
/** Under this the label column narrows and lane names go short, as the mockup's do. */
const NARROW_BELOW_PX = 560;
/** How far in from a block's end a press resizes rather than moves (the mockup's 7). */
export const EDGE_GRAB_PX = 7;
/** At or under this a block has no room for two grab edges and a body, so it only moves. */
const MIN_EDGE_BLOCK_PX = 16;
/** A press this close outside a block still lands on it: a shot is a 2 px line. */
const HIT_SLACK_PX = 4;
const SHOT_HALF_W_PX = 4;
const BLOCK_INSET_PX = 4;
/** Labels and gridlines this close together are thinned, or they print over each other. */
const MIN_TIME_LABEL_GAP_PX = 64;
const MIN_BAR_LABEL_GAP_PX = 30;
const MIN_BEAT_LINE_GAP_PX = 10;
const TIME_STEPS_MS = [100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000];
const BAR_STEPS = [1, 2, 4, 8, 16, 32, 64];
const BEATS_PER_BAR = 4;
const PHRASE_BARS = 4;
const MS_PER_MINUTE = 60000;
const MIN_TEXT_ROOM_PX = 26;
/** Room the left grip takes, so a selected block's name starts after it rather than under it. */
const GRIP_ROOM_PX = 5;
const HATCH_GAP_PX = 6;

/** The mockup's SECT colours (L441) and names. */
const SECTIONS: Record<SectionId, { name: string; col: string }> = {
  intro: { name: 'Intro', col: '#35597a' }, groove: { name: 'Groove', col: '#24807a' }, build: { name: 'Build', col: '#a86f12' },
  drop: { name: 'Drop', col: '#b8245a' }, break: { name: 'Breakdown', col: '#3654c4' },
};
const C = {
  bg: '#0c1016', rowA: '#0b0f15', rowB: '#0f141b', label: '#11151c', line: '#262d39', ink: '#e9eef4', mute: '#9ba7b7',
  dim: '#6f7b8b', beat: '#121821', bar: '#1a212c', phrase: '#283244', dark: '#061016', end: 'rgba(0,0,0,.45)',
  playhead: '#67d4e4', preview: '#ffd45e',
};
const FONT = '12px Inter, -apple-system, system-ui, sans-serif';
const FONT_SMALL = '10.5px Inter, -apple-system, system-ui, sans-serif';
const FONT_TAG = '600 9px Inter, -apple-system, system-ui, sans-serif';

// ── View ─────────
/** `width` is the canvas's CSS width; x is CSS px from its left edge. */
export interface TimelineView {
  ms0: number;
  pxPerMs: number;
  labelW: number;
  width: number;
}

export const labelWidthFor = (widthPx: number): number => (widthPx < NARROW_BELOW_PX ? LABEL_W_NARROW_PX : LABEL_W_PX);
export const timelineHeightPx = (laneCount: number): number => LANES_Y_PX + laneCount * ROW_H_PX + BOTTOM_PAD_PX;
export const xOfMs = (v: TimelineView, ms: number): number => v.labelW + (ms - v.ms0) * v.pxPerMs;
export const msOfX = (v: TimelineView, x: number): number => v.ms0 + (x - v.labelW) / v.pxPerMs;

interface Box { x0: number; x1: number; y0: number; y1: number }

/** A block's box. A shot's is its tick's grab area. */
function blockBox(v: TimelineView, laneIndex: number, b: Block): Box {
  const y0 = LANES_Y_PX + laneIndex * ROW_H_PX + BLOCK_INSET_PX, y1 = y0 + ROW_H_PX - 2 * BLOCK_INSET_PX;
  const x0 = xOfMs(v, b.startMs);
  if (b.shot) return { x0: x0 - SHOT_HALF_W_PX, x1: x0 + SHOT_HALF_W_PX, y0, y1 };
  return { x0, x1: Math.max(x0 + 2, xOfMs(v, b.endMs)), y0, y1 };
}

/** Later starts over earlier ones, and the selected block over everything: the one drawn on top is the one a press takes. */
function paintOrder(blocks: readonly Block[], selSpan: string | null): readonly Block[] {
  const sel = selSpan === null ? undefined : blocks.find((b) => b.span === selSpan);
  return sel ? [...blocks.filter((b) => b !== sel), sel] : blocks;
}

// ── Hit-testing ─────────
export type TimelineHit =
  | { kind: 'ruler'; ms: number }
  | { kind: 'block'; span: string; lane: LaneId; edge: 'start' | 'end' | null }
  | { kind: 'lane'; lane: LaneId; ms: number }
  | { kind: 'none' };

const NONE: TimelineHit = { kind: 'none' };

export function hitTimeline(
  v: TimelineView, lanes: readonly LaneInfo[], blocks: readonly Block[], selSpan: string | null, x: number, y: number,
): TimelineHit {
  if (x < v.labelW || x > v.width) return NONE;
  if (y >= 0 && y < RULER_H_PX) return { kind: 'ruler', ms: msOfX(v, x) };
  const li = Math.floor((y - LANES_Y_PX) / ROW_H_PX);
  if (y < LANES_Y_PX || li >= lanes.length) return NONE;
  const lane = lanes[li].id, order = paintOrder(blocks, selSpan);
  for (let i = order.length - 1; i >= 0; i--) {
    const b = order[i];
    if (b.lane !== lane) continue;
    const r = blockBox(v, li, b);
    if (x < r.x0 - HIT_SLACK_PX || x > r.x1 + HIT_SLACK_PX) continue;
    const roomy = !b.shot && r.x1 - r.x0 > MIN_EDGE_BLOCK_PX;
    const edge = !roomy ? null : x < r.x0 + EDGE_GRAB_PX ? 'start' : x > r.x1 - EDGE_GRAB_PX ? 'end' : null;
    return { kind: 'block', span: b.span, lane, edge };
  }
  return { kind: 'lane', lane, ms: msOfX(v, x) };
}

// ── Drawing ─────────
export interface TimelineScene {
  view: TimelineView;
  height: number;
  dpr: number;
  lanes: readonly LaneInfo[];
  blocks: readonly Block[];
  selSpan: string | null;
  hoverSpan: string | null;
  /** Where the block being dragged was, drawn as an outline. */
  ghost: Block | null;
  sections: readonly { tMs: number; id: SectionId }[];
  grid: BeatGrid | null;
  durationMs: number;
}

const pickStep = <T extends number>(steps: readonly T[], unitPx: number, minPx: number): T =>
  steps.find((s) => s * unitPx >= minPx) ?? steps[steps.length - 1];

function timeLabel(ms: number, stepMs: number): string {
  const s = Math.round(ms) / 1000, m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${(stepMs < 1000 ? r.toFixed(1) : String(Math.round(r))).padStart(stepMs < 1000 ? 4 : 2, '0')}`;
}

/** Dark text on a light pad colour, light on a dark one, so a name stays readable whatever colour was picked. */
function inkOn(hex: string): string {
  const h = hex.length === 4 ? [...hex.slice(1)].map((d) => d + d).join('') : hex.slice(1);
  const n = parseInt(h, 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.45 ? C.dark : C.ink;
}

function clipText(c: CanvasRenderingContext2D, t: string, x0: number, x1: number, y: number, col: string): void {
  if (x1 - x0 < MIN_TEXT_ROOM_PX) return;
  c.save();
  c.beginPath();
  c.rect(x0, y - 11, x1 - x0, 22);
  c.clip();
  c.fillStyle = col;
  c.fillText(t, x0 + 5, y);
  c.restore();
}

/** Returns how many section markers it drew, for the canvas's `data-sections`. */
export function drawTimeline(c: CanvasRenderingContext2D, s: TimelineScene): { sections: number } {
  const { view: v, height: H, dpr, lanes } = s, W = v.width, LW = v.labelW;
  // Vertical lines on whole device pixels: a 1 px line on a half pixel smears over two at 2x.
  const px = (x: number): number => Math.round(x * dpr) / dpr;
  const vline = (x: number, y0: number, y1: number, col: string): void => {
    c.fillStyle = col;
    c.fillRect(px(x), y0, 1, y1 - y0);
  };
  const msEnd = msOfX(v, W);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  c.fillStyle = C.bg;
  c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle';
  for (let i = 0; i < lanes.length; i++) {
    c.fillStyle = i % 2 ? C.rowB : C.rowA;
    c.fillRect(LW, LANES_Y_PX + i * ROW_H_PX, W - LW, ROW_H_PX);
  }

  c.save();
  c.beginPath();
  c.rect(LW, 0, W - LW, H);
  c.clip();

  // ── Grid and ruler ─────────
  const g = s.grid;
  c.font = FONT_SMALL;
  if (g) {
    const beatMs = MS_PER_MINUTE / g.bpm, beatPx = beatMs * v.pxPerMs;
    const step = pickStep(BAR_STEPS, beatPx * BEATS_PER_BAR, MIN_BAR_LABEL_GAP_PX);
    if (beatPx >= MIN_BEAT_LINE_GAP_PX) {
      for (let b = Math.max(0, Math.floor((v.ms0 - g.beatPhaseMs) / beatMs)); g.beatPhaseMs + b * beatMs <= msEnd; b++) {
        if (b % BEATS_PER_BAR) vline(xOfMs(v, g.beatPhaseMs + b * beatMs), LANES_Y_PX, H, C.beat);
      }
    }
    const barMs = beatMs * BEATS_PER_BAR;
    for (let bar = Math.max(0, Math.floor((v.ms0 - g.beatPhaseMs) / barMs / step) * step); g.beatPhaseMs + bar * barMs <= msEnd; bar += step) {
      const x = xOfMs(v, g.beatPhaseMs + bar * barMs);
      vline(x, RULER_H_PX / 2, H, bar % PHRASE_BARS ? C.bar : C.phrase);
      c.fillStyle = C.dim;
      c.fillText(String(bar + 1), px(x) + 4, RULER_H_PX * 0.75);
    }
  }
  const tStep = pickStep(TIME_STEPS_MS, v.pxPerMs, MIN_TIME_LABEL_GAP_PX);
  const tY = g ? RULER_H_PX * 0.27 : RULER_H_PX / 2;
  for (let t = Math.max(0, Math.floor(v.ms0 / tStep) * tStep); t <= msEnd; t += tStep) {
    const x = xOfMs(v, t);
    vline(x, 0, g ? RULER_H_PX / 2 : H, g ? C.line : C.bar);
    c.fillStyle = C.mute;
    c.fillText(timeLabel(t, tStep), px(x) + 4, tY);
  }
  c.fillStyle = C.line;
  c.fillRect(LW, RULER_H_PX - 1, W - LW, 1);

  // ── Sections ─────────
  let drawn = 0;
  c.font = FONT_SMALL;
  for (let i = 0; i < s.sections.length; i++) {
    const sec = s.sections[i], end = s.sections[i + 1]?.tMs ?? s.durationMs;
    const a = xOfMs(v, sec.tMs), b = xOfMs(v, end);
    if (b <= LW || a >= W || b <= a) continue;
    c.fillStyle = SECTIONS[sec.id].col;
    c.fillRect(a, RULER_H_PX + 1, Math.max(1, b - a - 1), SECTIONS_H_PX - 2);
    clipText(c, SECTIONS[sec.id].name, Math.max(a, LW), b, RULER_H_PX + SECTIONS_H_PX / 2, '#fff');
    drawn++;
  }

  // ── Blocks ─────────
  c.font = FONT;
  const laneIndex = new Map(lanes.map((l, i) => [l.id, i] as const));
  if (s.ghost) {
    const li = laneIndex.get(s.ghost.lane);
    if (li !== undefined) {
      const r = blockBox(v, li, s.ghost);
      c.setLineDash([3, 3]);
      c.strokeStyle = 'rgba(233,238,244,.45)';
      c.lineWidth = 1;
      c.strokeRect(r.x0 + 0.5, r.y0 + 0.5, r.x1 - r.x0 - 1, r.y1 - r.y0 - 1);
      c.setLineDash([]);
    }
  }
  for (const b of paintOrder(s.blocks, s.selSpan)) {
    const li = laneIndex.get(b.lane);
    if (li === undefined) continue;
    const r = blockBox(v, li, b);
    if (r.x1 < LW || r.x0 > W) continue;
    const sel = b.span === s.selSpan, hover = b.span === s.hoverSpan, ai = b.by === 'ai', col = b.cue.color;
    if (b.shot) drawShot(c, r, col, ai, sel || hover);
    else drawBar(c, r, b.cue.name, col, ai, sel, hover, Math.max(r.x0, LW));
  }

  // ── Song end ─────────
  const endX = xOfMs(v, s.durationMs);
  if (endX < W) {
    c.fillStyle = C.end;
    c.fillRect(endX, RULER_H_PX, W - endX, H - RULER_H_PX);
    vline(endX, 0, H, '#3b4555');
  }
  c.restore();

  // ── Labels ─────────
  c.fillStyle = C.label;
  c.fillRect(0, 0, LW, H);
  c.fillStyle = C.line;
  c.fillRect(LW - 1, 0, 1, H);
  c.font = FONT_SMALL;
  c.fillStyle = C.mute;
  c.fillText('Time', 10, tY);
  if (g) c.fillText('Bar', 10, RULER_H_PX * 0.75);
  c.fillText('Sections', 10, RULER_H_PX + SECTIONS_H_PX / 2);
  c.font = FONT;
  lanes.forEach((l, i) => {
    const y = LANES_Y_PX + i * ROW_H_PX + ROW_H_PX / 2;
    c.fillStyle = LANE_COLORS[l.id];
    c.fillRect(10, y - 4, 8, 8);
    c.fillStyle = C.ink;
    c.fillText(LW < LABEL_W_PX ? l.short : l.name, 24, y);
  });
  return { sections: drawn };
}

function drawBar(
  c: CanvasRenderingContext2D, r: Box, name: string, col: string, ai: boolean, sel: boolean, hover: boolean, textX0: number,
): void {
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  c.globalAlpha = sel || hover ? 1 : 0.82;
  c.fillStyle = col;
  c.beginPath();
  c.roundRect(r.x0, r.y0, w, h, 3);
  c.fill();
  c.globalAlpha = 1;
  // Grips at both ends say the ends can be dragged; only where there is room for them.
  const grips = (sel || hover) && w > MIN_EDGE_BLOCK_PX;
  let tx = textX0 + (grips && textX0 <= r.x0 ? GRIP_ROOM_PX : 0);
  if (ai) {
    // Hatched, so a block the AI wrote reads as one at a glance, apart from yours.
    c.save();
    c.beginPath();
    c.roundRect(r.x0, r.y0, w, h, 3);
    c.clip();
    c.strokeStyle = 'rgba(5,8,12,.32)';
    c.lineWidth = 1.5;
    c.beginPath();
    for (let x = r.x0 - h; x < r.x1; x += HATCH_GAP_PX) {
      c.moveTo(x, r.y1);
      c.lineTo(x + h, r.y0);
    }
    c.stroke();
    c.restore();
    if (r.x1 - tx > 22) {
      c.fillStyle = 'rgba(5,8,12,.78)';
      c.beginPath();
      c.roundRect(tx + 3, r.y0 + 3, 17, h - 6, 3);
      c.fill();
      c.font = FONT_TAG;
      c.fillStyle = C.ink;
      c.fillText('AI', tx + 6, (r.y0 + r.y1) / 2);
      c.font = FONT;
      tx += 18;
    }
  }
  clipText(c, name, tx, r.x1, (r.y0 + r.y1) / 2, inkOn(col));
  if (sel) {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 2;
    c.strokeRect(r.x0 + 1, r.y0 - 1, w - 2, h + 2);
  } else if (hover) {
    c.strokeStyle = 'rgba(255,255,255,.55)';
    c.lineWidth = 1;
    c.strokeRect(r.x0 + 0.5, r.y0 + 0.5, w - 1, h - 1);
  }
  if (grips) {
    c.fillStyle = 'rgba(5,8,12,.5)';
    c.beginPath();
    c.roundRect(r.x0 + 3, r.y0 + 5, 2, h - 10, 1);
    c.roundRect(r.x1 - 5, r.y0 + 5, 2, h - 10, 1);
    c.fill();
  }
}

function drawShot(c: CanvasRenderingContext2D, r: Box, col: string, ai: boolean, lit: boolean): void {
  const x = (r.x0 + r.x1) / 2, top = r.y0 - 1;
  c.fillStyle = col;
  c.fillRect(x - 1, top, 2, r.y1 - top + 1);
  c.beginPath();
  c.moveTo(x, top - 1);
  c.lineTo(x + SHOT_HALF_W_PX, top + 4);
  c.lineTo(x, top + 9);
  c.lineTo(x - SHOT_HALF_W_PX, top + 4);
  c.closePath();
  if (ai) {
    // Hollow and tagged: the bar's hatching has no room on a 2 px tick.
    c.fillStyle = C.bg;
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 1.5;
    c.stroke();
    c.font = FONT_TAG;
    c.fillStyle = C.mute;
    c.fillText('AI', x + SHOT_HALF_W_PX + 3, (r.y0 + r.y1) / 2);
    c.font = FONT;
  } else c.fill();
  if (lit) {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.5;
    c.strokeRect(r.x0 - 1, r.y0 - 2, r.x1 - r.x0 + 2, r.y1 - r.y0 + 4);
  }
}

// ── Playhead ─────────
export interface PlayheadScene {
  view: TimelineView;
  height: number;
  dpr: number;
  /** Null for a song that is not the one playing. */
  playheadMs: number | null;
  previewMs: number | null;
}

/** On its own canvas over the blocks, so following the song redraws two lines, not the whole take. */
export function drawPlayhead(c: CanvasRenderingContext2D, s: PlayheadScene): void {
  const { view: v, height: H, dpr } = s;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, v.width, H);
  const inView = (x: number): boolean => x >= v.labelW - 1 && x <= v.width + 1;
  if (s.previewMs !== null) {
    const x = Math.round(xOfMs(v, s.previewMs) * dpr) / dpr;
    if (inView(x)) {
      c.fillStyle = C.preview;
      for (let y = RULER_H_PX; y < H; y += 6) c.fillRect(x - 0.5, y, 1.5, 3);
      c.beginPath();
      c.moveTo(x - 5, 0);
      c.lineTo(x + 5, 0);
      c.lineTo(x, 7);
      c.closePath();
      c.fill();
    }
  }
  if (s.playheadMs !== null) {
    const x = Math.round(xOfMs(v, s.playheadMs) * dpr) / dpr;
    if (inView(x)) {
      c.fillStyle = C.playhead;
      c.fillRect(x - 1, 0, 2, H);
      c.beginPath();
      c.moveTo(x - 6, 0);
      c.lineTo(x + 6, 0);
      c.lineTo(x, 8);
      c.closePath();
      c.fill();
    }
  }
}

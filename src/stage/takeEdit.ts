/**
 * Take editing, as pure functions. The timeline shows a take as blocks (one
 * per pad press) and every drag, snap and typed time goes through here, so
 * the editor's rules can be checked without a window.
 *
 * Import-free (`import type` only) so `check:stage` can compile it
 * standalone. The beat grid formula below is a copy of `songs.trackBeat`,
 * and `takeEdit: its grid agrees with songs.trackBeat` pins the two together.
 */

import type { CueSnapshot, LaneId, TakeEvent } from './types';

// ── Constants ─────────
/** Undo depth. An unbounded stack of whole-take snapshots grows with every drag. */
export const TIMELINE_UNDO_LIMIT = 50;
/** Shortest a held block may be made. A zero-length hold is indistinguishable from a shot on the timeline. */
export const MIN_BLOCK_MS = 50;

const MS_PER_MINUTE = 60000;
const BEATS_PER_BAR = 4;
// Used only when a take has no grid; informational, replay goes by tMs.
const NO_GRID_MS_PER_BEAT = 500;
// A beat computed from a float time can land a hair under an integer.
const BEAT_EPSILON = 1e-9;

// ── Types ─────────
export type Snap = 'beat' | 'bar' | 'off';
export interface BeatGrid { bpm: number; beatPhaseMs: number }

/** A shot has `endMs === startMs`. */
export interface Block {
  span: string;
  lane: LaneId;
  startMs: number;
  endMs: number;
  shot: boolean;
  by: 'human' | 'ai';
  cue: CueSnapshot;
}

// ── Grid ─────────
// Copy of songs.trackBeat: beat = (tMs - beatPhaseMs) * bpm / 60000.
const gridBeat = (tMs: number, g: BeatGrid): number => (tMs - g.beatPhaseMs) * g.bpm / MS_PER_MINUTE;
const usable = (g: BeatGrid | null): g is BeatGrid => g !== null && Number.isFinite(g.bpm) && g.bpm > 0 && Number.isFinite(g.beatPhaseMs);

export function snapMs(ms: number, snap: Snap, grid: BeatGrid | null): number {
  if (snap === 'off' || !usable(grid)) return ms;
  const step = (MS_PER_MINUTE / grid.bpm) * (snap === 'bar' ? BEATS_PER_BAR : 1);
  return Math.round((ms - grid.beatPhaseMs) / step) * step + grid.beatPhaseMs;
}

// ── Blocks ─────────
export function takeBlocks(events: readonly TakeEvent[]): Block[] {
  const offs = new Map<string, TakeEvent>();
  for (const e of events) if (e.kind === 'off') offs.set(e.span, e);
  const out: Block[] = [];
  for (const e of events) {
    if (e.kind === 'off') continue;
    const end = e.kind === 'shot' ? e.tMs : (offs.get(e.span)?.tMs ?? e.tMs);
    out.push({ span: e.span, lane: e.cue.target.lane, startMs: e.tMs, endMs: end, shot: e.kind === 'shot', by: e.by, cue: e.cue });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

export function blocksToEvents(blocks: readonly Block[], grid: BeatGrid | null): TakeEvent[] {
  const beat = (tMs: number): number => (usable(grid) ? gridBeat(tMs, grid) : tMs / NO_GRID_MS_PER_BEAT);
  const out: TakeEvent[] = [];
  for (const b of blocks) {
    const mk = (kind: TakeEvent['kind'], tMs: number): TakeEvent => ({ span: b.span, tMs, beat: beat(tMs), kind, by: b.by, cue: b.cue });
    if (b.shot) out.push(mk('shot', b.startMs));
    else out.push(mk('on', b.startMs), mk('off', b.endMs));
  }
  // Stable, so an on and an off at the same instant keep their order.
  return out.sort((a, b) => a.tMs - b.tMs);
}

// ── Editing ─────────
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** An edited block is the person's now, even if the AI wrote it. */
function edit(blocks: readonly Block[], span: string, f: (b: Block) => Block): Block[] {
  return blocks.map((b) => (b.span === span ? { ...f(b), by: 'human' as const } : b));
}

export function moveBlock(blocks: readonly Block[], span: string, dMs: number, snap: Snap, grid: BeatGrid | null, durationMs: number): Block[] {
  return edit(blocks, span, (b) => {
    const len = b.endMs - b.startMs;
    // Clamp after snapping and by the start, so a block dragged past the end keeps its length.
    const startMs = clamp(snapMs(b.startMs + dMs, snap, grid), 0, Math.max(0, durationMs - len));
    return { ...b, startMs, endMs: startMs + len };
  });
}

export function resizeBlock(
  blocks: readonly Block[], span: string, edge: 'start' | 'end', toMs: number, snap: Snap, grid: BeatGrid | null, durationMs: number,
): Block[] {
  if (blocks.find((b) => b.span === span)?.shot) return blocks.slice();
  return edit(blocks, span, (b) => {
    const to = snapMs(toMs, snap, grid);
    return edge === 'end'
      ? { ...b, endMs: Math.min(durationMs, Math.max(to, b.startMs + MIN_BLOCK_MS)) }
      : { ...b, startMs: Math.max(0, Math.min(to, b.endMs - MIN_BLOCK_MS)) };
  });
}

export function addBlock(blocks: readonly Block[], b: Block): Block[] {
  return [...blocks, b].sort((x, y) => x.startMs - y.startMs);
}

export function deleteBlock(blocks: readonly Block[], span: string): Block[] {
  return blocks.filter((b) => b.span !== span);
}

/** `lengthMs: null` keeps the length. A shot ignores it. */
export function setBlockTime(blocks: readonly Block[], span: string, startMs: number, lengthMs: number | null, durationMs: number): Block[] {
  return edit(blocks, span, (b) => {
    // Never under MIN_BLOCK_MS, as a resize is held: a typed 0 made a
    // zero-length hold, which the timeline draws and replays as a shot.
    const len = b.shot ? 0 : clamp(lengthMs ?? b.endMs - b.startMs, MIN_BLOCK_MS, durationMs);
    const start = clamp(startMs, 0, Math.max(0, durationMs - len));
    return { ...b, startMs: start, endMs: start + len };
  });
}

// ── Undo ─────────
export function pushUndo<T>(stack: readonly T[], snapshot: T): T[] {
  const next = [...stack, snapshot];
  return next.length > TIMELINE_UNDO_LIMIT ? next.slice(next.length - TIMELINE_UNDO_LIMIT) : next;
}

// ── Time text ─────────
const pad = (n: number, w: number): string => String(n).padStart(w, '0');

export function formatClock(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(t / MS_PER_MINUTE), 2)}:${pad(Math.floor(t / 1000) % 60, 2)}.${pad(t % 1000, 3)}`;
}

/** `m:ss`, optionally with up to three decimal digits of a second. Seconds of 60 or more are refused, not carried. */
export function parseClock(s: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1]) * MS_PER_MINUTE + Number(m[2]) * 1000 + (m[3] ? Number(m[3].padEnd(3, '0')) : 0);
}

export function formatBarBeat(ms: number, grid: BeatGrid): string {
  const n = Math.floor(gridBeat(ms, grid) + BEAT_EPSILON);
  return `${Math.floor(n / BEATS_PER_BAR) + 1}.${(((n % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR) + 1}`;
}

export function parseBarBeat(s: string, grid: BeatGrid): number | null {
  const m = /^(\d+)\.(\d+)$/.exec(s.trim());
  if (!m || !usable(grid)) return null;
  const bar = Number(m[1]), beat = Number(m[2]);
  if (bar < 1 || beat < 1 || beat > BEATS_PER_BAR) return null;
  return grid.beatPhaseMs + ((bar - 1) * BEATS_PER_BAR + (beat - 1)) * MS_PER_MINUTE / grid.bpm;
}

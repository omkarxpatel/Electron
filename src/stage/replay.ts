// Replaying a take against the song's clock, and recording one from pad edges.
// Pure and import-free (`import type` only): check:stage compiles it
// standalone under plain node. It must not import songs.ts or trackClock.ts
// either: the seek threshold, the shot window, the lane ids and
// `normalizeEvents` all come in as arguments.
import type { normalizeEvents } from './songs';
import type { TrackJump, TrackTime } from './trackClock';
import type { CueSnapshot, LaneId, PadEdge, Take, TakeEvent } from './types';

// ── Constants ─────────
/** Mirrors songs.MAX_EVENTS_PER_TAKE; the recorder refuses past it rather than saving a take storage rejects. */
const MAX_EVENTS_PER_TAKE = 4000;
/** A recorder span id. Distinct from the pads' `span-N`, so a replayed cue's key never collides with a live one in the mixer. */
const REC_SPAN_PREFIX = 'rec-';

// ── Types ─────────
export interface ReplayConfig {
  /** trackClock.SEEK_THRESHOLD_MS: a move past this between two steps is a seek, under it is drift. */
  seekThresholdMs: number;
  /** songs.SHOT_WINDOW_MS: how long a shot's fire is still in the air. */
  shotWindowMs: number;
}

/** A span as it starts. A shot's `endMs` is its `startMs`: it ends itself, one beat later, wherever it is played. */
export interface ReplaySpan {
  span: string;
  cue: CueSnapshot;
  shot: boolean;
  startMs: number;
  endMs: number;
}

/**
 * Apply `ends` before `starts`. A span can be in both only when it ended and
 * started again in the one step (a repeat-one restart, or an edit that moved
 * it ahead); ends first leaves it running. A span whose start and end both
 * fall inside one step is started now and ended on the next, so it is never
 * dropped and never ends before it began.
 */
export interface ReplayStep {
  starts: ReplaySpan[];
  ends: string[];
}

/** A jump waiting for the song to play: a seek or a track change met while paused is applied where play resumes. */
type Resync = 'none' | 'track' | 'seek';

export interface ReplayState {
  take: Take | null;
  /** `take`'s spans by id, rebuilt when the take object changes. */
  spans: Map<string, ReplaySpan>;
  /** Events at or before this song time have fired. -Infinity at a natural start, so an event at 0 fires. */
  firedUpTo: number;
  /** The position of the last playing step; null before the first. */
  lastMs: number | null;
  /** Spans started and not yet ended. Shots are never here. */
  active: Set<string>;
  resync: Resync;
}

// ── Spans ─────────
function spansOf(take: Take): Map<string, ReplaySpan> {
  const out = new Map<string, ReplaySpan>();
  for (const e of take.events) {
    if (e.kind === 'off' || out.has(e.span)) continue;
    // An `on` with no `off` runs until a seek, a track change or a take change ends it.
    out.set(e.span, { span: e.span, cue: e.cue, shot: e.kind === 'shot', startMs: e.tMs, endMs: e.kind === 'shot' ? e.tMs : Infinity });
  }
  for (const e of take.events) {
    const x = e.kind === 'off' ? out.get(e.span) : undefined;
    if (x && !x.shot) x.endMs = e.tMs;
  }
  return out;
}

/** The director's own test: a shot's fire is reported while its age is within the window. */
const inAir = (x: ReplaySpan, tMs: number, shotWindowMs: number): boolean =>
  x.shot && tMs - x.startMs >= 0 && tMs - x.startMs <= shotWindowMs;

const covers = (x: ReplaySpan, tMs: number): boolean => !x.shot && x.startMs <= tMs && tMs < x.endMs;

/** Spans with `on ≤ t < off`, plus shots within `shotWindowMs` before `t`: what the take shows at `t`. */
export function spansActiveAt(take: Take, tMs: number, shotWindowMs: number): ReplaySpan[] {
  const out: ReplaySpan[] = [];
  for (const x of spansOf(take).values()) if (covers(x, tMs) || inAir(x, tMs, shotWindowMs)) out.push(x);
  return out;
}

// ── Replay ─────────
export function createReplay(): ReplayState {
  return { take: null, spans: new Map(), firedUpTo: -Infinity, lastMs: null, active: new Set(), resync: 'none' };
}

/**
 * Ends what does not cover `pos` and starts what does, each at its own start.
 * Nothing between the old and new positions fires (D15). A shot still in the
 * air at `pos` starts, so a seek lands on the plume the take shows there, but
 * after a forward move one at or before `firedUpTo` already fired, and is not
 * fired again.
 */
function reconcile(s: ReplayState, pos: number, cfg: ReplayConfig, out: ReplayStep): void {
  for (const id of [...s.active]) {
    const x = s.spans.get(id);
    if (!x || !covers(x, pos)) {
      s.active.delete(id);
      out.ends.push(id);
    }
  }
  const forward = pos >= s.firedUpTo;
  for (const x of s.spans.values()) {
    if (covers(x, pos) && !s.active.has(x.span)) {
      s.active.add(x.span);
      out.starts.push(x);
    } else if (inAir(x, pos, cfg.shotWindowMs) && !(forward && x.startMs <= s.firedUpTo)) {
      out.starts.push(x);
    }
  }
  s.firedUpTo = pos;
}

function endAll(s: ReplayState, out: ReplayStep): void {
  for (const id of s.active) out.ends.push(id);
  s.active.clear();
}

/**
 * One frame of replay. `jumps` are the track clock's since the last step;
 * pass the take for `t`'s track on the same step as the `track` jump that
 * brought it, because a take that arrives later starts nothing behind the
 * position.
 *
 * - Fires events with `firedUpTo < tMs ≤ positionMs`.
 * - A move back of up to `cfg.seekThresholdMs` between steps is Spotify
 *   correcting its drift: `firedUpTo` stays, so nothing fires twice. A move
 *   past it either way is a seek even with no jump. A hidden window's rAF
 *   stops, so the next step can land seconds on, and firing every event in
 *   between at once would be a burst nobody played.
 * - A `seek`, or a `track` joined more than `cfg.seekThresholdMs` in, ends
 *   what does not cover the new position and starts what does. A natural
 *   `track` start fires from 0.
 * - Paused fires nothing and keeps everything active; jumps wait for play.
 * - A new `take` object keeps `firedUpTo`, ends spans it no longer has or no
 *   longer covers, and starts nothing behind the position. An edit that moved
 *   a running span's start ahead of the position would otherwise leave it on
 *   over the gap and start it a second time when its new start fires. A null
 *   take ends everything. Both apply while paused too: those cues have no
 *   take behind them any more.
 */
export function stepReplay(
  s: ReplayState, take: Take | null, t: TrackTime, jumps: readonly TrackJump[], cfg: ReplayConfig,
): ReplayStep {
  const out: ReplayStep = { starts: [], ends: [] };

  if (take !== s.take) {
    s.take = take;
    s.spans = take ? spansOf(take) : new Map();
    for (const id of [...s.active]) {
      const x = s.spans.get(id);
      if (!x || !(x.startMs <= s.firedUpTo && s.firedUpTo < x.endMs)) {
        s.active.delete(id);
        out.ends.push(id);
      }
    }
  }

  for (const j of jumps) {
    if (j.kind === 'track') s.resync = 'track';
    else if (j.kind === 'seek' && s.resync !== 'track') s.resync = 'seek';
  }
  if (!t.isPlaying) return out;

  const pos = t.positionMs;
  if (s.resync === 'none') {
    if (s.lastMs === null) s.resync = 'track';
    else if (Math.abs(pos - s.lastMs) > cfg.seekThresholdMs) s.resync = 'seek';
  }
  if (s.resync === 'track') {
    // Whatever ran belongs to the song before, even on repeat-one.
    endAll(s, out);
    s.firedUpTo = -Infinity;
    if (pos > cfg.seekThresholdMs) reconcile(s, pos, cfg, out);
  } else if (s.resync === 'seek') {
    reconcile(s, pos, cfg, out);
  }
  s.resync = 'none';

  if (pos > s.firedUpTo) {
    // Ends first, so a span starting in this step is not ended in it too.
    for (const id of [...s.active]) {
      const x = s.spans.get(id);
      if (x && x.endMs <= pos) {
        s.active.delete(id);
        out.ends.push(id);
      }
    }
    for (const x of s.spans.values()) {
      if (x.startMs <= s.firedUpTo || x.startMs > pos) continue;
      if (!x.shot) s.active.add(x.span);
      out.starts.push(x);
    }
    s.firedUpTo = pos;
  }
  s.lastMs = pos;
  return out;
}

// ── Recorder ─────────
interface RecSpan {
  /** The pad span whose edges write to this one. */
  key: string;
  on: TakeEvent;
  off: TakeEvent | null;
}

export type RecorderMode = 'replace' | 'overdub';

export interface RecorderState {
  run: { kind: 'idle' } | { kind: 'armed'; mode: RecorderMode; takeId: string; name: string; createdAt: number };
  events: TakeEvent[];
  /** Events before this index are the overdub's base: replayed, not recorded, so a seek never moves them. */
  baseCount: number;
  /** Every span this recording opened, by its own id. `off` is null while held or toggled on. */
  open: Map<string, RecSpan>;
  /**
   * A pad span to the recorded span its edges write to now. Every pad span
   * gets a fresh one: pad ids restart each launch, and an overdub's base
   * already holds last session's. A seek re-points it at the span it
   * reopened, so a held pad's release closes that one, never the first.
   */
  alias: Map<string, string>;
  /** Span ids already in the take, so a fresh one never reuses an overdub base's. */
  used: Set<string>;
  counter: number;
  /** The song's grid from the last `recordEdges`, for the beats of the edges a seek or a stop adds. */
  beatOf: ((tMs: number) => number) | null;
}

export function createRecorder(): RecorderState {
  return { run: { kind: 'idle' }, events: [], baseCount: 0, open: new Map(), alias: new Map(), used: new Set(), counter: 0, beatOf: null };
}

function clear(s: RecorderState, events: TakeEvent[]): void {
  s.events = events;
  s.baseCount = events.length;
  s.open = new Map();
  s.alias = new Map();
  s.used = new Set(events.map((e) => e.span));
  s.counter = 0;
  s.beatOf = null;
}

/** Replace starts empty (the old take stays in the song's list); overdub starts from `base`'s events. */
export function armRecorder(
  s: RecorderState, mode: RecorderMode, base: Take | null, takeId: string, name: string, nowMs: number,
): void {
  s.run = { kind: 'armed', mode, takeId, name, createdAt: nowMs };
  clear(s, mode === 'overdub' && base ? [...base.events] : []);
}

function freshSpan(s: RecorderState, takeId: string): string {
  let id: string;
  do id = `${REC_SPAN_PREFIX}${takeId}-${++s.counter}`; while (s.used.has(id));
  s.used.add(id);
  return id;
}

/** Events held, plus a slot kept for the release of every span still open, so a hold never runs to the song's end for want of one. */
function held(s: RecorderState): number {
  let n = s.events.length;
  for (const r of s.open.values()) if (r.off === null) n++;
  return n;
}

const eventAt = (s: RecorderState, span: string, kind: TakeEvent['kind'], tMs: number, cue: CueSnapshot): TakeEvent =>
  ({ span, tMs, beat: s.beatOf ? s.beatOf(tMs) : 0, kind, by: 'human', cue });

/**
 * Records pad edges at their song time: `positionMs` plus the edge's beat
 * offset from now, so a quantized press lands where it plays. An `off` for a
 * span replaces any earlier one: a re-pressed tap sends a second `off` for
 * its running span at the new start. Returns 'full' once 4000 events are held;
 * past that an edge is refused, except the release of a span already open.
 */
export function recordEdges(
  s: RecorderState,
  edges: readonly PadEdge[],
  at: { positionMs: number; beatNow: number; bpm: number; beatOf: (tMs: number) => number },
): 'ok' | 'full' {
  if (s.run.kind !== 'armed') return 'ok';
  s.beatOf = at.beatOf;
  let refused = false;
  for (const edge of edges) {
    const tMs = at.positionMs + (edge.beat - at.beatNow) * 60000 / at.bpm;
    if (edge.kind === 'off') {
      const id = s.alias.get(edge.span);
      const r = id === undefined ? undefined : s.open.get(id);
      // No span: its `on` came before Record, or was refused at the cap.
      if (!r) continue;
      if (r.off) {
        r.off.tMs = tMs;
        r.off.beat = at.beatOf(tMs);
      } else {
        r.off = eventAt(s, r.on.span, 'off', tMs, edge.cue);
        s.events.push(r.off);
      }
      continue;
    }
    if (held(s) + (edge.kind === 'on' ? 2 : 1) > MAX_EVENTS_PER_TAKE) {
      refused = true;
      continue;
    }
    const id = freshSpan(s, s.run.takeId);
    const e = eventAt(s, id, edge.kind, tMs, edge.cue);
    s.events.push(e);
    if (edge.kind === 'on') {
      s.alias.set(edge.span, id);
      s.open.set(id, { key: edge.span, on: e, off: null });
    }
  }
  return refused || held(s) >= MAX_EVENTS_PER_TAKE ? 'full' : 'ok';
}

/**
 * On a seek, what the person is still playing carries on at the new position,
 * as the live cues do. Every span running at `fromMs` (held, toggled on, or a
 * tap not yet over) gets an `off` there and an `on` at `toMs` under a fresh
 * id, which its pad's later edges then write to. The recorder's own edges
 * still ahead of `fromMs` (a tap's end, a press quantized to the next bar)
 * move with the seek: live, they happen after it.
 */
export function recorderJump(s: RecorderState, j: TrackJump): void {
  if (s.run.kind !== 'armed' || j.kind !== 'seek') return;
  const running = [...s.open.values()].filter((r) => r.on.tMs <= j.fromMs && (r.off === null || r.off.tMs > j.fromMs));
  const dMs = j.toMs - j.fromMs;
  for (let i = s.baseCount; i < s.events.length; i++) {
    const e = s.events[i];
    if (e.tMs > j.fromMs) {
      e.tMs += dMs;
      if (s.beatOf) e.beat = s.beatOf(e.tMs);
    }
  }
  for (const r of running) {
    const rest = r.off;
    if (held(s) + 2 > MAX_EVENTS_PER_TAKE) {
      // No room to reopen: close it at the seek and let its pad's later edges go nowhere.
      if (rest) {
        rest.tMs = j.fromMs;
        if (s.beatOf) rest.beat = s.beatOf(j.fromMs);
      } else {
        r.off = eventAt(s, r.on.span, 'off', j.fromMs, r.on.cue);
        s.events.push(r.off);
      }
      s.alias.delete(r.key);
      continue;
    }
    const id = freshSpan(s, s.run.takeId);
    r.off = eventAt(s, r.on.span, 'off', j.fromMs, r.on.cue);
    const on = eventAt(s, id, 'on', j.toMs, r.on.cue);
    s.events.push(r.off, on);
    // A tap's end, already moved past toMs above, becomes the reopened span's.
    if (rest) rest.span = id;
    s.open.set(id, { key: r.key, on, off: rest });
    s.alias.set(r.key, id);
  }
}

/** Mirrors songs.takeSource, which this module cannot import; a check case pins the two together. */
function sourceOf(events: readonly TakeEvent[]): Take['source'] {
  let human = false, ai = false;
  for (const e of events) {
    if (e.by === 'ai') ai = true;
    else human = true;
  }
  return ai && human ? 'mix' : ai ? 'ai' : 'human';
}

/**
 * Closes what is still held or toggled on at `positionMs` (a tap keeps the
 * end it was given) and returns the take, or null with nothing recorded. The
 * events go through the injected `normalizeEvents` for the track's lanes and
 * length. The recorder is idle afterwards.
 */
export function stopRecorder(
  s: RecorderState, positionMs: number, durationMs: number,
  deps: { normalizeEvents: typeof normalizeEvents; laneIds: readonly LaneId[] },
): Take | null {
  const run = s.run;
  if (run.kind !== 'armed') return null;
  for (const r of s.open.values()) {
    if (r.off === null) {
      r.off = eventAt(s, r.on.span, 'off', positionMs, r.on.cue);
      s.events.push(r.off);
    }
  }
  const raw = s.events;
  s.run = { kind: 'idle' };
  clear(s, []);
  if (raw.length === 0) return null;
  const events = deps.normalizeEvents(raw, durationMs, deps.laneIds);
  if (events.length === 0) return null;
  return { id: run.takeId, name: run.name, source: sourceOf(events), events, createdAt: run.createdAt };
}

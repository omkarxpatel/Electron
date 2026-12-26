import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LANES } from '../director';
import { resolveTarget } from '../mixer';
import { emptyTargetLine, type PerformApi } from '../perform/usePerform';
import { newTakeIdentity, writeAiCues, type ShowRuntime } from '../showRuntime';
import { activeTake } from '../songs';
import type { SongsApi } from '../songStore';
import {
  addBlock, blocksToEvents, deleteBlock, MIN_BLOCK_MS, moveBlock, pushUndo, resizeBlock, setBlockTime, snapMs, takeBlocks,
  type BeatGrid, type Block, type Snap,
} from '../takeEdit';
import { trackTimeAt } from '../trackClock';
import type { CueLook, LaneId, PadCue, SongDoc, SongMeta, Stage, Take, TakeEvent } from '../types';
import type { LiveShowState } from '../useLiveShow';
import {
  drawPlayhead, drawTimeline, hitTimeline, labelWidthFor, LANES_Y_PX, msOfX, ROW_H_PX, timelineHeightPx, xOfMs, type TimelineView,
} from './drawTimeline';
import { Inspector } from './Inspector';

// ── Constants ─────────
/** 40 px a second: a beat at 120 BPM is 20 px, wide enough to grab and to snap by eye. */
const DEFAULT_PX_PER_MS = 0.04;
const MAX_PX_PER_MS = 0.4;
const ZOOM_STEP = 1.5;
/** Trackpads send many small wheel deltas; a fixed factor per event zoomed far too fast. */
const WHEEL_ZOOM_PER_PX = 0.002;
/** How far before the playhead (or a song's first cue) the view opens, and lands when it follows. */
const LEAD_IN_MS = 2000;
/** A press that moves less than this is a click: selecting a block must not nudge it. */
const DRAG_START_PX = 3;
/** The playhead this close to the right edge pages the view on. */
const FOLLOW_MARGIN_PX = 24;
/** trackClock.SEEK_THRESHOLD_MS: a playhead that moves further than this at once was seeked, not played. */
const SEEK_MS = 1500;
/** The view never zooms out past this, so a song with no length still has a timeline to look at. */
const MIN_SPAN_MS = 10000;
/** Matches takeEdit's no-grid beat: a pad's length in beats still means something without a grid. */
const NO_GRID_MS_PER_BEAT = 500;
const HEIGHT_PX = timelineHeightPx(LANES.length);
const SNAPS: readonly (readonly [Snap, string])[] = [['beat', 'Beat'], ['bar', 'Bar'], ['off', 'Off']];
/** Inputs that take no typing, so ⌘Z there is the timeline's; in a text field it is the field's own undo. */
const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']);

// ── Types ─────────
/**
 * `created` is a take the timeline made, by a first cue or by Write AI cues:
 * undoing it removes the take and puts back the one that was active, so
 * undoing an AI show leaves the take you had playing, not "no take".
 */
type UndoStep = { kind: 'events'; takeId: string; events: TakeEvent[] } | { kind: 'created'; takeId: string; wasActive: string | null };
type Drag =
  | { kind: 'block'; mode: 'move' | 'start' | 'end'; span: string; x0: number; base: readonly Block[]; moved: boolean }
  | { kind: 'preview' };

const NO_STEPS: readonly UndoStep[] = [];
/** The steps and the song and take they were made on. */
type Undo = { trackId: string | null; takeId: string | null; steps: readonly UndoStep[] };
const NO_UNDO: Undo = { trackId: null, takeId: null, steps: NO_STEPS };
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const songLabel = (title: string, artist: string): string => `${title || 'Untitled'}${artist ? ` · ${artist}` : ''}`;
const typing = (el: Element | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || el instanceof HTMLTextAreaElement
    || (el instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(el.type)));

let spanSeq = 0;
/** Unique against every recorded span ('rec-…') and pad span ('span-…'): the mixer keys cues by it. */
const newSpan = (): string => `tl-${Date.now().toString(36)}-${(++spanSeq).toString(36)}`;

export interface TimelineDockProps {
  rt: ShowRuntime;
  /** For what a picked cue's group or item still names on this stage. */
  stage: Stage;
  songs: SongsApi;
  perform: PerformApi;
  show: LiveShowState;
  /** Output mode: kept mounted, so zoom and undo survive it, but hidden and not drawing. */
  hidden: boolean;
}

export function TimelineDock({ rt, stage, songs, perform, show, hidden }: TimelineDockProps) {
  // ── Which song ─────────
  const meta = rt.meta;
  const currentId = meta?.trackId ?? null;
  const [pick, setPick] = useState<string | null>(null);
  const has = (id: string): boolean => Object.prototype.hasOwnProperty.call(songs.store.songs, id);
  // A picked song that was forgotten falls back to the one playing.
  const shownId = pick !== null && (pick === currentId || has(pick)) ? pick : currentId;
  const doc = shownId !== null && has(shownId) ? songs.store.songs[shownId] : null;
  const isCurrent = shownId !== null && shownId === currentId;
  const take = doc ? activeTake(doc) : null;
  // The take's own length when it has one: it was recorded, and is clamped, against that.
  const durationMs = take?.durationMs ?? doc?.durationMs ?? (isCurrent && meta ? meta.durationMs : 0);
  const bpm = doc?.bpm ?? null, phase = doc?.beatPhaseMs ?? null;
  const grid = useMemo<BeatGrid | null>(() => (bpm !== null && phase !== null ? { bpm, beatPhaseMs: phase } : null), [bpm, phase]);
  const blocks = useMemo(() => (take ? takeBlocks(take.events) : []), [take]);
  const playing = isCurrent && show.time?.trackId === shownId && show.time.isPlaying;
  const title = isCurrent && meta?.title ? meta.title : doc?.title ?? '';
  const artist = isCurrent && meta?.artist ? meta.artist : doc?.artist ?? '';
  const others = Object.values(songs.store.songs).filter((d) => d.trackId !== currentId).sort((a, b) => b.playedAt - a.playedAt);
  // A save that must make room never removes the take on screen; another song picked here is usually an old one, first in line.
  const { setShown } = songs;
  useEffect(() => {
    setShown(shownId);
  }, [setShown, shownId]);
  useEffect(() => () => setShown(null), [setShown]);

  // ── Editing state ─────────
  const [snap, setSnap] = useState<Snap>('beat');
  const effSnap: Snap = grid ? snap : 'off';
  const [sel, setSel] = useState<string | null>(null);
  const [dragBlocks, setDragBlocks] = useState<readonly Block[] | null>(null);
  const shown = dragBlocks ?? blocks;
  const selBlock = sel === null ? null : shown.find((b) => b.span === sel) ?? null;
  // A cue whose group or item is gone lights nothing; the pads' own line says why.
  const selWhy = selBlock ? emptyTargetLine(selBlock.cue.target, resolveTarget(stage, selBlock.cue.target, LANES)) : null;
  const [addLane, setAddLane] = useState<LaneId | null>(null);
  const [addPadId, setAddPadId] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo>(NO_UNDO);
  // Per song and per take: the steps name the take they were made on, and ⌘Z
  // after another take became active rewrote that one, out of sight, up to 50 steps back.
  const takeId = take?.id ?? null;
  const steps = undo.trackId === shownId && undo.takeId === takeId ? undo.steps : NO_STEPS;
  // Dropped, not just hidden: choosing that take again would bring back steps
  // from before whatever happened to it in between.
  useEffect(() => {
    if (steps === NO_STEPS && undo.steps.length > 0) setUndo(NO_UNDO);
  }, [steps, undo.steps.length]);
  /** The last edit's coalescing key: one slider drag is one undo step, not sixty. */
  const lastCoalesce = useRef<string | null>(null);

  // ── View ─────────
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const viewRef = useRef({ ms0: 0, pxPerMs: DEFAULT_PX_PER_MS });
  const [, setZoomRev] = useState(0);
  const drag = useRef<Drag | null>(null);
  const dragBlocksRef = useRef<readonly Block[] | null>(null);
  const hover = useRef<string | null>(null);
  /** Whether the playhead was on screen last frame: only then does it page the view along. */
  const phOnScreen = useRef(true);
  /** Where the playhead was last drawn, to tell a seek from playing on. */
  const lastPh = useRef<number | null>(null);

  const lanesW = Math.max(50, width - labelWidthFor(width));
  const minPxPerMs = lanesW / Math.max(durationMs, MIN_SPAN_MS);
  /** Clamped in place, so drawing, hit-testing and the data attributes all read one view. */
  const view = (): TimelineView => {
    const v = viewRef.current;
    v.pxPerMs = clamp(v.pxPerMs, minPxPerMs, MAX_PX_PER_MS);
    v.ms0 = clamp(v.ms0, 0, Math.max(0, Math.max(durationMs, MIN_SPAN_MS) - lanesW / v.pxPerMs));
    return { ms0: v.ms0, pxPerMs: v.pxPerMs, labelW: labelWidthFor(width), width };
  };
  const dpr = (): number => Math.min(window.devicePixelRatio || 1, 2);

  // ── Painting ─────────
  const size = (c: HTMLCanvasElement): void => {
    const w = Math.round(width * dpr()), h = Math.round(HEIGHT_PX * dpr());
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  };
  const paintBlocks = (): void => {
    const c = canvasRef.current, ctx = c?.getContext('2d');
    if (!c || !ctx || hidden || width <= 0) return;
    size(c);
    const v = view();
    const ghost = dragBlocks && drag.current?.kind === 'block' ? blocks.find((b) => b.span === sel) ?? null : null;
    const r = drawTimeline(ctx, {
      view: v, height: HEIGHT_PX, dpr: dpr(), lanes: LANES, blocks: shown, selSpan: sel, hoverSpan: hover.current, ghost,
      sections: doc?.sections ?? [], grid, durationMs,
    });
    // The harness turns times into pixels with these: the same numbers the drawing used.
    c.dataset.ms0 = String(v.ms0);
    c.dataset.pxPerMs = String(v.pxPerMs);
    c.dataset.labelW = String(v.labelW);
    c.dataset.lanesY = String(LANES_Y_PX);
    c.dataset.rowH = String(ROW_H_PX);
    c.dataset.sections = String(r.sections);
  };
  const paintPlayhead = (): void => {
    const o = overlayRef.current, c = canvasRef.current, ctx = o?.getContext('2d');
    if (!o || !c || !ctx || hidden || width <= 0) return;
    size(o);
    const t = isCurrent ? trackTimeAt(rt.track, Date.now()) : null;
    const ph = t && t.trackId === shownId ? t.positionMs : null;
    let v = view();
    if (ph !== null && !drag.current) {
      const x = xOfMs(v, ph), on = x >= v.labelW && x <= width - FOLLOW_MARGIN_PX;
      // Pages on when the playhead walks off the right, and goes to it when a
      // seek lands it off screen. A view scrolled away on purpose stays put.
      const seeked = lastPh.current !== null && Math.abs(ph - lastPh.current) > SEEK_MS;
      if (!on && ((playing && phOnScreen.current && x > width - FOLLOW_MARGIN_PX) || seeked)) {
        viewRef.current.ms0 = ph - LEAD_IN_MS;
        paintBlocks();
        v = view();
        phOnScreen.current = true;
      } else phOnScreen.current = on;
    }
    lastPh.current = ph;
    drawPlayhead(ctx, { view: v, height: HEIGHT_PX, dpr: dpr(), playheadMs: ph, previewMs: isCurrent ? rt.previewMs : null });
    if (ph === null) delete c.dataset.playheadMs;
    else c.dataset.playheadMs = String(Math.round(ph));
  };
  const paint = (): void => {
    paintBlocks();
    paintPlayhead();
  };
  /** The latest render's functions, for listeners added once: a stale one would draw an old take. */
  const latest = useRef({ paint, paintPlayhead, view, zoomAt: (_f: number, _ms?: number) => {}, undo: () => {} });

  // ── Song changes ─────────
  // A layout effect, and ahead of the paint below: run after it, the canvas
  // showed the old song's view while presses were tested against the new one.
  useLayoutEffect(() => {
    setSel(null);
    setDragBlocks(null);
    dragBlocksRef.current = null;
    drag.current = null;
    lastCoalesce.current = null;
    const t = isCurrent ? trackTimeAt(rt.track, Date.now()) : null;
    viewRef.current.ms0 = Math.max(0, (t?.positionMs ?? blocks[0]?.startMs ?? 0) - LEAD_IN_MS);
    phOnScreen.current = true;
    lastPh.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId]);

  // Every render draws: a render is a change to something drawn.
  useLayoutEffect(() => paint());

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => setWidth(box.clientWidth));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  // While the song plays, and only then, the playhead follows it. Paused, a render redraws it.
  useEffect(() => {
    if (hidden || !playing) return;
    let raf = requestAnimationFrame(function tick() {
      latest.current.paintPlayhead();
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [hidden, playing]);

  // The preview is of the song that is playing, and only while the dock shows
  // it. Held through Output mode (which hides the dock) or onto the next track,
  // it reached the projector: a paused song showing a moment nobody chose.
  useEffect(() => {
    if (!isCurrent || hidden) rt.previewMs = null;
  }, [isCurrent, hidden, rt]);
  useEffect(() => () => {
    rt.previewMs = null;
  }, [rt, currentId]);

  // ── Edits ─────────
  const pushStep = (step: UndoStep): void =>
    // Keyed to the step's own take: a first cue or Write AI cues makes a new take active in the same render.
    setUndo((u) => ({ trackId: shownId, takeId: step.takeId, steps: pushUndo(u.trackId === shownId && u.takeId === step.takeId ? u.steps : [], step) }));

  /** What the song is called and how long it is, for a take the timeline starts. */
  const songMeta = (): SongMeta | null => {
    if (isCurrent && meta) return meta;
    return doc ? { trackId: doc.trackId, title: doc.title, artist: doc.artist, durationMs: doc.durationMs } : null;
  };

  /**
   * Every edit lands here: the previous events go on the undo stack, then
   * the new ones are saved. Read from the latest store rather than the last
   * render, so two edits in one tick never undo to the wrong events.
   */
  const commit = (next: readonly Block[], coalesce: string | null = null): void => {
    if (shownId === null) return;
    const d = songs.doc(shownId);
    const t = d ? activeTake(d) : null;
    const events = blocksToEvents(next, grid);
    if (t) {
      if (coalesce === null || coalesce !== lastCoalesce.current) pushStep({ kind: 'events', takeId: t.id, events: t.events });
      songs.setEvents(shownId, t.id, events);
    } else {
      const m = songMeta();
      if (!m) return;
      const now = Date.now();
      const created: Take = { ...newTakeIdentity(d, now), source: 'human', events, createdAt: now };
      songs.saveTake(m, created, grid);
      pushStep({ kind: 'created', takeId: created.id, wasActive: null });
    }
    lastCoalesce.current = coalesce;
  };

  const undoLast = (): void => {
    if (shownId === null || steps.length === 0) return;
    const step = steps[steps.length - 1];
    setUndo({ trackId: shownId, takeId, steps: steps.slice(0, -1) });
    lastCoalesce.current = null;
    if (step.kind === 'events') songs.setEvents(shownId, step.takeId, step.events);
    else {
      songs.deleteTake(shownId, step.takeId);
      songs.setActiveTake(shownId, step.wasActive);
    }
  };

  const onTime = (startMs: number, lengthMs: number | null): void => {
    if (sel !== null) commit(setBlockTime(blocks, sel, startMs, lengthMs, durationMs));
  };
  const onLook = (patch: Partial<CueLook>): void => {
    if (sel === null) return;
    const next = blocks.map((b) => (b.span === sel ? { ...b, by: 'human' as const, cue: { ...b.cue, look: { ...b.cue.look, ...patch } } } : b));
    commit(next, `look:${sel}:${Object.keys(patch).join()}`);
  };
  const deleteSel = (): void => {
    if (sel === null || !blocks.some((b) => b.span === sel)) return;
    commit(deleteBlock(blocks, sel));
    setSel(null);
  };

  // ── Write AI cues ─────────
  // On the song shown, which need not be the one playing. A new take, so the
  // take someone made is kept; Undo removes it, as it does a first cue's take.
  /** The doc a bake came back empty for: a click that did nothing must say so, until the song learns more. */
  const [noBakeFor, setNoBakeFor] = useState<SongDoc | null>(null);
  const writeAi = (): void => {
    const d = shownId === null ? null : songs.doc(shownId), m = songMeta();
    if (!d || !m) return;
    const t = writeAiCues(songs, m, d, Date.now());
    if (!t) {
      setNoBakeFor(d);
      return;
    }
    pushStep({ kind: 'created', takeId: t.id, wasActive: d.activeTakeId });
    lastCoalesce.current = null;
    setSel(null);
  };
  const canWriteAi = doc !== null && grid !== null && doc.sections.length > 0 && doc !== noBakeFor;

  // ── Adding ─────────
  const allPads = perform.store.banks.flatMap((b) => b.pads);
  const lanePads = (lane: LaneId): PadCue[] => allPads.filter((p) => p.target.lane === lane);
  const padFor = (lane: LaneId): PadCue | null => {
    const pads = lanePads(lane);
    return (lane === addLane ? pads.find((p) => p.id === addPadId) : undefined) ?? pads[0] ?? null;
  };
  const chooseLane = (lane: LaneId): void => {
    if (lane === addLane) return;
    setAddLane(lane);
    setAddPadId(lanePads(lane)[0]?.id ?? null);
  };
  const addAt = (lane: LaneId, ms: number, free: boolean): void => {
    const pad = padFor(lane);
    if (!pad || durationMs <= 0) return;
    const shot = pad.trigger === 'shot';
    // A pad's length is in beats for every trigger: a hold or toggle has no length of its own to copy.
    const len = shot ? 0 : Math.max(MIN_BLOCK_MS, pad.lengthBeats * (grid ? 60000 / grid.bpm : NO_GRID_MS_PER_BEAT));
    const at = snapMs(Math.round(ms), free ? 'off' : effSnap, grid);
    const startMs = clamp(at, 0, Math.max(0, durationMs - len));
    const b: Block = {
      span: newSpan(), lane, startMs, endMs: Math.min(durationMs, startMs + len), shot, by: 'human',
      // A copy, as a recorded take keeps one: editing the pad later never rewrites the take.
      cue: { padId: pad.id, name: pad.name, color: pad.color, target: { ...pad.target }, look: { ...pad.look } },
    };
    commit(addBlock(blocks, b));
    setSel(b.span);
  };

  // ── Zoom and scroll ─────────
  const zoomAt = (f: number, anchorMs?: number): void => {
    const v0 = view(), a = anchorMs ?? v0.ms0 + lanesW / v0.pxPerMs / 2, xA = xOfMs(v0, a);
    const v = viewRef.current;
    v.pxPerMs = clamp(v.pxPerMs * f, minPxPerMs, MAX_PX_PER_MS);
    // The time under the anchor stays under it.
    v.ms0 = a - (xA - v0.labelW) / v.pxPerMs;
    setZoomRev((n) => n + 1);
    paint();
  };
  latest.current = { paint, paintPlayhead, view, zoomAt, undo: undoLast };

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent): void => {
      const L = latest.current, v = L.view();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        L.zoomAt(Math.exp(-e.deltaY * WHEEL_ZOOM_PER_PX), msOfX(v, e.offsetX));
        return;
      }
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      // A plain vertical wheel is left to scroll the page.
      if (!dx) return;
      e.preventDefault();
      viewRef.current.ms0 = v.ms0 + dx / v.pxPerMs;
      L.paint();
    };
    // Not passive: zooming must stop the page zooming, and scrolling the page scrolling.
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.code !== 'KeyZ' || typing(document.activeElement)) return;
      e.preventDefault();
      latest.current.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden]);

  // ── Pointer ─────────
  const at = (e: React.PointerEvent | React.MouseEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const canPreview = (): boolean => isCurrent && trackTimeAt(rt.track, Date.now())?.isPlaying === false;
  const setPreview = (ms: number): void => {
    rt.previewMs = Math.round(clamp(ms, 0, durationMs));
    paintPlayhead();
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    const h = hitTimeline(view(), LANES, shown, sel, x, y);
    if (h.kind === 'block') {
      setSel(h.span);
      chooseLane(h.lane);
      drag.current = { kind: 'block', mode: h.edge ?? 'move', span: h.span, x0: x, base: blocks, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (h.kind === 'ruler') {
      if (!canPreview()) return;
      drag.current = { kind: 'preview' };
      setPreview(h.ms);
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      setSel(null);
      if (h.kind === 'lane') chooseLane(h.lane);
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const [x, y] = at(e), d = drag.current, v = view();
    if (!d) {
      const h = hitTimeline(v, LANES, shown, sel, x, y);
      const span = h.kind === 'block' ? h.span : null;
      e.currentTarget.style.cursor = h.kind === 'block' ? (h.edge ? 'ew-resize' : 'grab')
        : h.kind === 'lane' ? 'crosshair' : h.kind === 'ruler' && canPreview() ? 'pointer' : 'default';
      if (span !== hover.current) {
        hover.current = span;
        paintBlocks();
      }
      return;
    }
    if (d.kind === 'preview') {
      setPreview(msOfX(v, x));
      return;
    }
    const dx = x - d.x0;
    if (!d.moved && Math.abs(dx) < DRAG_START_PX) return;
    d.moved = true;
    e.currentTarget.style.cursor = d.mode === 'move' ? 'grabbing' : 'ew-resize';
    // Whole milliseconds: a free drag lands on a time someone can type back.
    const dMs = Math.round(dx / v.pxPerMs), s = e.altKey ? 'off' : effSnap;
    const b0 = d.base.find((b) => b.span === d.span);
    if (!b0) return;
    const next = d.mode === 'move'
      ? moveBlock(d.base, d.span, dMs, s, grid, durationMs)
      : resizeBlock(d.base, d.span, d.mode, (d.mode === 'start' ? b0.startMs : b0.endMs) + dMs, s, grid, durationMs);
    dragBlocksRef.current = next;
    setDragBlocks(next);
  };
  const endDrag = (keep: boolean): void => {
    const d = drag.current, next = dragBlocksRef.current;
    drag.current = null;
    dragBlocksRef.current = null;
    if (keep && d?.kind === 'block' && d.moved && next) {
      const a = d.base.find((b) => b.span === d.span), z = next.find((b) => b.span === d.span);
      // Snapped back to where it was: nothing changed, so no undo step and no save.
      if (a && z && (a.startMs !== z.startMs || a.endMs !== z.endMs)) commit(next);
    }
    setDragBlocks(null);
  };
  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const [x, y] = at(e);
    const h = hitTimeline(view(), LANES, shown, sel, x, y);
    if (h.kind === 'lane') addAt(h.lane, h.ms, e.altKey);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>): void => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selBlock) {
      e.preventDefault();
      deleteSel();
    } else if (e.key === 'Escape' && sel !== null) setSel(null);
  };

  // ── Render ─────────
  const v = viewRef.current;
  const pads = addLane ? lanePads(addLane) : [];
  const banksWithPads = addLane ? perform.store.banks.filter((b) => b.pads.some((p) => p.target.lane === addLane)) : [];
  const addPad = addLane ? padFor(addLane) : null;
  const laneName = LANES.find((l) => l.id === addLane)?.name ?? '';
  return (
    <section id="timeline" className="tl-dock" aria-label="Timeline" hidden={hidden} style={{ '--tl-h': `${HEIGHT_PX + 2}px` } as React.CSSProperties}>
      <div className="tl-bar">
        <label className="tl-f tl-song">
          <span>Song</span>
          <select id="tl-track" value={shownId ?? ''} disabled={shownId === null} onChange={(e) => setPick(e.target.value || null)}>
            {shownId === null && <option value="">No songs yet</option>}
            {currentId !== null && (
              <optgroup label="Playing now">
                <option value={currentId}>{songLabel(meta?.title || doc?.title || '', meta?.artist || doc?.artist || '')}</option>
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Other songs">
                {others.map((d) => <option key={d.trackId} value={d.trackId}>{songLabel(d.title, d.artist)}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <label className="tl-f">
          <span>Snap</span>
          <select id="tl-snap" value={effSnap} disabled={!grid} onChange={(e) => setSnap(e.target.value as Snap)}>
            {SNAPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="tl-f tl-pad">
          <span>Add from</span>
          <select id="tl-pad" value={addPad?.id ?? ''} disabled={pads.length === 0} onChange={(e) => setAddPadId(e.target.value)}>
            {addLane === null && <option value="">Click a lane first</option>}
            {addLane !== null && pads.length === 0 && <option value="">No pads play {laneName}</option>}
            {banksWithPads.map((b) => (
              <optgroup key={b.name} label={b.name}>
                {b.pads.filter((p) => p.target.lane === addLane).map((p) => <option key={p.id} value={p.id}>{p.name || 'Pad'}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="tl-f">
          <span id="tl-zoom-l">Zoom</span>
          <div className="seg" role="group" aria-labelledby="tl-zoom-l">
            <button className="btn" id="tl-zout" aria-label="Zoom out" disabled={v.pxPerMs <= minPxPerMs} onClick={() => zoomAt(1 / ZOOM_STEP)}>−</button>
            <button className="btn" id="tl-zin" aria-label="Zoom in" disabled={v.pxPerMs >= MAX_PX_PER_MS} onClick={() => zoomAt(ZOOM_STEP)}>+</button>
          </div>
        </div>
        <button className="btn tl-undo" id="tl-undo" disabled={steps.length === 0} onClick={undoLast}>Undo</button>
      </div>
      <div className="tl-hints" id="tl-hints">
        <p>
          <b>Song</b> Whose take you're editing; only the song playing shows the playhead.{' '}
          <b>Snap</b> Drags snap to the song's beat or bar; hold Alt to place freely.{grid ? '' : ' This song has no beat grid yet, so nothing snaps.'}{' '}
          <b>Add from</b> Double-click a lane to add this pad's cue there.
        </p>
        <p>
          <b>Zoom</b> ⌘ or Ctrl and the wheel zoom where you point; Shift and the wheel scroll.{' '}
          <b>Undo</b> Takes back your last change, as ⌘Z does.{' '}
          <b>Preview</b> While the song is paused, click the time ruler to see the stage there.
        </p>
      </div>
      {shownId !== null && !take && (
        <p className="hint tl-empty" id="tl-empty">This song has no take yet. Double-click a lane to start one, or record one in the Perform tab.</p>
      )}
      <div className="tl-row">
        <div className="tl-box" ref={boxRef}>
          <canvas
            id="tl" ref={canvasRef} tabIndex={0} style={{ height: HEIGHT_PX }}
            aria-label="This song's take, one lane for each kind of equipment. Click a cue to pick it, drag it to move it, or drag its ends to resize it. Delete removes the picked cue. Double-click an empty spot in a lane to add one."
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={() => endDrag(true)} onPointerCancel={() => endDrag(false)}
            onPointerLeave={() => {
              if (hover.current !== null && !drag.current) {
                hover.current = null;
                paintBlocks();
              }
            }}
            onDoubleClick={onDoubleClick} onKeyDown={onKeyDown}
          />
          <canvas className="tl-ph" ref={overlayRef} aria-hidden="true" style={{ height: HEIGHT_PX }} />
        </div>
        <Inspector
          block={selBlock} why={selWhy} title={title} artist={artist} doc={doc} take={take} grid={grid}
          onTime={onTime} onLook={onLook} onDelete={deleteSel}
          onForget={doc ? () => {
            songs.forget(doc.trackId);
            // Its steps name takes that are gone; the song playing on keeps its id, so they would linger.
            setUndo(NO_UNDO);
          } : null}
          learn={perform.store.learn} onLearn={perform.setLearn} onWriteAi={canWriteAi ? writeAi : null}
        />
      </div>
    </section>
  );
}

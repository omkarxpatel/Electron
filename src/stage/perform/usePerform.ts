import { useCallback, useEffect, useRef, useState } from 'react';
import { LANES } from '../director';
import { resolveTarget } from '../mixer';
import {
  BANK_COUNT, blocksPadKeys, isReservedKey, keyLabel, LANE_COLORS, padDown, padUp, PADS_PER_BANK, PERFORM_KEY,
  releaseAll, sanitizePerform,
} from '../perform';
import type { ShowRuntime } from '../showRuntime';
import type { CueTarget, LaneModes, PadCue, PadEdge, PerformStore, Stage } from '../types';

// ── Constants ─────────
const SAVE_DEBOUNCE_MS = 500;
const LANE_IDS = LANES.map((l) => l.id);
/**
 * Word for word songStore's, so StageApp shows one line when both fail at
 * once. The pads are a few KB: when this fails, the songs filled the storage
 * the main window shares, and deleting takes is what frees it.
 */
const SAVE_FAILED = "Couldn't save: storage is full. The main window's settings may not save either until you delete some takes.";
/** Held alone while binding, these are half a chord, not the key someone means to bind. */
const MODIFIER_CODES: ReadonlySet<string> = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'Fn',
]);

// ── Types ─────────
/**
 * Where a notice came from decides what clears it: a save notice goes when a
 * save works, a key notice when binding ends, a target notice when a pad that
 * lights something is pressed.
 */
type Notice = { kind: 'load' | 'save' | 'key' | 'target'; text: string };

export interface PerformApi {
  store: PerformStore;
  /** The pads of the bank you're on. */
  pads: PadCue[];
  notice: string | null;
  bindingPadId: string | null;
  setBank(i: number): void;
  setModes(m: LaneModes): void;
  setLearn(on: boolean): void;
  addPad(): void;
  updatePad(id: string, patch: Partial<PadCue>): void;
  duplicatePad(id: string): void;
  movePad(id: string, by: -1 | 1): void;
  deletePad(id: string): void;
  press(pad: PadCue, edge: 'down' | 'up', repeat?: boolean): void;
  startBinding(padId: string | null): void;
}

// ── Helpers ─────────
/** Why a pad lights nothing, or null when it lights something. */
export function emptyTargetLine(target: CueTarget, itemIds: readonly string[] | null): string | null {
  if (itemIds === null || itemIds.length > 0) return null;
  if (target.kind === 'group') return `Nothing on this stage is in ${target.group}.`;
  if (target.kind === 'item') return 'That item is no longer on this stage.';
  return null;
}

/** Whatever is stored, cleaned. Never throws: garbage reads as corrupt and gives the built-in pads. */
function load(): { store: PerformStore; notice: string | null } {
  let text: string | null = null;
  try {
    text = localStorage.getItem(PERFORM_KEY);
  } catch {
    /* no storage at all: the built-in pads, and the first save will say so */
  }
  let raw: unknown = null;
  if (text !== null) {
    try {
      raw = JSON.parse(text);
    } catch {
      // Unparseable text is handed on as a string, which sanitize reports as corrupt.
      raw = text;
    }
  }
  return sanitizePerform(raw, LANE_IDS);
}

let idSeq = 0;
function newPadId(s: PerformStore): string {
  // Unique across every bank: a hold is keyed by pad id, so two pads sharing one would release each other.
  const taken = new Set(s.banks.flatMap((b) => b.pads.map((p) => p.id)));
  let id: string;
  do id = `pad-${Date.now().toString(36)}-${(++idSeq).toString(36)}`; while (taken.has(id));
  return id;
}

const withPads = (s: PerformStore, bank: number, fn: (pads: PadCue[]) => PadCue[]): PerformStore => ({
  ...s, banks: s.banks.map((b, i) => (i === bank ? { ...b, pads: fn(b.pads) } : b)),
});

const bankOf = (s: PerformStore, id: string): number => s.banks.findIndex((b) => b.pads.some((p) => p.id === id));

// ── Hook ─────────
/** `onRecord` is what R does: start or stop a take. */
export function usePerform(rt: ShowRuntime, stage: Stage, onRecord: () => void): PerformApi {
  const loaded = useRef<{ store: PerformStore; notice: string | null } | null>(null);
  if (loaded.current === null) loaded.current = load();
  const [store, setStore] = useState<PerformStore>(loaded.current.store);
  const [notice, setNotice] = useState<Notice | null>(
    loaded.current.notice ? { kind: 'load', text: loaded.current.notice } : null,
  );
  const [bindingPadId, setBindingPadId] = useState<string | null>(null);
  const pads = store.banks[store.bank].pads;

  // Read by the window listeners, which are added once.
  const storeRef = useRef(store);
  storeRef.current = store;
  const padsRef = useRef(pads);
  padsRef.current = pads;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const bindingRef = useRef(bindingPadId);
  bindingRef.current = bindingPadId;
  const onRecordRef = useRef(onRecord);
  onRecordRef.current = onRecord;

  // The loop reads modes and Learn from the runtime, so changing one needs no render of the show.
  useEffect(() => {
    rt.modes = store.modes;
  }, [rt, store.modes]);
  useEffect(() => {
    rt.learn = store.learn;
  }, [rt, store.learn]);

  // ── Saving ─────────
  const timer = useRef(0);
  const dirty = useRef(false);
  const write = useCallback(() => {
    timer.current = 0;
    if (!dirty.current) return;
    try {
      localStorage.setItem(PERFORM_KEY, JSON.stringify(storeRef.current));
      // Only now: cleared before the write, a failed one was never tried again on pagehide.
      dirty.current = false;
      setNotice((n) => (n?.kind === 'save' || n?.kind === 'load' ? null : n));
    } catch {
      // Quota or a disabled store: the pads last until the window closes, and
      // the person is told so. Still dirty, so pagehide tries once more.
      setNotice({ kind: 'save', text: SAVE_FAILED });
    }
  }, []);
  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    write();
  }, [write]);

  useEffect(() => {
    // What was loaded is already what is stored; writing it back would only replace a corrupt store unasked.
    if (store === loaded.current?.store) return;
    dirty.current = true;
    if (!timer.current) timer.current = window.setTimeout(write, SAVE_DEBOUNCE_MS);
  }, [store, write]);

  useEffect(() => {
    // A reload inside the debounce window must not lose the last edit.
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  // ── Banks and modes ─────────
  const setBank = useCallback((i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= BANK_COUNT) return;
    setStore((s) => (s.bank === i ? s : { ...s, bank: i }));
  }, []);
  const setModes = useCallback((m: LaneModes) => setStore((s) => ({ ...s, modes: m })), []);
  const setLearn = useCallback((on: boolean) => setStore((s) => (s.learn === on ? s : { ...s, learn: on })), []);

  // ── Pad edits ─────────
  const addPad = useCallback(() => {
    setStore((s) => {
      if (s.banks[s.bank].pads.length >= PADS_PER_BANK) return s;
      const pad: PadCue = {
        id: newPadId(s), name: 'New pad', color: LANE_COLORS.lasers, key: null,
        target: { kind: 'lane', lane: 'lasers' },
        look: { pat: 'fixture', pal: 'song', lvl: 1, content: 'fixture', speed: 1 },
        trigger: 'tap', lengthBeats: 8, quantize: 'beat',
      };
      return withPads(s, s.bank, (p) => [...p, pad]);
    });
  }, []);

  const updatePad = useCallback((id: string, patch: Partial<PadCue>) => {
    setStore((s) => {
      const b = bankOf(s, id);
      return b < 0 ? s : withPads(s, b, (p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    });
  }, []);

  const duplicatePad = useCallback((id: string) => {
    setStore((s) => {
      const b = bankOf(s, id);
      if (b < 0 || s.banks[b].pads.length >= PADS_PER_BANK) return s;
      const id2 = newPadId(s);
      return withPads(s, b, (p) => {
        const i = p.findIndex((x) => x.id === id);
        const src = p[i];
        // No key: two pads on one key is a conflict where only the first fires.
        const copy: PadCue = { ...src, id: id2, key: null, target: { ...src.target }, look: { ...src.look } };
        return [...p.slice(0, i + 1), copy, ...p.slice(i + 1)];
      });
    });
  }, []);

  const movePad = useCallback((id: string, by: -1 | 1) => {
    setStore((s) => {
      const b = bankOf(s, id);
      if (b < 0) return s;
      const p = s.banks[b].pads, i = p.findIndex((x) => x.id === id), j = i + by;
      if (j < 0 || j >= p.length) return s;
      return withPads(s, b, (q) => {
        const n = [...q];
        [n[i], n[j]] = [n[j], n[i]];
        return n;
      });
    });
  }, []);

  const emit = useCallback((edges: readonly PadEdge[]) => {
    if (edges.length > 0) rt.onEdges?.(edges);
  }, [rt]);

  const deletePad = useCallback((id: string) => {
    const s = storeRef.current, b = bankOf(s, id);
    if (b < 0) return;
    const pad = s.banks[b].pads.find((x) => x.id === id)!;
    // A held or toggled pad that is deleted has no button left to turn it off:
    // end it now, or its lane stays lit until the window closes.
    const open = rt.live.open.get(id);
    if (open && open.cue.endBeat === Infinity) {
      const beat = rt.now.beat;
      emit(open.trigger === 'toggle'
        ? padDown(rt.live, { ...pad, trigger: 'toggle', quantize: 'off' }, beat, null, false)
        : padUp(rt.live, pad, beat));
    }
    if (bindingRef.current === id) setBindingPadId(null);
    setStore((st) => withPads(st, b, (p) => p.filter((x) => x.id !== id)));
  }, [rt, emit]);

  // ── Playing ─────────
  const press = useCallback((pad: PadCue, edge: 'down' | 'up', repeat = false) => {
    const beat = rt.now.beat;
    if (edge === 'up') {
      emit(padUp(rt.live, pad, beat));
      return;
    }
    const ids = resolveTarget(stageRef.current, pad.target, LANES);
    emit(padDown(rt.live, pad, beat, ids, repeat));
    if (repeat) return;
    // A pad whose group or item is gone lights nothing; say why rather than look broken.
    const why = emptyTargetLine(pad.target, ids);
    setNotice((n) => (why ? (n?.text === why ? n : { kind: 'target', text: why }) : n?.kind === 'target' ? null : n));
  }, [rt, emit]);

  const startBinding = useCallback((padId: string | null) => {
    setBindingPadId(padId);
    setNotice((n) => (n?.kind === 'key' ? null : n));
  }, []);

  // ── Keys ─────────
  useEffect(() => {
    /** The pad each held key pressed, so a bank switch mid-hold still releases it. */
    const held = new Map<string, PadCue>();
    const endBinding = (): void => {
      setBindingPadId(null);
      setNotice((n) => (n?.kind === 'key' ? null : n));
    };
    const onDown = (e: KeyboardEvent): void => {
      const binding = bindingRef.current;
      if (binding !== null) {
        if (MODIFIER_CODES.has(e.code)) return;
        // Focus moved into a field: the person is typing now, not choosing a key.
        if (blocksPadKeys(document.activeElement as HTMLElement | null)) {
          endBinding();
          return;
        }
        // Captured ahead of the stage's own keys, so binding B never fires the blinder.
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (e.code === 'Escape') {
          endBinding();
          return;
        }
        if (isReservedKey(e.code)) {
          setNotice({ kind: 'key', text: `${keyLabel(e.code)} is kept for the stage. Pick another key.` });
          return;
        }
        updatePad(binding, { key: e.code });
        endBinding();
        return;
      }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (blocksPadKeys(document.activeElement as HTMLElement | null)) return;
      // Ahead of the reserved filter, which R is in so no pad can take it from Record.
      if (e.code === 'KeyR') {
        onRecordRef.current();
        return;
      }
      if (isReservedKey(e.code)) return;
      const pad = padsRef.current.find((p) => p.key === e.code);
      if (!pad) return;
      held.set(e.code, pad);
      press(pad, 'down');
    };
    // Releasing always lets go, whatever has focus or is held: a stuck hold reads as a crashed show.
    const onUp = (e: KeyboardEvent): void => {
      const pad = held.get(e.code);
      if (!pad) return;
      held.delete(e.code);
      press(pad, 'up');
    };
    // A key released while the window was not focused never sends its keyup.
    const onBlur = (): void => {
      held.clear();
      emit(releaseAll(rt.live, rt.now.beat));
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [rt, press, updatePad, emit]);

  return {
    store, pads, notice: notice?.text ?? null, bindingPadId,
    setBank, setModes, setLearn, addPad, updatePad, duplicatePad, movePad, deletePad, press, startBinding,
  };
}

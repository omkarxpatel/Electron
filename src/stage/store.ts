import { useCallback, useEffect, useRef, useState } from 'react';
import { BUILT_IN, sanitizeStore } from './model';
import type { Stage, StageStore, ViewId } from './types';

// ── Constants ─────────
export const STORAGE_KEY = 'av.stage.v1';
const SAVE_DEBOUNCE_MS = 500;
export const UNDO_LIMIT = 50;
/** sanitizeStore keeps the first 50 user stages and drops the rest, so a 51st would vanish on the next launch. */
export const USER_STAGE_LIMIT = 50;
const FALLBACK_ID = 'festival';
const STAGE_NAME_MAX_CHARS = 40;

// ── Loading and saving ─────────
/** Whatever is stored, cleaned. Never throws: a corrupt or unreadable store still opens a stage. */
export function loadStore(): StageStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return sanitizeStore(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeStore(null);
  }
}

let pending: StageStore | null = null;
let timer = 0;

function write(): void {
  timer = 0;
  const s = pending;
  pending = null;
  if (!s) return;
  // Quota, or a disabled store: saving is a convenience and must never break the page.
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* the stages last until the window closes */
  }
}

/** Debounced, so dragging a slider writes once. Only the StageStore is ever persisted: Full-speed strobes lives in React state and so can never come back on at launch (spec D8). */
export function saveStore(s: StageStore): void {
  pending = s;
  if (!timer) timer = window.setTimeout(write, SAVE_DEBOUNCE_MS);
}

/** Writes what is waiting now. A reload inside the debounce window must not lose the last edit. */
export function flushStore(): void {
  if (timer) window.clearTimeout(timer);
  write();
}

// ── The working document ─────────
/**
 * What the window is editing. Built-in stages are never written to storage, so
 * editing one only changes `working`; it stays that way until another stage is
 * picked. Your own stages are mirrored into `store.user` on every edit.
 */
export interface StageDoc {
  store: StageStore;
  working: Stage;
  undo: Stage[];
  /** A drag or slider gesture is in progress: further live edits are the same undo step. */
  open: boolean;
}

export const isBuiltInId = (id: string): boolean => BUILT_IN.some((b) => b.id === id);

function findStage(store: StageStore, id: string): Stage | undefined {
  return BUILT_IN.find((b) => b.id === id) ?? store.user.find((u) => u.id === id);
}

export function openDoc(store: StageStore, id: string): StageDoc {
  // A currentId naming a deleted stage opens the festival rather than nothing.
  const found = findStage(store, id);
  const working = found ?? (BUILT_IN.find((b) => b.id === FALLBACK_ID) as Stage);
  return { store: { ...store, currentId: working.id }, working, undo: [], open: false };
}

const withWorking = (store: StageStore, s: Stage): StageStore =>
  isBuiltInId(s.id) ? store : { ...store, user: store.user.map((u) => (u.id === s.id ? s : u)) };

/** `live` edits (drags, sliders) share one undo step until `endGesture`. */
export function editDoc(doc: StageDoc, fn: (s: Stage) => Stage, live = false): StageDoc {
  const next = fn(doc.working);
  if (next === doc.working) return doc;
  const undo = live && doc.open ? doc.undo : [...doc.undo, doc.working].slice(-UNDO_LIMIT);
  return { store: withWorking(doc.store, next), working: next, undo, open: live };
}

export const endGesture = (doc: StageDoc): StageDoc => (doc.open ? { ...doc, open: false } : doc);

export function undoDoc(doc: StageDoc): StageDoc {
  const prev = doc.undo[doc.undo.length - 1];
  if (!prev) return doc;
  // A rename is not an undo step, so undoing past one keeps the current name.
  const restored = { ...prev, name: doc.working.name };
  return { store: withWorking(doc.store, restored), working: restored, undo: doc.undo.slice(0, -1), open: false };
}

export function selectDoc(doc: StageDoc, id: string): StageDoc {
  const found = findStage(doc.store, id);
  if (!found) return doc;
  return { store: { ...doc.store, currentId: id }, working: found, undo: [], open: false };
}

export function saveAsNewDoc(doc: StageDoc, id: string): StageDoc {
  if (doc.store.user.length >= USER_STAGE_LIMIT) return doc;
  const name = (isBuiltInId(doc.working.id) ? doc.working.name : doc.working.name + ' copy').slice(0, STAGE_NAME_MAX_CHARS);
  const working: Stage = { ...doc.working, id, name };
  return { store: { ...doc.store, currentId: id, user: [...doc.store.user, working] }, working, undo: [], open: false };
}

export function renameDoc(doc: StageDoc, name: string): StageDoc {
  if (isBuiltInId(doc.working.id)) return doc;
  const working = { ...doc.working, name: name.slice(0, STAGE_NAME_MAX_CHARS) || 'My stage' };
  return { ...doc, store: withWorking(doc.store, working), working };
}

export function removeDoc(doc: StageDoc): StageDoc {
  if (isBuiltInId(doc.working.id)) return doc;
  const user = doc.store.user.filter((u) => u.id !== doc.working.id);
  return openDoc({ ...doc.store, user }, FALLBACK_ID);
}

export const setViewDoc = (doc: StageDoc, view: ViewId): StageDoc =>
  doc.store.view === view ? doc : { ...doc, store: { ...doc.store, view } };

// ── The hook ─────────
export interface StageStoreApi {
  store: StageStore;
  stage: Stage;
  isBuiltIn: boolean;
  edited: boolean;
  select(id: string): void;
  /** `live` marks a drag or slider move: it joins the gesture's one undo step. Call `endEdit` when the gesture ends. */
  edit(fn: (s: Stage) => Stage, live?: boolean): void;
  endEdit(): void;
  undo(): void;
  canUndo: boolean;
  saveAsNew(): void;
  rename(name: string): void;
  remove(): void;
  setView(view: ViewId): void;
}

export function useStageStore(): StageStoreApi {
  const [doc, setDoc] = useState<StageDoc>(() => {
    const store = loadStore();
    return openDoc(store, store.currentId);
  });

  const saved = useRef<StageStore | null>(null);
  useEffect(() => {
    // The first pass is what was just read; writing it back would turn a bad store into a clean one for no reason.
    if (saved.current === null) saved.current = doc.store;
    else if (saved.current !== doc.store) {
      saved.current = doc.store;
      saveStore(doc.store);
    }
  }, [doc.store]);

  useEffect(() => {
    window.addEventListener('pagehide', flushStore);
    return () => {
      window.removeEventListener('pagehide', flushStore);
      flushStore();
    };
  }, []);

  const select = useCallback((id: string) => setDoc((d) => selectDoc(d, id)), []);
  const edit = useCallback((fn: (s: Stage) => Stage, live = false) => setDoc((d) => editDoc(d, fn, live)), []);
  const endEdit = useCallback(() => setDoc(endGesture), []);
  const undo = useCallback(() => setDoc(undoDoc), []);
  const saveAsNew = useCallback(() => {
    const id = 'stage-' + Math.random().toString(36).slice(2, 10);
    setDoc((d) => saveAsNewDoc(d, id));
  }, []);
  const rename = useCallback((name: string) => setDoc((d) => renameDoc(d, name)), []);
  const remove = useCallback(() => setDoc(removeDoc), []);
  const setView = useCallback((view: ViewId) => setDoc((d) => setViewDoc(d, view)), []);

  const isBuiltIn = isBuiltInId(doc.working.id);
  return {
    store: doc.store, stage: doc.working, isBuiltIn,
    edited: isBuiltIn && doc.undo.length > 0,
    select, edit, endEdit, undo, canUndo: doc.undo.length > 0, saveAsNew, rename, remove, setView,
  };
}

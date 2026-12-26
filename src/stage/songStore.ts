import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LANES } from './director';
import { mergeSongMap } from './songMap';
import { evictionNotice, fitSongsBudget, MAX_TAKES_PER_SONG, sanitizeSongs, SONGS_KEY, takeSource, touchSong } from './songs';
import type { SongDoc, SongGrid, SongMapResult, SongMeta, SongsStore, Take, TakeEvent } from './types';

// ── Constants ─────────
const SAVE_DEBOUNCE_MS = 500;
/**
 * The debounce restarts on every change, and a stream of them (a drag, the
 * learner merging while someone edits) could put the save off for as long as
 * it lasts, with only the pagehide flush between that work and a crash.
 * Never later than this after the first unsaved change.
 */
const SAVE_MAX_WAIT_MS = 2000;
const LANE_IDS = LANES.map((l) => l.id);
/**
 * The first sentence is the one the Stage has always said. The second is
 * there because the main window shares this storage, and its settings and
 * Spotify sign-in fail to save too, where nothing says so.
 */
const SAVE_FAILED = "Couldn't save: storage is full. The main window's settings may not save either until you delete some takes.";
/** Mirrors songs.ts's sanitize limit, so a rename is never cut shorter on the next load than it looks now. */
const TAKE_NAME_MAX_CHARS = 40;

// ── Types ─────────
/**
 * A load notice says the saved shows were cleared or cut, and must outlive
 * the store being written back: every new track touches its song, so clearing
 * it on any save would show it for half a second. Only a save of something
 * the person did clears it. A save notice goes when a save works. An evict
 * notice says takes were removed to make room, which is work lost, so it
 * stays for the session and counts every removal in it.
 *
 * They are a list, one per kind, in the order they began: a person whose
 * shows were cut on load and whose takes were then evicted on the first save
 * was shown only the second, and never learned the first.
 */
type Notice = { kind: 'load' | 'save' | 'evict'; text: string };

/** `n` replaces the notice of its kind where it stands, or goes last when it is new. */
function withNotice(list: readonly Notice[], n: Notice): Notice[] {
  return list.some((x) => x.kind === n.kind) ? list.map((x) => (x.kind === n.kind ? n : x)) : [...list, n];
}

export interface SongsApi {
  store: SongsStore;
  /** One line each, in the order they began. */
  notices: string[];
  /** Read from the latest store, not the last render: the frame loop asks right after saving a take. */
  doc(trackId: string): SongDoc | null;
  /** Creates the song's doc when missing, so a song with nothing recorded has somewhere to live, and marks it played. */
  touch(meta: SongMeta): void;
  /**
   * The saved take becomes active and keeps `meta.durationMs`, the length it
   * was recorded and normalized against; the song's grid is set if still
   * null; past 10 takes the oldest inactive one goes. `grid` is null for a
   * take the timeline starts on a song with no grid: a made-up one would
   * become the song's grid for good.
   */
  saveTake(meta: SongMeta, take: Take, grid: SongGrid | null): void;
  /** Null is "None": the AI and the pads only. */
  setActiveTake(trackId: string, takeId: string | null): void;
  renameTake(trackId: string, takeId: string, name: string): void;
  deleteTake(trackId: string, takeId: string): void;
  /** Recomputes the take's source, so an edited AI take stops claiming to be the AI's. */
  setEvents(trackId: string, takeId: string, events: TakeEvent[]): void;
  forget(trackId: string): void;
  /** The song the timeline shows: a save that must make room never takes its active take. */
  setShown(trackId: string | null): void;
  /**
   * Saves what a listen learned: sections inside the stretches heard, and the
   * grid. A song with no doc yet gets one first, so a song only ever learned
   * (no take) still has its map kept.
   */
  mergeMap(meta: SongMeta, map: SongMapResult): void;
  /**
   * Writes now. The recorder holds a take in memory until it stops, so a
   * pagehide must stop it and save it BEFORE the write, whichever listener
   * the browser happens to call first.
   */
  flush(): void;
}

// ── Helpers ─────────
/** Whatever is stored, cleaned. Never throws: garbage reads as corrupt and gives an empty store, with a notice. */
function load(): { store: SongsStore; notice: string | null } {
  let text: string | null = null;
  try {
    text = localStorage.getItem(SONGS_KEY);
  } catch {
    /* no storage at all: an empty store, and the first save will say so */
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
  return sanitizeSongs(raw, LANE_IDS);
}

/** `fn` applied to one song, or the same store when the song is missing or `fn` changes nothing. */
function withDoc(s: SongsStore, trackId: string, fn: (d: SongDoc) => SongDoc): SongsStore {
  const old = Object.prototype.hasOwnProperty.call(s.songs, trackId) ? s.songs[trackId] : undefined;
  if (!old) return s;
  const doc = fn(old);
  return doc === old ? s : { v: 1, songs: { ...s.songs, [trackId]: doc } };
}

/** The oldest takes that are not playing go first, as sanitize does on load. */
function capTakes(takes: Take[], activeId: string | null): Take[] {
  const out = [...takes];
  while (out.length > MAX_TAKES_PER_SONG) {
    let oldest = -1;
    out.forEach((t, i) => {
      if (t.id !== activeId && (oldest < 0 || t.createdAt < out[oldest].createdAt)) oldest = i;
    });
    out.splice(oldest, 1);
  }
  return out;
}

// ── Hook ─────────
/** The songs store, one per Stage window: StageApp calls it once and hands it to the loop and the panels. */
export function useSongs(): SongsApi {
  const loaded = useRef<{ store: SongsStore; notice: string | null } | null>(null);
  if (loaded.current === null) loaded.current = load();
  const [store, setStore] = useState<SongsStore>(loaded.current.store);
  const [notices, setNotices] = useState<Notice[]>(
    loaded.current.notice ? [{ kind: 'load', text: loaded.current.notice }] : [],
  );
  // Ahead of `store`: written the moment something changes, so `doc` and a
  // flush on pagehide see a take saved in this same tick.
  const storeRef = useRef<SongsStore>(loaded.current.store);

  // ── Saving ─────────
  const timer = useRef(0);
  /** When the first change since the last save was made, for SAVE_MAX_WAIT_MS; 0 when nothing is waiting. */
  const firstDirtyMs = useRef(0);
  const dirty = useRef(false);
  const byPerson = useRef(false);
  // What a save that must make room keeps (songs.fitSongsBudget): the song
  // playing (the last one touched), the one the timeline shows, and the
  // takes saved since the last write, which would otherwise be written and
  // removed in the same breath.
  const playingId = useRef<string | null>(null);
  const shownId = useRef<string | null>(null);
  const fresh = useRef<{ trackId: string; takeId: string }[]>([]);
  const evictedSongs = useRef(new Set<string>());
  const evictedTakes = useRef(0);
  const write = useCallback(() => {
    timer.current = 0;
    firstDirtyMs.current = 0;
    if (!dirty.current) return;
    const activeOf = [playingId.current, shownId.current].filter((id): id is string => id !== null);
    const fit = fitSongsBudget(storeRef.current, { activeOf, fresh: fresh.current });
    try {
      localStorage.setItem(SONGS_KEY, fit.json);
    } catch {
      // Quota or a disabled store: the takes last until the window closes,
      // and the person is told so. Still dirty, so pagehide tries once more.
      // Nothing was removed from memory: a write that fails anyway must not
      // also cost this session the takes it cut.
      setNotices((l) => withNotice(l, { kind: 'save', text: SAVE_FAILED }));
      return;
    }
    dirty.current = false;
    fresh.current = [];
    const clearLoad = byPerson.current;
    byPerson.current = false;
    if (fit.takes > 0) {
      storeRef.current = fit.store;
      setStore(fit.store);
      for (const id of fit.songIds) evictedSongs.current.add(id);
      evictedTakes.current += fit.takes;
      const text = evictionNotice(evictedSongs.current.size, evictedTakes.current);
      // A save that worked must not leave "storage is full" up beside the line
      // that says what it cost. A pending load notice stays on purpose: a store
      // cut on load whose first save then evicts shows both lines.
      setNotices((l) => withNotice(l.filter((n) => n.kind !== 'save'), { kind: 'evict', text }));
    } else {
      setNotices((l) => (l.some((n) => n.kind === 'save' || (clearLoad && n.kind === 'load')) ? l.filter((n) => n.kind !== 'save' && !(clearLoad && n.kind === 'load')) : l));
    }
  }, []);
  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    write();
  }, [write]);

  useEffect(() => {
    // A reload inside the debounce window must not lose the last take.
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  /** `byPersonEdit` is false only for touch, which every track change does by itself. */
  const commit = useCallback((fn: (s: SongsStore) => SongsStore, byPersonEdit: boolean) => {
    const next = fn(storeRef.current);
    if (next === storeRef.current) return;
    storeRef.current = next;
    setStore(next);
    dirty.current = true;
    if (byPersonEdit) byPerson.current = true;
    const now = Date.now();
    if (!firstDirtyMs.current) firstDirtyMs.current = now;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(write, Math.min(SAVE_DEBOUNCE_MS, Math.max(0, firstDirtyMs.current + SAVE_MAX_WAIT_MS - now)));
  }, [write]);

  // ── Songs ─────────
  const doc = useCallback((trackId: string): SongDoc | null => {
    const s = storeRef.current.songs;
    return Object.prototype.hasOwnProperty.call(s, trackId) ? s[trackId] : null;
  }, []);

  // Every new track touches its song, so the last one touched is the one playing.
  const touch = useCallback((meta: SongMeta) => {
    playingId.current = meta.trackId;
    commit((s) => touchSong(s, meta, Date.now()), false);
  }, [commit]);

  const saveTake = useCallback((meta: SongMeta, take: Take, grid: SongGrid | null) => {
    // Its own length, not the song's: touchSong never moves the song's, so a
    // take recorded on a new version was matched against the old one and never played.
    const own: Take = { ...take, durationMs: meta.durationMs };
    fresh.current = [...fresh.current, { trackId: meta.trackId, takeId: own.id }];
    commit((s) => withDoc(touchSong(s, meta, Date.now()), meta.trackId, (d) => ({
      ...d,
      bpm: d.bpm ?? grid?.bpm ?? null,
      beatPhaseMs: d.beatPhaseMs ?? grid?.beatPhaseMs ?? null,
      takes: capTakes([...d.takes, own], own.id),
      activeTakeId: own.id,
    })), true);
  }, [commit]);

  const setActiveTake = useCallback((trackId: string, takeId: string | null) => {
    commit((s) => withDoc(s, trackId, (d) => (
      d.activeTakeId === takeId || (takeId !== null && !d.takes.some((t) => t.id === takeId)) ? d : { ...d, activeTakeId: takeId }
    )), true);
  }, [commit]);

  const renameTake = useCallback((trackId: string, takeId: string, name: string) => {
    const n = name.slice(0, TAKE_NAME_MAX_CHARS);
    commit((s) => withDoc(s, trackId, (d) => (
      d.takes.some((t) => t.id === takeId && t.name !== n)
        ? { ...d, takes: d.takes.map((t) => (t.id === takeId ? { ...t, name: n } : t)) } : d
    )), true);
  }, [commit]);

  const deleteTake = useCallback((trackId: string, takeId: string) => {
    commit((s) => withDoc(s, trackId, (d) => {
      if (!d.takes.some((t) => t.id === takeId)) return d;
      // Deleting the take that plays leaves None, not the next one: an older
      // take starting by itself the next time the song comes back would be a surprise.
      return { ...d, takes: d.takes.filter((t) => t.id !== takeId), activeTakeId: d.activeTakeId === takeId ? null : d.activeTakeId };
    }), true);
  }, [commit]);

  const setEvents = useCallback((trackId: string, takeId: string, events: TakeEvent[]) => {
    commit((s) => withDoc(s, trackId, (d) => (
      d.takes.some((t) => t.id === takeId)
        ? { ...d, takes: d.takes.map((t) => (t.id === takeId ? { ...t, events, source: takeSource(events) } : t)) } : d
    )), true);
  }, [commit]);

  const forget = useCallback((trackId: string) => {
    commit((s) => {
      if (!Object.prototype.hasOwnProperty.call(s.songs, trackId)) return s;
      const songs = { ...s.songs };
      delete songs[trackId];
      return { v: 1, songs };
    }, true);
  }, [commit]);

  const setShown = useCallback((trackId: string | null) => {
    shownId.current = trackId;
  }, []);

  // Not a person's edit: it saves on its own while a song plays, like touch.
  const mergeMap = useCallback((meta: SongMeta, map: SongMapResult) => {
    commit((s) => {
      // Touched only when missing: touching marks it played, and a merge is not a play.
      const t = Object.prototype.hasOwnProperty.call(s.songs, meta.trackId) ? s : touchSong(s, meta, Date.now());
      return withDoc(t, meta.trackId, (d) => mergeSongMap(d, map));
    }, false);
  }, [commit]);

  return {
    store, notices: useMemo(() => notices.map((n) => n.text), [notices]),
    doc, touch, saveTake, setActiveTake, renameTake, deleteTake, setEvents, forget, setShown, mergeMap, flush,
  };
}

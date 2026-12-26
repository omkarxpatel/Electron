// The songs store: one doc per track id, with its takes, grid and sections.
// Pure and import-free (`import type` only): check:stage compiles it
// standalone under plain node, where an extensionless relative import cannot
// resolve and the module would silently drop out of the only coverage it has.
import type { CueLook, CueSnapshot, CueTarget, LaneId, SectionId, SongDoc, SongMeta, SongsStore, Take, TakeEvent } from './types';

// ── Constants ─────────
export const SONGS_KEY = 'av.stage.songs.v1';
/** Least recently played dropped past this. */
export const MAX_SONGS = 300;
export const MAX_EVENTS_PER_TAKE = 4000;
export const MAX_TAKES_PER_SONG = 10;
/** A take recorded against one length is refused on a track more than this longer or shorter: a relinked id or a remaster. */
export const DURATION_MATCH_MS = 2000;
/**
 * The most the store may take of localStorage, counted on its JSON. Chromium
 * counts localStorage in UTF-16, two bytes a char, so this is about 4 MB of
 * the origin's ~10 MB. The main window's settings, EQ, track memory and
 * Spotify sign-in share that origin: capped only by count (300 songs of 10
 * takes of 4000 events), the songs filled it, and from then on every one of
 * the main window's writes failed with nothing said.
 */
export const SONGS_BUDGET_CHARS = 2_000_000;
/**
 * A copy of director.FIRE_WINDOW_S in ms, for callers to hand replay.ts,
 * which imports nothing. A check case pins it to the director's frame.
 */
export const SHOT_WINDOW_MS = 2200;

const TEXT_MAX_CHARS = 200;
const NAME_MAX_CHARS = 40;
const ID_MAX_CHARS = 64;
const LOOK_TEXT_MAX_CHARS = 24;
/** The timeline's own fallback grid (120 BPM) for a beat no other event can place. */
const FALLBACK_BEATS_PER_MS = 120 / 60000;
const FALLBACK_COLOR = '#ffffff';
const PALETTES: readonly string[] = ['song', 'songAlt', 'fixture', 'neon', 'ice', 'gold', 'blue', 'red', 'white', 'cyanpink', 'acid'];
const SECTION_IDS: readonly SectionId[] = ['intro', 'groove', 'build', 'drop', 'break'];
const KINDS: readonly TakeEvent['kind'][] = ['on', 'off', 'shot'];
const CORRUPT_NOTICE = "Your saved shows couldn't be read, so they were cleared.";

// ── Beat grid ─────────
/** The song's beat at `tMs`. Written out again in every module that needs it; a check case pins each copy. */
export const trackBeat = (tMs: number, bpm: number, beatPhaseMs: number): number => (tMs - beatPhaseMs) * bpm / 60000;
export const beatMs = (beat: number, bpm: number, beatPhaseMs: number): number => beat * 60000 / bpm + beatPhaseMs;

// ── Small rules ─────────
export const activeTake = (doc: SongDoc): Take | null => doc.takes.find((t) => t.id === doc.activeTakeId) ?? null;

/**
 * Whether the active take may play on a track of `durationMs`. It is checked
 * against the take's own length when it has one: the song's is the length
 * its first takes were recorded on, so a take recorded on a new version was
 * refused on the very version it was played over.
 */
export const takeMatches = (doc: SongDoc, durationMs: number): boolean =>
  Math.abs(durationMs - (activeTake(doc)?.durationMs ?? doc.durationMs)) <= DURATION_MATCH_MS;

/** 'mix' once a person has changed any of an AI take, so an edited take stops claiming to be the AI's. */
export function takeSource(events: readonly TakeEvent[]): Take['source'] {
  let human = false, ai = false;
  for (const e of events) {
    if (e.by === 'ai') ai = true;
    else human = true;
  }
  return ai && human ? 'mix' : ai ? 'ai' : 'human';
}

// ── Store ─────────
/** Keeps the 300 most recently played, and `keepId` whatever its `playedAt`. */
function cap(store: SongsStore, keepId: string | null): SongsStore {
  const ids = Object.keys(store.songs);
  if (ids.length <= MAX_SONGS) return store;
  const rank = (id: string) => (id === keepId ? Infinity : store.songs[id].playedAt);
  const keep = new Set([...ids].sort((a, b) => rank(b) - rank(a)).slice(0, MAX_SONGS));
  const songs: Record<string, SongDoc> = {};
  for (const id of ids) if (keep.has(id)) songs[id] = store.songs[id];
  return { v: 1, songs };
}

/** Keeps the 300 most recently played. */
export const capSongs = (store: SongsStore): SongsStore => cap(store, null);

/**
 * Creates the doc, so a song with nothing recorded still has somewhere to keep
 * its grid, or marks it played. Only `playedAt` moves on an existing doc: its
 * length is the one its takes were recorded against, and a relinked id
 * reporting another must not overwrite it, or `takeMatches` would wave the
 * old takes through on the wrong version.
 */
export function touchSong(store: SongsStore, meta: SongMeta, nowMs: number): SongsStore {
  const old = store.songs[meta.trackId];
  const doc: SongDoc = old
    ? { ...old, playedAt: nowMs }
    : {
      v: 1, trackId: meta.trackId, title: meta.title, artist: meta.artist, durationMs: meta.durationMs,
      bpm: null, beatPhaseMs: null, sections: [], takes: [], activeTakeId: null, playedAt: nowMs,
    };
  // The playing song is never the one dropped, even if the wall clock has gone back behind the others' playedAt.
  return cap({ v: 1, songs: { ...store.songs, [meta.trackId]: doc } }, meta.trackId);
}

// ── Byte budget ─────────
export interface BudgetKeep {
  /** Songs whose active take never goes: the one playing and the one the timeline shows. */
  activeOf: readonly string[];
  /** Takes saved since the last write: they go only once every other take has. */
  fresh: readonly { trackId: string; takeId: string }[];
}

export interface BudgetFit {
  store: SongsStore;
  /** `store` as JSON: the save writes this, so a store is stringified once when it fits. */
  json: string;
  /** The songs that lost a take. */
  songIds: string[];
  takes: number;
}

/**
 * The store cut to `budgetChars` of JSON, by taking whole takes away from the
 * least recently played songs first (the rule the 300-song cap uses), the
 * oldest inactive take of a song before its active one. A take saved since
 * the last write goes only after every other, and the active take of a song
 * in `keep.activeOf` never does: if those alone are over, it stays over. A
 * song left with no take has none active. Returns the same store when it fits.
 */
export function fitSongsBudget(store: SongsStore, keep: BudgetKeep, budgetChars: number = SONGS_BUDGET_CHARS): BudgetFit {
  const json = JSON.stringify(store);
  if (json.length <= budgetChars) return { store, json, songIds: [], takes: 0 };
  const held = new Set(keep.activeOf);
  const fresh = new Map<string, Set<string>>();
  for (const f of keep.fresh) fresh.set(f.trackId, (fresh.get(f.trackId) ?? new Set()).add(f.takeId));

  const order: { trackId: string; takeId: string; tier: number; playedAt: number; rank: number }[] = [];
  for (const [trackId, d] of Object.entries(store.songs)) {
    // Within a song, inactive takes oldest first, then the active one.
    const takes = [...d.takes].sort((a, b) => Number(a.id === d.activeTakeId) - Number(b.id === d.activeTakeId) || a.createdAt - b.createdAt);
    takes.forEach((t, rank) => {
      if (t.id === d.activeTakeId && held.has(trackId)) return;
      order.push({ trackId, takeId: t.id, tier: fresh.get(trackId)?.has(t.id) ? 1 : 0, playedAt: d.playedAt, rank });
    });
  }
  order.sort((a, b) => a.tier - b.tier || a.playedAt - b.playedAt || (a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0) || a.rank - b.rank);

  const songs: Record<string, SongDoc> = { ...store.songs };
  const songIds: string[] = [];
  let over = json.length - budgetChars, takes = 0;
  for (const c of order) {
    if (over <= 0) break;
    const d = songs[c.trackId];
    const t = d.takes.find((x) => x.id === c.takeId);
    if (!t) continue;
    const active = d.activeTakeId === t.id;
    // Exactly what its JSON loses: the take, the comma that joined it to a
    // neighbour, and an active id that becomes null. Re-stringifying the
    // song after each take would cost a frame on a song of 10 full takes.
    over -= JSON.stringify(t).length + (d.takes.length > 1 ? 1 : 0) + (active ? JSON.stringify(t.id).length - 'null'.length : 0);
    songs[c.trackId] = { ...d, takes: d.takes.filter((x) => x !== t), activeTakeId: active ? null : d.activeTakeId };
    takes++;
    if (!songIds.includes(c.trackId)) songIds.push(c.trackId);
  }
  // Only protected takes left over budget: nothing was removed, so `json` is
  // already this store's, and a second stringify would be paid on every save.
  if (takes === 0) return { store, json, songIds, takes };
  const out: SongsStore = { v: 1, songs };
  return { store: out, json: JSON.stringify(out), songIds, takes };
}

/** What the Stage says when a save had to remove takes to fit. */
export function evictionNotice(songs: number, takes: number): string {
  const whose = songs === 1 ? 'the song' : `the ${songs} songs`;
  return `Storage was nearly full, so ${count(takes, 'take')} from ${whose} you played longest ago ${takes === 1 ? 'was' : 'were'} removed.`;
}

// ── Sanitize ─────────
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const text = (v: unknown, max: number, fallback: string) => (typeof v === 'string' ? v.slice(0, max) : fallback);

// The cue rules mirror perform.ts's pad sanitizing, which this module cannot import.
function sanitizeTarget(v: unknown, laneIds: readonly LaneId[]): CueTarget | null {
  if (!isObj(v) || typeof v.lane !== 'string' || !laneIds.includes(v.lane as LaneId)) return null;
  const lane = v.lane as LaneId;
  if (v.kind === 'lane') return { kind: 'lane', lane };
  if (v.kind === 'group' && typeof v.group === 'string' && v.group) return { kind: 'group', lane, group: v.group };
  if (v.kind === 'item' && typeof v.itemId === 'string' && v.itemId) return { kind: 'item', lane, itemId: v.itemId };
  return null;
}

function sanitizeCue(v: unknown, laneIds: readonly LaneId[]): CueSnapshot | null {
  if (!isObj(v)) return null;
  const target = sanitizeTarget(v.target, laneIds);
  if (!target) return null;
  const l = isObj(v.look) ? v.look : {};
  const look: CueLook = {
    pat: text(l.pat, LOOK_TEXT_MAX_CHARS, 'fixture'),
    pal: (typeof l.pal === 'string' && PALETTES.includes(l.pal) ? l.pal : 'song') as CueLook['pal'],
    lvl: finite(l.lvl) ? clamp(l.lvl, 0, 1) : 1,
    content: text(l.content, LOOK_TEXT_MAX_CHARS, 'fixture'),
    speed: finite(l.speed) ? clamp(l.speed, 0.25, 4) : 1,
  };
  return {
    padId: typeof v.padId === 'string' ? v.padId.slice(0, ID_MAX_CHARS) : null,
    name: text(v.name, NAME_MAX_CHARS, 'Cue'),
    // The colour reaches a style attribute on the timeline; only a plain hex ever does.
    color: typeof v.color === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.color) ? v.color : FALLBACK_COLOR,
    target,
    look,
  };
}

function sanitizeEvent(v: unknown, laneIds: readonly LaneId[]): TakeEvent | null {
  if (!isObj(v) || typeof v.span !== 'string' || !v.span || !finite(v.tMs) || !finite(v.beat)) return null;
  if (!KINDS.includes(v.kind as TakeEvent['kind'])) return null;
  const cue = sanitizeCue(v.cue, laneIds);
  if (!cue) return null;
  // Ids are kept whole: cutting two long ones to one length could make them the same span.
  return { span: v.span, tMs: v.tMs, beat: v.beat, kind: v.kind as TakeEvent['kind'], by: v.by === 'ai' ? 'ai' : 'human', cue };
}

/** Beats per ms, read off the events themselves: every event of a take sits on one grid. */
function beatsPerMs(events: readonly TakeEvent[]): number {
  let lo: TakeEvent | null = null, hi: TakeEvent | null = null;
  for (const e of events) {
    if (!lo || e.tMs < lo.tMs) lo = e;
    if (!hi || e.tMs > hi.tMs) hi = e;
  }
  const perMs = lo && hi && hi.tMs > lo.tMs ? (hi.beat - lo.beat) / (hi.tMs - lo.tMs) : NaN;
  return Number.isFinite(perMs) && perMs > 0 ? perMs : FALLBACK_BEATS_PER_MS;
}

interface Slot { on?: TakeEvent; off?: TakeEvent; shot?: TakeEvent }

function normalize(raw: readonly unknown[], durationMs: number, laneIds: readonly LaneId[]): { events: TakeEvent[]; dropped: number } {
  let dropped = 0;
  const valid: TakeEvent[] = [];
  for (const v of raw) {
    const e = sanitizeEvent(v, laneIds);
    if (e) valid.push(e);
    else dropped++;
  }
  const perMs = beatsPerMs(valid);
  const moveTo = (e: TakeEvent, tMs: number): TakeEvent => ({ ...e, tMs, beat: e.beat + (tMs - e.tMs) * perMs });

  // Paired by span, not by order: a toggle pressed twice before its quantized
  // start records its `off` before its `on`, and pairing by order would drop
  // that `off` and leave the toggle on to the end of the song.
  const slots = new Map<string, Slot>();
  for (const e of valid) {
    const x = slots.get(e.span) ?? {};
    slots.set(e.span, x);
    if (e.kind === 'shot') {
      if (x.shot || x.on || x.off) dropped++;
      else x.shot = e;
    } else if (x.shot) {
      dropped++;
    } else if (e.kind === 'on') {
      if (x.on) dropped++;
      else x.on = e;
    } else {
      // A later `off` replaces an earlier one, as the recorder does for a re-pressed tap.
      if (x.off) dropped++;
      x.off = e;
    }
  }

  // `inputs` counts what came in, so a cut reports the events it dropped, not the closers it made.
  const spans: { events: TakeEvent[]; inputs: number }[] = [];
  for (const x of slots.values()) {
    if (x.shot) {
      spans.push({ events: [moveTo(x.shot, clamp(x.shot.tMs, 0, durationMs))], inputs: 1 });
    } else if (x.on) {
      const on = moveTo(x.on, clamp(x.on.tMs, 0, durationMs));
      // A lone `on` was still running when the take was last written: it runs to the end.
      const off = x.off ? moveTo(x.off, clamp(Math.max(x.off.tMs, x.on.tMs), 0, durationMs)) : moveTo({ ...on, kind: 'off' }, durationMs);
      spans.push({ events: [on, off], inputs: x.off ? 2 : 1 });
    } else {
      dropped++;
    }
  }

  // Cut whole spans, earliest first, so the cap never leaves an `on` without its `off`.
  spans.sort((a, b) => a.events[0].tMs - b.events[0].tMs);
  const events: TakeEvent[] = [];
  let i = 0;
  for (; i < spans.length && events.length + spans[i].events.length <= MAX_EVENTS_PER_TAKE; i++) events.push(...spans[i].events);
  for (; i < spans.length; i++) dropped += spans[i].inputs;
  events.sort((a, b) => a.tMs - b.tMs);
  return { events, dropped };
}

/**
 * A take's events made safe to replay: sorted by `tMs`, clamped to the song,
 * with what cannot be read, an unknown lane and an `off` with no `on`
 * dropped, an `on` with no `off` closed at `durationMs`, and capped at 4000.
 */
export const normalizeEvents = (events: readonly unknown[], durationMs: number, laneIds: readonly LaneId[]): TakeEvent[] =>
  normalize(events, durationMs, laneIds).events;

interface Dropped { songs: number; takes: number; cues: number; sections: number }

function sanitizeTake(v: unknown, songMs: number, laneIds: readonly LaneId[], fallbackId: string, d: Dropped): Take | null {
  if (!isObj(v)) return null;
  // A take's own length, when it has a usable one, is what its events were
  // recorded against: clamped to the song's, a take from a longer version would lose its end.
  const own = finite(v.durationMs) && v.durationMs > 0 ? v.durationMs : null;
  const n = normalize(Array.isArray(v.events) ? v.events : [], own ?? songMs, laneIds);
  d.cues += n.dropped;
  const take: Take = {
    id: typeof v.id === 'string' && v.id ? v.id : fallbackId,
    name: text(v.name, NAME_MAX_CHARS, 'Take'),
    // Derived, never trusted: an AI take a person edited must read as theirs.
    source: takeSource(n.events),
    events: n.events,
    createdAt: finite(v.createdAt) ? v.createdAt : 0,
  };
  if (own !== null) take.durationMs = own;
  return take;
}

function sanitizeDoc(trackId: string, v: unknown, laneIds: readonly LaneId[], d: Dropped): SongDoc | null {
  // Without a length nothing can be clamped, and no take could be matched to a version.
  if (!isObj(v) || !finite(v.durationMs) || v.durationMs < 0) return null;
  const durationMs = v.durationMs;

  const sections: SongDoc['sections'] = [];
  for (const x of Array.isArray(v.sections) ? v.sections : []) {
    if (isObj(x) && finite(x.tMs) && SECTION_IDS.includes(x.id as SectionId)) sections.push({ tMs: clamp(x.tMs, 0, durationMs), id: x.id as SectionId });
    else d.sections++;
  }
  sections.sort((a, b) => a.tMs - b.tMs);

  const takes: Take[] = [];
  const ids = new Set<string>();
  (Array.isArray(v.takes) ? v.takes : []).forEach((raw, i) => {
    const t = sanitizeTake(raw, durationMs, laneIds, `take-${i}`, d);
    if (!t) { d.takes++; return; }
    // Duplicate ids would make choosing one take select the other.
    if (ids.has(t.id)) t.id = `take-${i}`;
    ids.add(t.id);
    takes.push(t);
  });
  // A missing take falls back to the first; null stays null, which means "no take".
  const named = typeof v.activeTakeId === 'string' ? takes.find((t) => t.id === v.activeTakeId) : undefined;
  const activeTakeId = v.activeTakeId === null ? null : named ? named.id : takes[0]?.id ?? null;
  // Over the cap, the oldest take that is not playing goes, as saving a new one does.
  while (takes.length > MAX_TAKES_PER_SONG) {
    let oldest = -1;
    takes.forEach((t, i) => {
      if (t.id !== activeTakeId && (oldest < 0 || t.createdAt < takes[oldest].createdAt)) oldest = i;
    });
    takes.splice(oldest, 1);
    d.takes++;
  }

  return {
    v: 1,
    trackId,
    title: text(v.title, TEXT_MAX_CHARS, ''),
    artist: text(v.artist, TEXT_MAX_CHARS, ''),
    durationMs,
    bpm: finite(v.bpm) && v.bpm > 0 ? v.bpm : null,
    beatPhaseMs: finite(v.beatPhaseMs) ? v.beatPhaseMs : null,
    sections,
    takes,
    activeTakeId,
    playedAt: finite(v.playedAt) ? v.playedAt : 0,
  };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * The store as read from localStorage, made safe. Nothing read here can throw
 * later: a store that is not one is replaced, with a notice; one that is has
 * whatever cannot be used dropped, with a notice that says how much. Repairs
 * that lose nothing (a lone `on` closed, an order fixed) say nothing. First
 * launch (null or undefined) is an empty store and no notice.
 */
export function sanitizeSongs(v: unknown, laneIds: readonly LaneId[]): { store: SongsStore; notice: string | null } {
  if (v === undefined || v === null) return { store: { v: 1, songs: {} }, notice: null };
  if (!isObj(v) || v.v !== 1 || !isObj(v.songs)) return { store: { v: 1, songs: {} }, notice: CORRUPT_NOTICE };
  const d: Dropped = { songs: 0, takes: 0, cues: 0, sections: 0 };
  const songs: Record<string, SongDoc> = {};
  for (const [trackId, raw] of Object.entries(v.songs)) {
    // Assigning this key would replace the record's prototype rather than add a song.
    const doc = trackId && trackId !== '__proto__' ? sanitizeDoc(trackId, raw, laneIds, d) : null;
    if (doc) songs[trackId] = doc;
    else d.songs++;
  }
  const store = capSongs({ v: 1, songs });
  d.songs += Object.keys(songs).length - Object.keys(store.songs).length;
  const parts = [
    d.songs && count(d.songs, 'song'), d.takes && count(d.takes, 'take'),
    d.cues && count(d.cues, 'cue'), d.sections && count(d.sections, 'section'),
  ].filter((p): p is string => typeof p === 'string');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return { store, notice: list ? `Dropped ${list} from your saved shows that could not be read or were over the limit.` : null };
}

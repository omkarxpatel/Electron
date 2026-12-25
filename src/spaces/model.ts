/**
 * The spaces model: which tools the Tools launcher offers, in what order, with
 * which shortcut, and which layer Esc closes.
 *
 * Pure and import-free on purpose. `npm run check:spaces` compiles this file
 * standalone and runs it under plain node, which cannot resolve an extensionless
 * relative import: add a value import here and the only coverage this logic has
 * silently drops out. `import type` is erased, so it is fine.
 */

// ── Types ─────────────────────────────────────────────────────────────────

export type SpaceId = 'listen' | 'dj' | 'stems';
/** Listen is home and can never be hidden: it is the way back from everything else. */
export type HideableSpace = 'dj' | 'stems';
/** Visuals only is a tool but not a space: it is the immersive overlay on top of one. */
export type ToolId = SpaceId | 'visuals';

export type Availability =
  | { kind: 'ready' }
  | { kind: 'disabled'; reason: string }
  | { kind: 'hidden' };

export interface ToolInputs {
  space: SpaceId;
  signedIn: boolean;
  /** Mapped by the caller from stemsButtonState ('enabled' becomes 'ready'). */
  stems: Availability;
  autoDjOn: boolean;
  hidden: readonly HideableSpace[];
}

export interface ToolCard {
  id: ToolId;
  label: string;
  description: string;
  /** What it is doing, or why it cannot be opened. */
  status: string;
  /** Never 'hidden': a hidden tool is not in the list at all. */
  availability: Availability;
  current: boolean;
  /** 1-based over the visible cards, in order. */
  shortcut: number | null;
}

// ── Cards ─────────────────────────────────────────────────────────────────

export const TOOL_ORDER: readonly ToolId[] = ['listen', 'dj', 'stems', 'visuals'];

const HIDEABLE: readonly HideableSpace[] = ['dj', 'stems'];

export function toolCards(i: ToolInputs): ToolCard[] {
  const cards: Omit<ToolCard, 'shortcut'>[] = [];

  for (const id of TOOL_ORDER) {
    if (id === 'dj' && i.hidden.includes('dj')) continue;
    if (id === 'stems' && (i.hidden.includes('stems') || i.stems.kind === 'hidden')) continue;

    const current = id !== 'visuals' && i.space === id;
    let availability: Availability = { kind: 'ready' };
    let label: string;
    let description: string;
    let status: string;

    switch (id) {
      case 'listen':
        label = 'Listen';
        description = 'Home: the EQ, AI Enhance, effects, your library and lyrics.';
        status = 'Where you start';
        break;
      case 'dj':
        label = 'DJ';
        description = 'Picks what plays next, says why, and mixes it in.';
        status = i.autoDjOn ? 'Auto DJ on' : 'Suggests what plays next';
        if (!i.signedIn) availability = { kind: 'disabled', reason: 'Connect Spotify to use the DJ' };
        break;
      case 'stems':
        label = 'Stems';
        description = 'Splits the song into vocals, drums, bass and other as it plays.';
        status = 'Ready · sound runs a few seconds late';
        availability = i.stems;
        break;
      case 'visuals':
        label = 'Visuals only';
        description = 'The visualizer fills the window, with the lyric line.';
        status = 'Esc comes back';
        // Stems owns the screen and its own visuals; opening the overlay over it would strand the stage.
        if (i.space === 'stems') availability = { kind: 'disabled', reason: 'Leave Stems first' };
        break;
    }

    if (availability.kind === 'disabled') status = availability.reason;
    if (current) status = 'Open now';
    cards.push({ id, label, description, status, availability, current });
  }

  return cards.map((c, n) => ({ ...c, shortcut: n + 1 }));
}

export function cardForShortcut(cards: readonly ToolCard[], n: number): ToolCard | null {
  return cards.find((c) => c.shortcut === n) ?? null;
}

// ── Hidden spaces ─────────────────────────────────────────────────────────

/** Read from disk, so anything can arrive. Unknown ids and repeats are dropped; Listen can never be hidden. */
export function sanitizeHiddenSpaces(v: unknown): HideableSpace[] {
  if (!Array.isArray(v)) return [];
  return HIDEABLE.filter((id) => v.includes(id));
}

/**
 * Hiding DJ while Auto DJ or a Learn run holds the session would take its off
 * switch away with it, leaving the app running a mix nobody can stop.
 */
export function djHideLock(i: {
  autoDjOn: boolean;
  learnerActive: boolean;
}): { kind: 'free' } | { kind: 'locked'; reason: string } {
  if (i.autoDjOn) return { kind: 'locked', reason: 'Turn off Auto DJ first' };
  if (i.learnerActive) return { kind: 'locked', reason: 'Stop the Learn run first' };
  return { kind: 'free' };
}

// ── Esc ───────────────────────────────────────────────────────────────────

export type EscTarget = 'launcher' | 'routing' | 'settings' | 'visuals' | 'space' | 'none';

/** One Esc closes one layer, topmost first. Esc on Listen with nothing open does nothing. */
export function escTarget(s: {
  launcherOpen: boolean;
  routingOpen: boolean;
  settingsOpen: boolean;
  immersive: boolean;
  space: SpaceId;
}): EscTarget {
  if (s.launcherOpen) return 'launcher';
  if (s.routingOpen) return 'routing';
  if (s.settingsOpen) return 'settings';
  if (s.immersive) return 'visuals';
  if (s.space !== 'listen') return 'space';
  return 'none';
}

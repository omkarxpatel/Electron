// The Stems session, from the model download to the first stems, and every way
// out. Import-free on purpose: `npm run check:stems` compiles this standalone
// and runs it under plain node, which cannot resolve an extensionless relative
// import. `import type` is erased, so it is fine.
import type { StemsDelay } from './stemsTiming';

// ── State ─────────────────────────────────────────────────────────────────

export type StemsState =
  | { kind: 'closed' }
  | { kind: 'preparing' }
  | { kind: 'downloading'; receivedBytes: number; totalBytes: number }
  | { kind: 'filling'; delayS: number }
  | { kind: 'running'; delayS: number; late: boolean }
  | { kind: 'too-slow'; slowestMs: number }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'error'; message: string };

export type StemsEvent =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'downloading'; receivedBytes: number; totalBytes: number }
  | { kind: 'starting' }
  | { kind: 'measured'; delay: StemsDelay }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'failed'; message: string }
  | { kind: 'player-started' }
  | { kind: 'stems-started' }
  | { kind: 'late'; late: boolean };

export const STEMS_CLOSED: StemsState = { kind: 'closed' };

export function stemsReducer(state: StemsState, event: StemsEvent): StemsState {
  if (event.kind === 'close') return STEMS_CLOSED;
  switch (state.kind) {
    case 'closed':
      return event.kind === 'open' ? { kind: 'preparing' } : state;
    // These are messages on the open screen. A late helper event must not
    // replace the reason the user is reading.
    case 'too-slow':
    case 'unsupported':
    case 'error':
      return state;
    case 'preparing':
    case 'downloading':
      switch (event.kind) {
        case 'downloading':
          return { kind: 'downloading', receivedBytes: event.receivedBytes, totalBytes: event.totalBytes };
        case 'starting':
          return { kind: 'preparing' };
        case 'measured':
          return event.delay.kind === 'ok'
            ? { kind: 'filling', delayS: event.delay.delayS }
            : { kind: 'too-slow', slowestMs: event.delay.slowestMs };
        case 'unsupported':
          return { kind: 'unsupported', reason: event.reason };
        case 'failed':
          return { kind: 'error', message: event.message };
        default:
          return state;
      }
    case 'filling':
    case 'running':
      // `measured`, `starting` and `downloading` change nothing here: D is
      // fixed for the session. The supervisor re-sends `ready` on a duplicate
      // open, and taking it would re-measure D under a player already playing
      // against the old one.
      switch (event.kind) {
        case 'failed':
          return { kind: 'error', message: event.message };
        case 'unsupported':
          return { kind: 'unsupported', reason: event.reason };
        // A rebuilt graph makes a new player with an empty delay line.
        case 'player-started':
          return { kind: 'filling', delayS: state.delayS };
        case 'stems-started':
          return state.kind === 'filling' ? { kind: 'running', delayS: state.delayS, late: false } : state;
        case 'late':
          return { kind: 'running', delayS: state.delayS, late: event.late };
        default:
          return state;
      }
  }
}

/** Open, whatever it is showing: too-slow, unsupported and error are messages on the open screen. */
export function isStemsOpen(s: StemsState): boolean {
  return s.kind !== 'closed';
}

/** D in ms once the player is wired, else 0: until then audio is live. */
export function stemsDelayMs(s: StemsState): number {
  return s.kind === 'filling' || s.kind === 'running' ? s.delayS * 1000 : 0;
}

/** What the engine is told. Null keeps (or returns) the graph on the live path. */
export function stemsEngineDelayS(s: StemsState): number | null {
  return s.kind === 'filling' || s.kind === 'running' ? s.delayS : null;
}

// ── Button ────────────────────────────────────────────────────────────────

export type StemsButton =
  | { kind: 'hidden' }
  | { kind: 'enabled' }
  | { kind: 'disabled'; reason: string };

export function stemsButtonState(i: {
  supported: boolean;
  hasInput: boolean;
  live: boolean;
  learnerActive: boolean;
  autoDjOn: boolean;
  /** A Mix now is queueing or mixing. Its seam is timed from live playback,
   *  so opened mid-run Stems would land it D early on what is heard. */
  mixing: boolean;
}): StemsButton {
  if (!i.supported) return { kind: 'hidden' };
  if (i.learnerActive) return { kind: 'disabled', reason: 'Stems is off while Learn playlists runs' };
  if (i.autoDjOn) return { kind: 'disabled', reason: 'Turn off Auto DJ to use Stems' };
  if (i.mixing) return { kind: 'disabled', reason: 'Stems is off until the mix finishes' };
  if (!i.hasInput) return { kind: 'disabled', reason: 'Choose an audio source to use Stems' };
  if (!i.live) return { kind: 'disabled', reason: 'Turn on Live to use Stems' };
  return { kind: 'enabled' };
}

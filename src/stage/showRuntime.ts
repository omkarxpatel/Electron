import { LANES } from './director';
import { createLive, type LiveState } from './perform';
import { createTrackClock, type TrackClockState, type TrackJump } from './trackClock';
import type { LaneModes, PadEdge } from './types';

/**
 * What the frame loop and the person's hands share, one per Stage window. It
 * is a plain mutable object, not React state: the loop writes `now` sixty
 * times a second, and a key handler must read the beat of the frame it lands
 * on to quantize, not the beat of the last render.
 */
export interface ShowRuntime {
  /** Written by the frame loop every frame; read by handlers to quantize a press. */
  now: { tS: number; beat: number; bpm: number };
  /** The pads that are on, or waiting for their quantized start. */
  live: LiveState;
  /** Mirrors the perform store's modes, so the loop reads them without a render. */
  modes: LaneModes;
  /** Every non-empty batch of pad edges, for a recorder. Null while nothing listens. */
  onEdges: ((e: readonly PadEdge[]) => void) | null;
  /** Where the song is, from the feed's position messages. */
  track: TrackClockState;
  /** Every seek and track change the feed handler saw, in order; the frame loop drains it once a frame. */
  jumps: TrackJump[];
}

export function createShowRuntime(): ShowRuntime {
  const modes = {} as LaneModes;
  for (const l of LANES) modes[l.id] = 'mix';
  return { now: { tS: 0, beat: 0, bpm: 120 }, live: createLive(), modes, onEdges: null, track: createTrackClock(), jumps: [] };
}

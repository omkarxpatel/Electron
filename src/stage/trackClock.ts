import type { FeedMessage } from './types';

// This file must stay import-free (`import type` only): check:stage compiles
// it standalone with tsc and runs it under plain node.

// ── Constants ─────────
/** A same-track jump past this from the extrapolation is a seek; under it is Spotify correcting its own drift. */
export const SEEK_THRESHOLD_MS = 1500;
/** Spotify's desktop client moves on 2.0-2.2 s before the track's end, so a new id this close to it is not a seek. */
export const EARLY_SWITCH_MS = 3000;
/** No message for this long means the main window closed or hung: freeze rather than run on. */
export const POSITION_STALE_MS = 3000;

export interface TrackTime {
  trackId: string | null;
  positionMs: number;
  isPlaying: boolean;
  durationMs: number;
}

export type TrackJump =
  | { kind: 'none' }
  | { kind: 'seek'; fromMs: number; toMs: number }
  | { kind: 'track'; prevId: string | null; prevEnded: boolean; toMs: number };

type PositionMessage = Extract<FeedMessage, { kind: 'position' }>;

export interface TrackClockState {
  /** False until the first message. */
  heard: boolean;
  trackId: string | null;
  positionMs: number;
  /** The sender's wall clock when `positionMs` was true. */
  atMs: number;
  isPlaying: boolean;
  durationMs: number;
  /** This window's wall clock when the last message arrived, for the stale check. */
  heardAtMs: number;
}

export function createTrackClock(): TrackClockState {
  return { heard: false, trackId: null, positionMs: 0, atMs: 0, isPlaying: false, durationMs: 0, heardAtMs: 0 };
}

/** Where the anchor says the song is at wall-clock `atMs`, clamped to the song. */
function extrapolate(s: TrackClockState, atMs: number): number {
  const p = s.isPlaying ? s.positionMs + Math.max(0, atMs - s.atMs) : s.positionMs;
  return Math.max(0, Math.min(p, s.durationMs));
}

/**
 * Classifies the message against what the old anchor predicted for the
 * message's own `atMs`, then re-anchors. Both windows share the machine's wall
 * clock; `performance.now()` origins differ per window and cannot be compared.
 * Re-anchoring even on `none` is deliberate: Spotify's position drifts a few
 * ms a second, and keeping the first anchor would let the error grow into a
 * false seek over a long track.
 */
export function noteTrackPosition(s: TrackClockState, m: PositionMessage, nowMs: number): TrackJump {
  let jump: TrackJump = { kind: 'none' };
  if (!s.heard) {
    jump = { kind: 'track', prevId: null, prevEnded: false, toMs: m.positionMs };
  } else if (s.trackId !== m.trackId) {
    // A different id is a track change, never a seek, whatever the position.
    jump = { kind: 'track', prevId: s.trackId, prevEnded: s.durationMs > 0 && extrapolate(s, m.atMs) >= s.durationMs - EARLY_SWITCH_MS, toMs: m.positionMs };
  } else if (m.trackId !== null) {
    const was = extrapolate(s, m.atMs);
    // Tested before the seek rule: repeat-one falls from the end to the start
    // on the same id, and as a "seek" it would replay a take's events as a jump.
    if (s.durationMs > 0 && was >= s.durationMs - EARLY_SWITCH_MS && m.positionMs < SEEK_THRESHOLD_MS) {
      jump = { kind: 'track', prevId: s.trackId, prevEnded: true, toMs: m.positionMs };
    } else if (Math.abs(m.positionMs - was) > SEEK_THRESHOLD_MS) {
      jump = { kind: 'seek', fromMs: was, toMs: m.positionMs };
    }
  }
  s.heard = true;
  s.trackId = m.trackId;
  s.positionMs = m.positionMs;
  s.atMs = m.atMs;
  s.isPlaying = m.isPlaying;
  s.durationMs = m.durationMs;
  s.heardAtMs = nowMs;
  return jump;
}

/** The song's position now, or null before the first message. */
export function trackTimeAt(s: TrackClockState, nowMs: number): TrackTime | null {
  if (!s.heard) return null;
  const staleAtMs = s.heardAtMs + POSITION_STALE_MS;
  if (nowMs > staleAtMs) {
    return { trackId: s.trackId, positionMs: extrapolate(s, staleAtMs), isPlaying: false, durationMs: s.durationMs };
  }
  return { trackId: s.trackId, positionMs: extrapolate(s, nowMs), isPlaying: s.isPlaying, durationMs: s.durationMs };
}

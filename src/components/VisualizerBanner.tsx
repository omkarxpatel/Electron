import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { WaveformVisualizer } from '../visualizers';
import type { ResolvedSettings } from '../state/settings';
import type { QualityKnobs } from '../state/quality';
import type { Palette } from '../visualizers/palettes';

/**
 * The middle "banner" strip between the workspace and the bottom player bar.
 * Pure presentational — wraps existing memo'd children so any App-level
 * re-render skips this subtree.
 *
 * analyserL/analyserR stay threaded through even though nothing reads them
 * today: they carry per-channel time-domain data that the stereo styles need.
 */

/** How long the pointer must hold still over the visuals before it hides.
 *  There is no fade: `cursor` is a discrete CSS property with no opacity, so
 *  the system pointer cannot be animated out. Hiding it after a pause is the
 *  whole effect. */
const CURSOR_IDLE_MS = 3000;

interface Props {
  analyser: AnalyserNode;
  analyserL: AnalyserNode | null;
  analyserR: AnalyserNode | null;
  settings: ResolvedSettings;
  active: boolean;
  /** Synthesized palette extracted from the current Spotify track's album
   *  art when "Auto-tint from album art" is on. Null otherwise — the worker
   *  falls back to `PALETTES[settings.palette]`. */
  paletteOverride: Palette | null;
  /** Active quality tier's knobs — see src/state/quality.ts. */
  quality: QualityKnobs;
}

export const VisualizerBanner = memo(VisualizerBannerImpl);

function VisualizerBannerImpl({ analyser, analyserL, analyserR, settings, active, paletteOverride, quality }: Props) {
  const [cursorIdle, setCursorIdle] = useState(false);
  /** Whether the pointer is over the banner. A ref, not state: it gates the
   *  timer and must not re-render the visualizer subtree on every entry. */
  const overRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** The pointer is here and moving: show it, and start the countdown again. */
  const wake = useCallback(() => {
    overRef.current = true;
    clearTimer();
    // Functional update so a moving pointer — which fires this on every
    // mousemove — only re-renders on the idle→active edge, not per event.
    setCursorIdle((idle) => (idle ? false : idle));
    timerRef.current = window.setTimeout(() => setCursorIdle(true), CURSOR_IDLE_MS);
  }, [clearTimer]);

  /** The pointer is gone, or we can no longer tell. Always ends visible. */
  const release = useCallback(() => {
    overRef.current = false;
    clearTimer();
    setCursorIdle((idle) => (idle ? false : idle));
  }, [clearTimer]);

  // A hidden cursor is only ever restored by an event, and `mouseleave` is
  // not fired when the pointer leaves by any route other than moving off the
  // element. Swiping to another window or Space with three fingers takes the
  // pointer away without one, which left it invisible over whatever the user
  // landed on until they moved it back here and out again — reported in
  // v1.5.14. Every way of losing the pointer has to end in `release()`.
  useEffect(() => {
    const onDocLeave = (e: MouseEvent) => {
      // relatedTarget is null when the pointer leaves the window itself,
      // rather than crossing between elements inside it.
      if (e.relatedTarget === null) release();
    };
    window.addEventListener('blur', release);
    document.addEventListener('mouseleave', onDocLeave);
    document.addEventListener('visibilitychange', release);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('mouseleave', onDocLeave);
      document.removeEventListener('visibilitychange', release);
      clearTimer();
    };
  }, [release, clearTimer]);

  return (
    <div
      className={`viz-banner${cursorIdle ? ' is-cursor-idle' : ''}`}
      // Enter and move both wake: after a blur the pointer can still be over
      // the banner, so no `mouseenter` will arrive and only the move can
      // restart the countdown.
      onMouseEnter={wake}
      onMouseMove={wake}
      onMouseLeave={release}
    >
      <WaveformVisualizer
        analyser={analyser}
        analyserL={analyserL}
        analyserR={analyserR}
        settings={settings}
        active={active}
        paletteOverride={paletteOverride}
        quality={quality}
      />
    </div>
  );
}

import { memo, useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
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
 *  There is no fade on the pointer itself: `cursor` is a discrete CSS
 *  property with no opacity, so the system pointer cannot be animated out.
 *  The immersive chips, which hide on the same signal, do fade — they are
 *  ordinary elements with an opacity transition. */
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
  /** Reports whether the pointer has gone idle over the visuals. The flag
   *  lives on `.app` because it hides more than this element: the immersive
   *  Settings and Exit chips are siblings, not children. This component owns
   *  WHEN it is set, because it owns the pointer events that decide. */
  onCursorIdleChange: Dispatch<SetStateAction<boolean>>;
  /** Tune: open Settings at Visuals. */
  onTune: () => void;
  /** Expand: enter visuals-only, the same way the Visuals card does. */
  onExpand: () => void;
}

export const VisualizerBanner = memo(VisualizerBannerImpl);

function VisualizerBannerImpl({ analyser, analyserL, analyserR, settings, active, paletteOverride, quality, onCursorIdleChange, onTune, onExpand }: Props) {
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** The pointer is here and moving: show it, and start the countdown again. */
  const wake = useCallback(() => {
    clearTimer();
    // Functional update so a moving pointer — which fires this on every
    // mousemove — only re-renders on the idle→active edge, not per event.
    onCursorIdleChange((idle) => (idle ? false : idle));
    timerRef.current = window.setTimeout(() => onCursorIdleChange(true), CURSOR_IDLE_MS);
  }, [clearTimer, onCursorIdleChange]);

  /** The pointer is gone, or we can no longer tell. Always ends visible. */
  const release = useCallback(() => {
    clearTimer();
    onCursorIdleChange((idle) => (idle ? false : idle));
  }, [clearTimer, onCursorIdleChange]);

  // A hidden cursor is only ever restored by an event, and `mouseleave` is
  // not fired when the pointer leaves by any route other than moving off the
  // element. Swiping to another window or Space with three fingers takes the
  // pointer away without one, which left it invisible over whatever the user
  // landed on until they moved it back here and out again — reported in
  // v1.5.14. Every way of losing the pointer has to end in `release()`,
  // including this component going away: the strip unmounts whenever the
  // analyser does, and an idle flag left set with nothing left to move over
  // would strand the immersive chips hidden with no way to call them back.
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
      release();
    };
  }, [release]);

  return (
    <div
      className="viz-banner"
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
      {/* Shown on hover and focus-within, hidden with the cursor-idle flag
          (see .viz-banner-actions in App.css). They stay in the tab order
          while faded so a keyboard user can still reach them: a control that
          only exists under the mouse is not reachable at all. */}
      <div className="viz-banner-actions">
        <button type="button" className="viz-banner-btn" aria-label="Tune visuals" title="Tune the visuals in Settings" onClick={onTune}>
          Tune
        </button>
        <button type="button" className="viz-banner-btn" aria-label="Visuals only" title="Visuals only" onClick={onExpand}>
          Expand
        </button>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { WindowPresence } from '../types/api';

const FOCUSED: WindowPresence = { kind: 'focused' };

/** How often an input may ask main to look again. Pointer moves arrive at the
 *  display's rate, and the answer cannot change that fast. */
const INPUT_REPORT_INTERVAL_MS = 500;

function isPresence(value: unknown): value is WindowPresence {
  const kind = (value as { kind?: unknown } | null)?.kind;
  return kind === 'focused' || kind === 'background' || kind === 'away';
}

/**
 * Who can see the main window, as main works it out — see
 * electron/windowPresence.ts. The page cannot tell on its own: Electron turns
 * off Chromium's occlusion detection on macOS, so a covered window still
 * reports `document.visibilityState === 'visible'`.
 *
 * Falls back to `focused` when nothing answers, as in a capture harness:
 * drawing for nobody wastes CPU, but freezing the visuals in front of someone
 * watching them is a bug they can see.
 */
export function useWindowPresence(): WindowPresence {
  const [presence, setPresence] = useState<WindowPresence>(() => {
    const initial: unknown = window.api.windowPresence?.getInitialState();
    return isPresence(initial) ? initial : FOCUSED;
  });

  useEffect(
    () =>
      window.api.windowPresence?.onState((next) => {
        if (isPresence(next)) setPresence(next);
      }),
    [],
  );

  // Main derives presence from events that each arrive once, and nothing
  // re-asks between two of them: a verdict that goes stale stays stale, and
  // `away` stops every animation in the app (see the `data-visuals='paused'`
  // rule in App.css). Input is the proof that it is wrong, because a window
  // that is covered, minimised, hidden, on another Space or behind a lock
  // screen receives none — so report it and let main re-derive. Deliberately
  // not an optimistic local override: if the window really is covered, main's
  // answer has to be allowed to stand, and it only sends on a change.
  useEffect(() => {
    if (presence.kind !== 'away') return;
    let lastSentAt = 0;
    const seen = (): void => {
      const now = Date.now();
      if (now - lastSentAt < INPUT_REPORT_INTERVAL_MS) return;
      lastSentAt = now;
      window.api.windowPresence?.noteInput();
    };
    // Capture phase, so a handler that stops propagation cannot also stop the
    // visuals coming back.
    const events = ['pointerdown', 'pointermove', 'keydown'] as const;
    for (const type of events) window.addEventListener(type, seen, true);
    return () => {
      for (const type of events) window.removeEventListener(type, seen, true);
    };
  }, [presence.kind]);

  return presence;
}

import { useEffect, useState } from 'react';

/** How close to the window's top edge the pointer must come to bring the
 *  tucked-away top bar back, px. Small, so passing over the top of the
 *  window on the way to the macOS menu bar doesn't drag it out every time. */
const REVEAL_EDGE_PX = 6;
/** How far below the bar the pointer must go before it tucks away again,
 *  px. Leaving it the moment the pointer crosses its edge made it flicker
 *  while reaching for a control on its bottom row. */
const HIDE_MARGIN_PX = 24;

/**
 * Whether the top bar should be showing while the DJ stage has tucked it
 * away: out when the pointer reaches the top edge, back once it has moved
 * well clear of it.
 *
 * Driven by window `mousemove` rather than `:hover`, because the bar is the
 * window's drag region and macOS keeps pointer events over a drag region
 * from the page entirely — a hover rule on it never fires on its blank
 * space. The same thing works in our favour once it is out: no events arrive
 * while the pointer rests on that blank space, so it stays put.
 *
 * Its source and output pickers open dropdowns inside the bar, so it also
 * stays while one is open, even with the pointer down in the list.
 */
export function useChromePeek(enabled: boolean): boolean {
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setPeek(false);
      return;
    }
    let shown = false;
    const set = (v: boolean) => {
      if (v === shown) return;
      shown = v;
      setPeek(v);
    };
    const onMove = (e: MouseEvent) => {
      if (e.clientY <= REVEAL_EDGE_PX) {
        set(true);
        return;
      }
      if (!shown) return;
      const bar = document.querySelector('.topbar');
      if (!bar) return set(false);
      if (e.target instanceof Element && e.target.closest('.topbar')) return;
      if (bar.querySelector('.source-dropdown')) return;
      if (e.clientY > bar.getBoundingClientRect().bottom + HIDE_MARGIN_PX) set(false);
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [enabled]);
  return peek;
}

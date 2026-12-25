import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './topbar.css';

// ── Constants ─────────────────────────────────────────────────────────────

const POPOVER_GAP_PX = 8;
const INERT_TITLE = 'Leave Stems to change this';

export interface RoutingFace {
  input: string;
  /** Already carries " — disconnected" when the saved output is gone: that is the picker's own label. */
  output: string;
  state: 'live' | 'idle' | 'error';
  error: string | null;
  busy: boolean;
  outputMissing: boolean;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inert: boolean;
  /** The input and output pickers, unchanged. */
  children: ReactNode;
  face: RoutingFace;
}

export function RoutingPill({ open, onOpenChange, inert, children, face }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [top, setTop] = useState(0);

  // Re-measured on resize so the popover stays under the pill.
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      if (buttonRef.current) setTop(buttonRef.current.getBoundingClientRect().bottom + POPOVER_GAP_PX);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  // Closing hides the popover and drops focus to <body>; put it back on the
  // pill, but never take focus that already moved somewhere real.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const a = document.activeElement;
      if (!a || a === document.body) buttonRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Entering Stems dims the pill; a popover left open would keep the pickers
  // reachable, which is exactly what Stems takes away.
  useEffect(() => {
    if (inert && open) onOpenChange(false);
  }, [inert, open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, onOpenChange]);

  // Capture trouble reads on the pill itself, never only inside the popover.
  const note = face.error ? `⚠ ${face.error}` : face.busy ? 'Connecting…' : null;
  const label = `Audio routing: ${face.input} to ${face.output}${note ? `. ${note}` : ''}`;

  return (
    <div
      className="rp-root"
      ref={rootRef}
      onKeyDown={(e) => {
        // One Esc, one layer. A picker that already used the Esc for its own
        // list wins. preventDefault alone let the ⌘F filter, the library
        // overlay, the effects popover and a track menu close too: they listen
        // on window and never check it. stopPropagation keeps the native event
        // from leaving React's root, so no window listener (App's included)
        // sees an Esc the pill already spent.
        if (e.key !== 'Escape' || !open || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onOpenChange(false);
        buttonRef.current?.focus();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="rp-pill"
        data-state={face.state}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={inert}
        title={inert ? INERT_TITLE : note ?? undefined}
        onClick={() => onOpenChange(!open)}
      >
        <span className="rp-state" aria-hidden="true" />
        <span className="rp-name">{face.input}</span>
        <span className="rp-arrow" aria-hidden="true">→</span>
        <span className="rp-name" data-missing={face.outputMissing}>{face.output}</span>
        {note && (
          <span className="rp-note" data-kind={face.error ? 'error' : 'busy'} aria-hidden="true">
            {note}
          </span>
        )}
        <span className="rp-caret" aria-hidden="true">▾</span>
      </button>

      {/* Always mounted, hidden while closed. The pickers list devices only
          while mounted (enumerateDevices plus devicechange in an effect), so
          unmounting them would leave the face above showing stale names, or
          none, until the first time someone opened the popover. */}
      <div className="rp-popover" role="dialog" aria-label="Audio routing" hidden={!open} style={{ top }}>
        {children}
      </div>
    </div>
  );
}

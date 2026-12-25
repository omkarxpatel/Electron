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

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    setTop(buttonRef.current.getBoundingClientRect().bottom + POPOVER_GAP_PX);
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
    <div className="rp-root" ref={rootRef}>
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

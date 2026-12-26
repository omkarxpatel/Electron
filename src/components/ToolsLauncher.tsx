import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ToolCard, ToolId } from '../spaces/model';
import { searchSettings, searchTools } from '../spaces/search';
import { CATEGORY_LABELS, SETTINGS } from '../settings/catalog';
import type { SettingEntry } from '../settings/catalog';
import './topbar.css';

// ── Constants ─────────────────────────────────────────────────────────────

const MAX_SETTING_RESULTS = 8;
const POPOVER_GAP_PX = 8;
const GRID_COLUMNS = 2;

const ICON_PATHS: Record<ToolId, string> = {
  listen: 'M6 4v5M6 15v5M12 4v11M12 19v1M18 4v2M18 12v8M4 12h4M10 17h4M16 9h4',
  dj: 'M12 3a9 9 0 1 0 0.01 0M12 9.5a2.5 2.5 0 1 0 0.01 0',
  stems: 'M4 9v6M9 5v14M14 8v8M19 6v12',
  visuals: 'M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5',
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean, focusSearch?: boolean) => void;
  focusSearch: boolean;
  /** Opens with this card focused instead of the field, so a disabled card's reason can be read. */
  focusTool?: ToolId | null;
  cards: ToolCard[];
  /** Auto DJ is running and you are not looking at it. */
  dot: boolean;
  onPickTool: (id: ToolId) => void;
  onPickSetting: (entry: SettingEntry) => void;
}

function settingPath(e: SettingEntry): string {
  return [CATEGORY_LABELS[e.category], e.context, e.title].filter(Boolean).join(' › ');
}

export function ToolsLauncher({
  open,
  onOpenChange,
  focusSearch,
  focusTool = null,
  cards,
  dot,
  onPickTool,
  onPickSetting,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dotTextId = useId();
  const [query, setQuery] = useState('');
  const [top, setTop] = useState(0);

  // ── Results ──
  const trimmed = query.trim();
  const shownCards = useMemo(
    () => (trimmed ? searchTools(trimmed, cards).map((i) => cards[i]) : cards),
    [trimmed, cards],
  );
  const shownSettings = useMemo(
    () =>
      trimmed
        ? searchSettings(trimmed, SETTINGS, CATEGORY_LABELS).slice(0, MAX_SETTING_RESULTS)
        : [],
    [trimmed],
  );

  // ── Position ──
  // Re-measured on resize: the top bar can wrap or move while the popover is
  // open, and a top measured once would leave it detached from its button.
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      if (buttonRef.current) setTop(buttonRef.current.getBoundingClientRect().bottom + POPOVER_GAP_PX);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  // ── Focus return ──
  // Every close path (pick, Esc, outside click, the button, the parent closing
  // it) unmounts the popover and drops focus to <body>. Put it back on the
  // button only then: focus that already moved somewhere real (the settings
  // sheet after a setting pick, another control after an outside click) is
  // not ours to take.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const a = document.activeElement;
      if (!a || a === document.body) buttonRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // ── Open: reset the query, then focus the field or the asked-for card ──
  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const pop = popRef.current;
    if (!pop) return;
    const card = focusTool ? pop.querySelector<HTMLElement>(`[data-tool="${focusTool}"]`) : null;
    if (card) card.focus();
    else if (focusSearch) inputRef.current?.focus();
    else pop.focus();
    // Only on open: re-running when the cards change would steal focus mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ── Already open: a shortcut to a disabled card still focuses it ──
  // The effect above runs only on open, so ⌘n for a disabled tool with the
  // launcher already up changed focusTool and moved nothing: focus stayed in
  // the field and the card's reason went unread. Keyed on focusTool alone so
  // typing never re-runs it.
  useEffect(() => {
    if (!open || !focusTool) return;
    popRef.current?.querySelector<HTMLElement>(`[data-tool="${focusTool}"]`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTool]);

  // ── Outside click ──
  // The button lives inside rootRef, so its own click is never "outside" and
  // cannot race the toggle in onClick below.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, onOpenChange]);

  // ── Keys ──
  const close = () => onOpenChange(false);

  const navItems = (): HTMLElement[] =>
    Array.from(popRef.current?.querySelectorAll<HTMLElement>('[data-nav]') ?? []);

  const pickCard = (c: ToolCard) => {
    if (c.availability.kind !== 'ready') return;
    onPickTool(c.id);
    onOpenChange(false);
  };

  const pickSetting = (e: SettingEntry) => {
    onPickSetting(e);
    onOpenChange(false);
  };

  // On the root, which holds the button as well as the popover: with the
  // launcher open and focus Shift-Tabbed back onto the button, an Esc handled
  // only on the popover reached the window listeners below it.
  const onRootKeyDown = (e: ReactKeyboardEvent) => {
    // One Esc closes one layer. preventDefault alone was not enough: the ⌘F
    // filter, the library overlay, the effects popover and a track menu close
    // from window listeners that never check it, so one Esc here closed the
    // launcher AND whichever of those sat underneath. stopPropagation keeps
    // the native event from leaving React's root, so no window listener (App's
    // included) sees an Esc the launcher already spent. Same reason as the
    // library search's Esc in SpotifyLibrary. Closed, the button's Esc is
    // App's like any other.
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    // Arrows and Space never leave the popover. A click on its blank space
    // focuses the popover itself, a <div> that useTransportShortcuts does not
    // count as a control, so → skipped the song and Space paused it from
    // inside the launcher. React 19's stopPropagation stops the native event
    // too, so no window listener sees them.
    if (e.key === ' ' || e.key.startsWith('Arrow')) e.stopPropagation();
    const items = navItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const inField = document.activeElement === inputRef.current;
    // The popover with nothing in it focused moves like the field: ↓ goes to
    // the first card, and the rest do nothing.
    const onPopover = document.activeElement === popRef.current;
    const nCards = shownCards.length;

    if (e.key === 'Enter') {
      if (inField) {
        e.preventDefault();
        // Deliberate: the first READY card, not the best match. Enter in the
        // field means "go somewhere", and a disabled best match cannot go
        // anywhere. With no ready card and no setting result, Enter does nothing.
        const c = shownCards.find((x) => x.availability.kind === 'ready');
        if (c) pickCard(c);
        else if (shownSettings[0]) pickSetting(shownSettings[0]);
      }
      return;
    }

    let next: number | null = null;
    const down = e.key === 'ArrowDown';
    const up = e.key === 'ArrowUp';
    if (inField || onPopover) {
      if (down && items.length) next = 0;
    } else if (i >= 0) {
      const onCard = i < nCards;
      if (e.key === 'ArrowRight') next = onCard ? (i + 1 < nCards ? i + 1 : i) : null;
      else if (e.key === 'ArrowLeft') next = onCard ? (i > 0 ? i - 1 : i) : null;
      else if (down) {
        if (onCard) next = i + GRID_COLUMNS < nCards ? i + GRID_COLUMNS : nCards < items.length ? nCards : i;
        else next = Math.min(i + 1, items.length - 1);
      } else if (up) {
        if (onCard) next = i - GRID_COLUMNS >= 0 ? i - GRID_COLUMNS : -1;
        else next = i - 1 >= nCards ? i - 1 : nCards > 0 ? nCards - 1 : -1;
      }
    }
    if (next === null) return;
    e.preventDefault();
    if (next === -1) inputRef.current?.focus();
    else items[next]?.focus();
  };

  return (
    <div className="tl-root" ref={rootRef} onKeyDown={onRootKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="tl-button"
        aria-label="Tools"
        // The dot is only a colour, so a screen reader heard "Tools" with Auto
        // DJ running unseen. The label stays exactly "Tools": the tour and the
        // capture scenes select the button by it.
        aria-describedby={dot ? dotTextId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpenChange(!open, true)}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
          <rect x="1" y="1" width="5" height="5" rx="1.2" />
          <rect x="8" y="1" width="5" height="5" rx="1.2" />
          <rect x="1" y="8" width="5" height="5" rx="1.2" />
          <rect x="8" y="8" width="5" height="5" rx="1.2" />
        </svg>
        Tools
        {dot && <span className="tl-dot" title="Auto DJ is on" />}
      </button>
      {dot && (
        <span id={dotTextId} className="tl-visually-hidden">
          Auto DJ is on
        </span>
      )}

      {open && (
        <div
          ref={popRef}
          className="tl-popover"
          role="dialog"
          aria-label="Tools"
          tabIndex={-1}
          style={{ top, maxHeight: `calc(100vh - ${top}px - 12px)` }}
          onKeyDown={onKeyDown}
        >
          <label className="tl-search">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="7" cy="7" r="5" />
              <path d="M11 11l3.5 3.5" />
            </svg>
            <input
              ref={inputRef}
              aria-label="Search tools and settings"
              placeholder="Search tools and settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className="tl-kbd" aria-hidden="true">⌘K</span>
          </label>

          {shownCards.length > 0 && (
            <div className="tl-grid">
              {shownCards.map((c) => {
                const disabled = c.availability.kind !== 'ready';
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="tl-card"
                    data-tool={c.id}
                    data-nav
                    data-current={c.current}
                    // aria-disabled, not disabled: a disabled button cannot take
                    // focus, and the reason on the card is the whole point of it.
                    aria-disabled={disabled}
                    onClick={() => pickCard(c)}
                  >
                    <span className="tl-card-head">
                      <span className="tl-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d={ICON_PATHS[c.id]} />
                        </svg>
                      </span>
                      <span className="tl-name">{c.label}</span>
                      {c.current && <span className="tl-badge">Current</span>}
                      {c.shortcut !== null && <span className="tl-shortcut">⌘{c.shortcut}</span>}
                    </span>
                    <span className="tl-desc">{c.description}</span>
                    <span className="tl-status">{c.status}</span>
                  </button>
                );
              })}
            </div>
          )}

          {trimmed && shownSettings.length > 0 && (
            <div className="tl-results" role="group" aria-label="Settings">
              <span className="tl-results-title">Settings</span>
              {shownSettings.map((s) => (
                <button key={s.id} type="button" className="tl-result" data-nav data-setting={s.id} onClick={() => pickSetting(s)}>
                  <span className="tl-result-path">{settingPath(s)}</span>
                  <span className="tl-result-desc">{s.description}</span>
                </button>
              ))}
            </div>
          )}

          {trimmed && shownCards.length === 0 && shownSettings.length === 0 && (
            <span className="tl-empty">Nothing matches “{trimmed}”.</span>
          )}

          <span className="tl-hint">
            Type to find a tool or a setting · ⌘1–{Math.max(cards.length, 1)} jump straight to a tool · Esc closes
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * The one set of controls the Settings sheet is built from: rows, switches,
 * sliders, segmented choices, buttons, style tiles and palette swatches, each
 * drawn in every state on the Controls board of the spaces design.
 *
 * Why a set rather than markup per page: the old drawer grew a row at a time,
 * and it showed. Toggles were On/Off text buttons, half the rows explained
 * themselves only in a tooltip, and sliders had no description at all. Every
 * row here reads its title and description from the catalogue
 * (`settingById`), so a row cannot ship without the line under its name, and
 * Tools search reads the same text.
 *
 * Colours come from the accent variables `App.tsx` sets on `.app`, so the
 * controls follow the palette and its contrast floor. See settings.css.
 */
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { settingById } from '../../settings/catalog';
import { PALETTE_IDS, type PaletteId } from '../../state/settings';
import { PALETTES, buildCustomPalette, type PaletteStop } from '../../visualizers/palettes';
import './settings.css';

// ── Group ─────────────────────────────────────────────────────────────────

/** A heading, a rounded card of rows with hairlines between them, and an
 *  optional footnote under the card. */
export function SettingGroup({
  title,
  foot,
  children,
}: {
  title?: string;
  foot?: string;
  children: ReactNode;
}) {
  return (
    <div className="st-group">
      {title && <h3 className="st-group-title">{title}</h3>}
      <div className="st-group-card">{children}</div>
      {foot && <p className="st-group-foot">{foot}</p>}
    </div>
  );
}

// ── Row ───────────────────────────────────────────────────────────────────

/** Lets a control inside a row swap the row's description for a moment:
 *  ConfirmButton's armed line ("Click Reset again to confirm") replaces the
 *  explanation of what the button does, as the Controls board draws it.
 *  A context, because the control is handed to the row as a finished element
 *  and has no other way to reach the row's text. */
const RowDescriptionContext = createContext<((d: ReactNode | null) => void) | null>(null);

interface SettingRowProps {
  id: string;
  title?: string;
  description?: ReactNode;
  /** A third line under the description, for facts rather than explanation
   *  (Quality's effect and where the tier came from). */
  meta?: string;
  /** Can't be changed right now. The reason belongs in `description`, never
   *  only in a tooltip. A Switch control is disabled here; any other control
   *  must be given its own disabled state by the caller. */
  locked?: boolean;
  control: ReactNode;
  highlighted?: boolean;
}

/**
 * Title, description and optional meta on the left, the control on the
 * right. Style tiles and palette swatches stack under the text instead,
 * because a grid has no room beside it.
 *
 * With a Switch as its control the whole row toggles, not only the 40 px
 * switch: the row is what the eye lands on, and a click on its title that
 * did nothing read as broken. Detected by element type, so pass the Switch
 * itself, not wrapped in another element.
 */
export function SettingRow({
  id,
  title,
  description,
  meta,
  locked = false,
  control,
  highlighted = false,
}: SettingRowProps) {
  // Looked up only when a default is needed: rows that are not settings
  // (Launcher's always-on Listen) pass both and have no catalogue entry.
  const entry = title === undefined || description === undefined ? settingById(id) : null;
  const shownTitle = title ?? entry?.title;
  const [override, setOverride] = useState<ReactNode | null>(null);
  const shownDescription = override ?? description ?? entry?.description;
  const titleId = useId();
  const descId = useId();

  const sw = isSwitchElement(control) ? control : null;
  const stacked =
    isValidElement(control) && (control.type === StyleTiles || control.type === PaletteSwatches);
  const shownControl = sw && locked ? cloneElement(sw, { disabled: true }) : control;
  const toggles = sw !== null && !locked && !sw.props.disabled;

  const onRowClick = toggles
    ? (e: MouseEvent<HTMLDivElement>) => {
        // The switch handles its own click; without this guard a click on it
        // would bubble here and toggle twice, landing back where it started.
        // Same for a link inside a description.
        if ((e.target as Element).closest('button, a, input, select, textarea, label')) return;
        sw.props.onChange(!sw.props.checked);
      }
    : undefined;

  return (
    <div
      className="st-row"
      role="group"
      aria-labelledby={titleId}
      aria-describedby={shownDescription ? descId : undefined}
      data-setting-id={id}
      data-layout={stacked ? 'stacked' : 'inline'}
      data-clickable={toggles ? 'true' : undefined}
      // Presence is what the CSS keys on, so never render "false": the
      // sheet's search highlight may also set this attribute directly.
      data-highlighted={highlighted ? 'true' : undefined}
      onClick={onRowClick}
    >
      <div className="st-row-text" data-locked={locked ? 'true' : undefined}>
        <span className="st-row-title" id={titleId}>
          {shownTitle}
        </span>
        {shownDescription && (
          <span className="st-row-desc" id={descId}>
            {shownDescription}
          </span>
        )}
        {meta && <span className="st-row-meta">{meta}</span>}
      </div>
      <RowDescriptionContext.Provider value={setOverride}>
        <div className="st-row-control">{shownControl}</div>
      </RowDescriptionContext.Provider>
    </div>
  );
}

// ── Switch ────────────────────────────────────────────────────────────────

interface SwitchProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** The accessible name. The visible name is the row's title. */
  label: string;
  disabled?: boolean;
}

/** On/off for settings that take effect at once. 40 × 24. */
export function Switch({ checked, onChange, label, disabled = false }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="st-switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="st-switch-knob" aria-hidden="true" />
    </button>
  );
}

function isSwitchElement(node: ReactNode): node is ReactElement<SwitchProps> {
  return isValidElement(node) && node.type === Switch;
}

// ── Slider ────────────────────────────────────────────────────────────────

/** Shift+arrow moves this many steps. Chromium's range input ignores
 *  Shift (it has PageUp/PageDown for big steps), and the spec promises
 *  Shift+arrow, so it is added here. */
const SHIFT_STEP_MULTIPLIER = 10;

interface SettingSliderProps {
  id: string;
  title?: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Formats the value pill and the min/max labels, with the real unit
   *  (px, %, ×). Defaults to two decimals, as the old drawer did. */
  format?: (v: number) => string;
  onChange: (v: number) => void;
  /** Sits between the title and the value pill (Sensitivity's Auto level). */
  trailing?: ReactNode;
  disabled?: boolean;
  highlighted?: boolean;
}

/**
 * A native range input, styled. Native so arrow keys, Home and End, and the
 * accessibility tree come with it; only Shift+arrow is added. The value pill
 * shows exactly what `format` returns, so a slider labelled × stays a literal
 * multiplier: nothing between the input and `onChange` rescales the number.
 */
export function SettingSlider({
  id,
  title,
  description,
  value,
  min,
  max,
  step,
  format = defaultFormat,
  onChange,
  trailing,
  disabled = false,
  highlighted = false,
}: SettingSliderProps) {
  const entry = title === undefined || description === undefined ? settingById(id) : null;
  const shownTitle = title ?? entry?.title;
  const shownDescription = description ?? entry?.description;
  const titleId = useId();
  const descId = useId();
  const display = format(value);
  const frac = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!e.shiftKey) return;
    const dir =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? -1
          : 0;
    if (dir === 0) return;
    e.preventDefault();
    onChange(stepFrom(value, dir * SHIFT_STEP_MULTIPLIER, min, max, step));
  };

  return (
    <div
      className="st-row st-slider"
      data-setting-id={id}
      data-disabled={disabled ? 'true' : undefined}
      data-highlighted={highlighted ? 'true' : undefined}
    >
      <div className="st-slider-head">
        <span className="st-row-title" id={titleId}>
          {shownTitle}
        </span>
        {trailing}
        <span className="st-value" aria-hidden="true">
          {display}
        </span>
      </div>
      {shownDescription && (
        <span className="st-row-desc" id={descId}>
          {shownDescription}
        </span>
      )}
      <input
        type="range"
        className="st-range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-labelledby={titleId}
        aria-describedby={shownDescription ? descId : undefined}
        aria-valuetext={display}
        style={{ ['--st-frac' as string]: frac } as CSSProperties}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onKeyDown={onKeyDown}
      />
      <div className="st-slider-ends" aria-hidden="true">
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}

function defaultFormat(v: number): string {
  return v.toFixed(2);
}

/** `steps` steps from `value`, clamped and snapped to the input's own grid
 *  (min + k·step). Rounded to the step's decimals, or 0.05 × 10 added to 0.45
 *  would hand the store 0.9500000000000001. */
function stepFrom(value: number, steps: number, min: number, max: number, step: number): number {
  const raw = Math.min(max, Math.max(min, value + steps * step));
  const snapped = min + Math.round((raw - min) / step) * step;
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Math.min(max, Math.max(min, Number(snapped.toFixed(decimals))));
}

// ── Radio groups ──────────────────────────────────────────────────────────

/**
 * Arrow keys move the choice and focus together, and only the picked option
 * is a tab stop: the WAI-ARIA radio group pattern. Without it the palette
 * alone would put seventeen tab stops between Style and Auto-tint. Left/Up
 * go back, Right/Down forward, wrapping; Home and End jump to the ends.
 */
function onRadioKeyDown<T extends string>(
  e: KeyboardEvent<HTMLElement>,
  ids: readonly T[],
  value: T,
  onChange: (v: T) => void,
): void {
  const n = ids.length;
  const at = ids.indexOf(value);
  let next: number;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % n;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (at - 1 + n) % n;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = n - 1;
  else return;
  e.preventDefault();
  onChange(ids[next]);
  e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
}

/** The option that takes Tab: the picked one, or the first if none is, so the
 *  group never drops out of the tab order. */
function tabStopIndex<T extends string>(ids: readonly T[], value: T): number {
  return Math.max(0, ids.indexOf(value));
}

// ── Segmented ─────────────────────────────────────────────────────────────

/** Two or three short choices. Four or more, or long labels, belong in a
 *  list of radio rows instead. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const ids = options.map((o) => o.id);
  const stop = tabStopIndex(ids, value);
  return (
    <div
      className="st-seg"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => onRadioKeyDown(e, ids, value, onChange)}
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === stop ? 0 : -1}
          className="st-seg-option"
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── Buttons ───────────────────────────────────────────────────────────────

/**
 * Secondary by default; at most one primary in view; danger for anything
 * that throws something away.
 *
 * `busy` uses aria-disabled rather than `disabled`: a disabled button drops
 * focus to <body> the moment it is pressed, so a keyboard user who pressed
 * "Check for updates" would lose their place.
 *
 * `ariaLabel` makes it the square icon-only variant: an icon-only button must
 * carry a name and a text button must not, so one prop decides both.
 */
export function SettingButton({
  children,
  onClick,
  variant = 'secondary',
  busy = false,
  title,
  ariaLabel,
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: 'secondary' | 'primary' | 'danger';
  busy?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`st-btn st-btn-${variant}`}
      data-icon={ariaLabel ? 'true' : undefined}
      aria-label={ariaLabel}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      title={title}
      onClick={() => {
        if (!busy) onClick();
      }}
    >
      {children}
    </button>
  );
}

/**
 * Two-step danger button: the first click arms it, showing Cancel and a
 * filled confirm. Inside a SettingRow, `armedDescription` replaces the row's
 * description while armed.
 *
 * The confirm ignores the second click of a double click. Armed, the filled
 * button lands exactly where the first one was, so a double click on "Reset…"
 * would otherwise wipe both looks with no undo. Keyboard focus moves to
 * Cancel on arming, so a second Enter cancels rather than confirms.
 *
 * Leaving the armed state hands focus back to the idle button, but only if
 * focus was inside the armed pair at that moment. Cancel and confirm unmount
 * as the idle button mounts, so without this a keyboard user who cancelled
 * landed on <body>, outside the sheet, where Esc no longer reads as theirs.
 * The check stops it pulling focus back from wherever the user went next.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  armedDescription,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  armedDescription?: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'armed'>('idle');
  const armed = phase === 'armed';
  const cancelRef = useRef<HTMLButtonElement>(null);
  const idleRef = useRef<HTMLButtonElement>(null);
  const armedRef = useRef<HTMLSpanElement>(null);
  // Decided at the moment of disarming, while the armed pair still exists;
  // starts false, so nothing is focused on first mount.
  const refocusIdle = useRef(false);
  const setRowDescription = useContext(RowDescriptionContext);

  useEffect(() => {
    if (armed) cancelRef.current?.focus();
  }, [armed]);

  useEffect(() => {
    if (phase !== 'idle' || !refocusIdle.current) return;
    refocusIdle.current = false;
    idleRef.current?.focus();
  }, [phase]);

  /** Every way back to idle goes through here. */
  const disarm = () => {
    refocusIdle.current = armedRef.current?.contains(document.activeElement) ?? false;
    setPhase('idle');
  };

  // Layout effect, so the armed line and the armed buttons paint together:
  // a plain effect showed one frame of Cancel + Reset beside the old text.
  useLayoutEffect(() => {
    if (!armed || armedDescription === undefined || !setRowDescription) return;
    setRowDescription(armedDescription);
    return () => setRowDescription(null);
  }, [armed, armedDescription, setRowDescription]);

  if (!armed) {
    // A plain <button> rather than SettingButton, which takes no ref.
    return (
      <button
        ref={idleRef}
        type="button"
        className="st-btn st-btn-danger"
        onClick={() => setPhase('armed')}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="st-confirm" ref={armedRef}>
      <button ref={cancelRef} type="button" className="st-btn st-btn-secondary" onClick={disarm}>
        Cancel
      </button>
      <button
        type="button"
        className="st-btn st-btn-danger-armed"
        onClick={(e) => {
          if (e.detail > 1) return;
          disarm();
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
    </span>
  );
}

// ── Style tiles ───────────────────────────────────────────────────────────

/**
 * Picks judged by eye, each a preview plus its name, so a choice never rests
 * on colour alone. Each tile is a <button> whose only text is the style's
 * name: the demo tour clicks styles by their visible text. The preview is
 * whatever `renderPreview` draws for the id (the Visuals page draws the real
 * style); without one the box stays plain.
 */
export function StyleTiles<T extends string>({
  value,
  options,
  onChange,
  renderPreview,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  renderPreview?: (id: T) => ReactNode;
}) {
  const ids = options.map((o) => o.id);
  const stop = tabStopIndex(ids, value);
  return (
    <div
      className="st-tiles"
      role="radiogroup"
      aria-label="Style"
      onKeyDown={(e) => onRadioKeyDown(e, ids, value, onChange)}
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === stop ? 0 : -1}
          className="st-tile"
          onClick={() => onChange(o.id)}
        >
          <span className="st-tile-preview" aria-hidden="true">
            {renderPreview?.(o.id)}
          </span>
          <span className="st-tile-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

// ── Palette swatches ──────────────────────────────────────────────────────

/** Every palette as a gradient bar with its name under it. Custom shows the
 *  user's own three colours when given them: `PALETTES.custom` holds only the
 *  defaults, and a swatch that didn't match what Custom draws would be a lie. */
export function PaletteSwatches({
  value,
  onChange,
  customColors,
}: {
  value: PaletteId;
  onChange: (v: PaletteId) => void;
  customColors?: [string, string, string];
}) {
  const stop = tabStopIndex(PALETTE_IDS, value);
  return (
    <div
      className="st-swatches"
      role="radiogroup"
      aria-label="Palette"
      onKeyDown={(e) => onRadioKeyDown(e, PALETTE_IDS, value, onChange)}
    >
      {PALETTE_IDS.map((id, i) => {
        const stops =
          id === 'custom' && customColors
            ? buildCustomPalette(customColors).stops
            : PALETTES[id].stops;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === value}
            tabIndex={i === stop ? 0 : -1}
            className="st-swatch"
            onClick={() => onChange(id)}
          >
            <span
              className="st-swatch-bar"
              aria-hidden="true"
              style={{ background: gradientOf(stops) }}
            />
            <span className="st-swatch-label">{PALETTES[id].label}</span>
          </button>
        );
      })}
    </div>
  );
}

function gradientOf(stops: readonly PaletteStop[]): string {
  return `linear-gradient(135deg, ${stops.map((s) => `${s.color} ${s.pos * 100}%`).join(', ')})`;
}

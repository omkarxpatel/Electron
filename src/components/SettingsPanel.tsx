import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type {
  BackgroundVisuals,
  ResolvedSettings,
  SharedSettings,
  StageKey,
  SystemCapture,
  VisualProfile,
  WaveformStyle,
} from '../state/settings';
import { resolveSystemCapture } from '../state/settings';
import { setQueueMode, useQueueMode, type QueueMode } from '../state/queueMode';
import { PALETTES } from '../visualizers/palettes';
import { TIER_KNOBS, TIER_LABELS, type UseQuality } from '../state/quality';
import type { UseTrackMemoryReturn } from '../state/trackMemory';
import type { QualityTier } from '../types/api';
import {
  checkForUpdate,
  dismissVersion,
  downloadUpdate,
  installUpdate,
  openReleasePage,
  useUpdateState,
} from '../lib/updateService';
import type { UpdateState } from '../types/api';
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  settingById,
  type CategoryId,
} from '../settings/catalog';
import { djHideLock, type HideableSpace } from '../spaces/model';
import {
  ConfirmButton,
  Segmented as SettingSegmented,
  SettingButton,
  SettingGroup,
  SettingRow,
  Switch,
} from './settings/controls';

// ── Rows shared by several pages ──────────────────────────────────────────

/** A catalogue row whose control is a switch. The Switch goes to SettingRow
 *  as the control itself, which is what makes the whole row clickable:
 *  wrapped in anything else, a click on the title would do nothing. */
function SwitchRow({
  id,
  checked,
  onChange,
  description,
  locked,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  description?: ReactNode;
  locked?: boolean;
}) {
  return (
    <SettingRow
      id={id}
      description={description}
      locked={locked}
      control={<Switch checked={checked} onChange={onChange} label={settingById(id).title} />}
    />
  );
}

/**
 * Quality tier picker.
 *
 * States what each tier actually does rather than labelling it "quality" and
 * leaving the user to guess — the tier moves render scale and the frame cap,
 * and both are legible as a sentence. It deliberately does not touch particle
 * density or scope ambience: those are literal user-facing multipliers, and a
 * tier that silently clamped them would make their labels a lie.
 */
function PerformanceSection({ quality }: { quality: UseQuality }) {
  const { state, tier, setTier } = quality;
  const knobs = TIER_KNOBS[tier];

  const effect =
    `${knobs.renderScale === 1 ? 'Full resolution' : `${Math.round(knobs.renderScale * 100)}% resolution`}` +
    ` · ${knobs.frameCapHz === null ? 'uncapped frame rate' : `${knobs.frameCapHz} fps cap`}`;

  const origin =
    state.kind !== 'ready'
      ? 'Detecting…'
      : state.profile.source === 'user'
        ? 'Set by you'
        : state.profile.source === 'measured'
          ? 'Measured on this Mac'
          : 'Detected automatically';

  const machine =
    state.kind === 'ready'
      ? [
          state.capability.cpuModel,
          `${state.capability.cpuCount} cores`,
          `${state.capability.primary.refreshHz} Hz`,
          state.capability.canvasAccelerated ? 'GPU accelerated' : 'software rendering',
        ].join(' · ')
      : null;

  return (
    <SettingRow
      id="qualityTier"
      meta={`${effect} · ${origin}${machine ? ` — ${machine}` : ''}`}
      control={
        <SettingSegmented<QualityTier>
          label={settingById('qualityTier').title}
          value={tier}
          options={[
            { id: 'high', label: TIER_LABELS.high },
            { id: 'balanced', label: TIER_LABELS.balanced },
            { id: 'low', label: TIER_LABELS.low },
          ]}
          onChange={(t) => void setTier(t)}
        />
      }
    />
  );
}

const BACKGROUND_HINTS: Record<BackgroundVisuals, string> = {
  full: 'Visuals keep their full frame rate. Covered or minimized, they still pause.',
  reduced: 'The visualizer drops to 30 fps and the EQ meters pause. Covered or minimized, everything pauses.',
  pause: 'Visuals pause until you come back. The sound never changes.',
};

/**
 * What the visuals do while another app has focus and this window is still on
 * screen: the one case the app can't decide for the user, because a second
 * display showing the visualizer is the whole point for some people. A window
 * nobody can see (covered, minimized, on another Space) pauses whatever this
 * says.
 *
 * The description is the picked option's hint alone: the catalogue's general
 * line exists for search, and above the hint it only said the title again.
 */
function BackgroundVisualsRow({
  value,
  onChange,
}: {
  value: BackgroundVisuals;
  onChange: (v: BackgroundVisuals) => void;
}) {
  return (
    <SettingRow
      id="backgroundVisuals"
      description={BACKGROUND_HINTS[value]}
      control={
        <SettingSegmented<BackgroundVisuals>
          label={settingById('backgroundVisuals').title}
          value={value}
          options={[
            { id: 'full', label: 'Full' },
            { id: 'reduced', label: 'Reduced' },
            { id: 'pause', label: 'Pause' },
          ]}
          onChange={onChange}
        />
      }
    />
  );
}

const CAPTURE_HINTS: Record<SystemCapture, string> = {
  auto: 'Captures system audio directly when it can, and falls back to screen sharing when it cannot. Applies the next time capture starts.',
  displayMedia: 'Captures system audio through screen sharing, as before. Choose this if audio stopped working. Applies the next time capture starts.',
};

/**
 * The way out for someone whose audio has broken: it has to be reachable from
 * the panel, because a setting only editable in storage helps nobody who is
 * already stuck.
 */
function SystemCaptureRow({
  value,
  onChange,
}: {
  value: SystemCapture;
  onChange: (v: SystemCapture) => void;
}) {
  return (
    <SettingRow
      id="systemCapture"
      description={`${settingById('systemCapture').description} ${CAPTURE_HINTS[value]}`}
      control={
        <SettingSegmented<SystemCapture>
          label={settingById('systemCapture').title}
          value={value}
          options={[
            { id: 'auto', label: 'Auto' },
            { id: 'displayMedia', label: 'Screen share' },
          ]}
          onChange={onChange}
        />
      }
    />
  );
}

const QUEUE_MODE_HINTS: Record<QueueMode, string> = {
  instant: "Straight into Spotify's queue, so a skip always lands on them. This app can't reorder or remove them there.",
  handoff: 'Held in Up Next, where you can drag or remove them, until 30 s before they play. Early skips can misfire.',
};

/** Reads and writes its own store rather than `settings`: the track menu and
 *  Auto DJ read the mode outside React (src/state/queueMode.ts). */
function QueueModeRow() {
  const mode = useQueueMode();
  return (
    <SettingRow
      id="queueMode"
      description={QUEUE_MODE_HINTS[mode]}
      control={
        <SettingSegmented<QueueMode>
          label={settingById('queueMode').title}
          value={mode}
          options={[
            { id: 'instant', label: 'Right away' },
            { id: 'handoff', label: 'Last 30 s' },
          ]}
          onChange={setQueueMode}
        />
      }
    />
  );
}

const BAR_STYLES = new Set<WaveformStyle>(['bars', 'mirror', 'dots', 'spectrum']);
/** The four styles that share scopeDensity and scopeAmbience: the two radial
 *  ones and the two full-stage copies of them. */
const RADIAL_STYLES = new Set<WaveformStyle>(['lissajous', 'crystal', 'expanse', 'nova']);
/** The two whose figure is a closed curve, where the density slider reads as
 *  resolution rather than as how much of the trace is plotted. */
const CURVE_STYLES = new Set<WaveformStyle>(['crystal', 'nova']);
const RADIAL_LABELS: Partial<Record<WaveformStyle, string>> = {
  lissajous: 'Scope',
  crystal: 'Crystal',
  expanse: 'Expanse',
  nova: 'Nova',
};

// ── Sheet ─────────────────────────────────────────────────────────────────

/** The rail, top to bottom. Each tool can add its own page under Tools later;
 *  About sits on its own under a blank heading. */
const RAIL: readonly { heading: string; items: readonly CategoryId[] }[] = [
  { heading: 'App', items: ['general', 'audio', 'visuals', 'display', 'performance'] },
  { heading: 'Connections', items: ['spotify'] },
  { heading: 'Tools', items: ['launcher'] },
  { heading: '', items: ['about'] },
];

/** How long a row picked in search stays lit. Long enough to find it after
 *  the page jumps, short enough that it doesn't read as a state the row is
 *  in. */
const HIGHLIGHT_MS = 1500;

interface Props {
  open: boolean;
  onClose: () => void;
  /** The page on show. Owned by App so the sheet reopens where it was left
   *  for the rest of the session, and so search can open it at a page. */
  category: CategoryId;
  onCategory: (c: CategoryId) => void;
  /** A catalogue id to scroll to and light up, from search. A row that is
   *  not on the page (a style's knob while another style is picked) is not
   *  an error: the page opens at its top with nothing lit. */
  highlight: string | null;
  /** Whether Auto DJ or a Learn run holds the DJ session. Either locks DJ's
   *  switch on the Launcher page: their only off switches are on the DJ
   *  screen, so hiding it would leave them running with no way to stop. */
  autoDjOn: boolean;
  learnerActive: boolean;
  /** Shared settings flattened with the ACTIVE stage's visual profile, so
   *  every control below reads the values for the stage you're looking at. */
  settings: ResolvedSettings;
  /** Either look, for the Visuals page to edit one without switching mode. */
  resolveFor: (stage: StageKey) => ResolvedSettings;
  /** The look on screen, which the Visuals page starts out editing. */
  activeStage: StageKey;
  update: <K extends keyof SharedSettings>(key: K, value: SharedSettings[K]) => void;
  /** Writes to `stage`'s profile, or the active one — see useSettings.updateVisual. */
  updateVisual: <K extends keyof VisualProfile>(
    key: K,
    value: VisualProfile[K],
    stage?: StageKey,
  ) => void;
  /** Resets only `stage`'s look, or the active one. */
  resetActiveProfile: (stage?: StageKey) => void;
  reset: () => void;
  /** The single useQuality() instance, shared with the visualizer. A second
   *  instance here would hold its own tier, so changing it would never reach
   *  the render path. */
  quality: UseQuality;
  /** The single useTrackMemory() instance, shared with the enhancer that
   *  writes it. A second instance here would hold its own copy of the store
   *  and the two would diverge on the first commit. */
  trackMemory: UseTrackMemoryReturn;
  spotifyAuthed: boolean;
  onReconnectSpotify: () => void;
  onSignOutSpotify: () => void;
}

/**
 * Settings as a sheet docked to the right: a rail of categories, and one page
 * at a time beside it with a line under its title saying what it is for. The
 * page scrolls; the rail and the title stay put.
 *
 * It replaced a 340 px drawer of folding sections, where half the rows
 * explained themselves only in a tooltip and the folds' open state had to be
 * remembered per section to keep it from being a scrolling exercise. Every
 * row here is a control from ./settings/controls with its description shown.
 */
export function SettingsPanel(props: Props) {
  const { open, onClose, category, onCategory, highlight } = props;
  const pageRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Found in the DOM rather than assumed: whether a row is rendered depends on
  // state the search never sees (the picked style, the palette, whether track
  // memory holds anything), and a search hit for a row that isn't there must
  // land on the page, not throw. Set on the element directly, which the rows
  // allow for: SettingRow never renders the attribute when it isn't lit, so
  // React leaves this one alone.
  useEffect(() => {
    if (!open || highlight === null) return;
    const page = pageRef.current;
    if (!page) return;
    const row = page.querySelector<HTMLElement>(`[data-setting-id="${CSS.escape(highlight)}"]`);
    if (!row) {
      page.scrollTop = 0;
      return;
    }
    row.scrollIntoView({ block: 'center' });
    row.setAttribute('data-highlighted', 'true');
    const t = window.setTimeout(() => row.removeAttribute('data-highlighted'), HIGHLIGHT_MS);
    return () => {
      window.clearTimeout(t);
      row.removeAttribute('data-highlighted');
    };
  }, [open, highlight]);

  return (
    <aside
      className={`settings-panel ${open ? 'is-open' : ''}`}
      aria-hidden={!open}
      aria-labelledby={titleId}
    >
      <nav className="settings-rail" aria-label="Settings categories">
        <span className="settings-rail-title" id={titleId}>
          Settings
        </span>
        {RAIL.map((group) => (
          <div
            key={group.items[0]}
            className="settings-rail-group"
            role={group.heading ? 'group' : undefined}
            aria-label={group.heading || undefined}
          >
            <span className="settings-rail-heading" aria-hidden="true">
              {group.heading}
            </span>
            {group.items.map((c) => (
              <button
                key={c}
                type="button"
                className="settings-rail-item"
                aria-current={c === category ? 'page' : undefined}
                onClick={() => onCategory(c)}
              >
                {CATEGORY_LABELS[c]}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="settings-main">
        <header className="settings-head">
          <div className="settings-head-text">
            <h2 className="settings-head-title">{CATEGORY_LABELS[category]}</h2>
            <p className="settings-head-desc">{CATEGORY_DESCRIPTIONS[category]}</p>
          </div>
          <SettingButton ariaLabel="Close settings" onClick={onClose}>
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </SettingButton>
        </header>

        {/* Keyed so every page opens at its top: one scroll position shared
            across pages opened General halfway down, wherever About was left. */}
        <div className="settings-page" ref={pageRef} key={category}>
          <SettingsPage {...props} />
        </div>
      </div>
    </aside>
  );
}

/** Exhaustive with no default, so a new category fails the build until it
 *  has a page. */
function SettingsPage(props: Props) {
  const { settings, update } = props;
  switch (props.category) {
    case 'general':
      return (
        <SettingGroup title="Menu bar">
          <MenuBarSection />
        </SettingGroup>
      );
    case 'audio':
      return <AudioPage settings={settings} update={update} trackMemory={props.trackMemory} />;
    case 'visuals':
      return (
        <LegacyVisualsPage
          settings={settings}
          update={update}
          updateVisual={props.updateVisual}
        />
      );
    case 'display':
      return (
        <SettingGroup>
          <SwitchRow
            id="albumArtBackdrop"
            checked={settings.albumArtBackdrop}
            onChange={(v) => update('albumArtBackdrop', v)}
          />
          <SwitchRow
            id="showLyrics"
            checked={settings.showLyrics}
            onChange={(v) => update('showLyrics', v)}
          />
          <SwitchRow
            id="kineticLyrics"
            checked={settings.kineticLyrics}
            onChange={(v) => update('kineticLyrics', v)}
          />
        </SettingGroup>
      );
    case 'performance':
      return (
        <SettingGroup>
          <PerformanceSection quality={props.quality} />
          <BackgroundVisualsRow
            value={settings.backgroundVisuals}
            onChange={(v) => update('backgroundVisuals', v)}
          />
        </SettingGroup>
      );
    case 'spotify':
      return (
        <>
          <SettingGroup title="Account">
            {props.spotifyAuthed ? (
              <>
                <SettingRow
                  id="spotifyReconnect"
                  control={
                    <SettingButton onClick={props.onReconnectSpotify}>Reconnect</SettingButton>
                  }
                />
                <SettingRow
                  id="spotifySignOut"
                  control={
                    <SettingButton variant="danger" onClick={props.onSignOutSpotify}>
                      Sign out
                    </SettingButton>
                  }
                />
              </>
            ) : (
              <SettingRow
                id="spotifyConnect"
                control={<SettingButton onClick={props.onReconnectSpotify}>Connect</SettingButton>}
              />
            )}
          </SettingGroup>
          <SettingGroup title="Queue">
            <QueueModeRow />
          </SettingGroup>
        </>
      );
    case 'launcher':
      return (
        <LauncherPage
          hidden={settings.hiddenSpaces}
          onHidden={(next) => update('hiddenSpaces', next)}
          autoDjOn={props.autoDjOn}
          learnerActive={props.learnerActive}
        />
      );
    case 'about':
      return (
        <>
          <AboutSection />
          {/* Two-step confirm rather than a confirm() dialog, matching the
              playlist delete in SpotifyTrackList: this wipes both looks and
              the rest of its list, and there is no undo. */}
          <SettingGroup title="Reset">
            <SettingRow
              id="resetDefaults"
              control={
                <ConfirmButton
                  label="Reset…"
                  confirmLabel="Reset"
                  armedDescription="Click Reset again to confirm. There is no undo."
                  onConfirm={props.reset}
                />
              }
            />
          </SettingGroup>
        </>
      );
  }
}

// ── Pages ─────────────────────────────────────────────────────────────────

function AudioPage({
  settings,
  update,
  trackMemory,
}: Pick<Props, 'settings' | 'update' | 'trackMemory'>) {
  const remember = settingById('rememberTracks').description;
  return (
    <>
      <SettingGroup title="Capture" foot="Input and output devices are chosen in the top bar.">
        <SystemCaptureRow
          value={resolveSystemCapture(settings)}
          onChange={(v) => update('systemCapture', v)}
        />
      </SettingGroup>
      <SettingGroup title="Track memory">
        <SwitchRow
          id="rememberTracks"
          checked={settings.rememberTracks}
          onChange={(v) => update('rememberTracks', v)}
          description={
            settings.rememberTracks
              ? `${remember} ${trackMemory.stats.tracks} tracks · ${formatBytes(trackMemory.stats.bytes)}.`
              : remember
          }
        />
        <SwitchRow
          id="autoLevel"
          checked={settings.autoLevel}
          onChange={(v) => update('autoLevel', v)}
        />
        {settings.rememberTracks && trackMemory.stats.tracks > 0 && (
          <SettingRow
            id="forgetTracks"
            control={
              <SettingButton variant="danger" onClick={trackMemory.clear}>
                Clear
              </SettingButton>
            }
          />
        )}
      </SettingGroup>
    </>
  );
}

/**
 * Which tools get a card in Tools. Listen is shown locked on because it is
 * the way back from everything else; Visuals only has no row because it is
 * the overlay on top of a space, not a space; Stems has no row on a Mac that
 * can't run it, where its card never shows anyway.
 */
function LauncherPage({
  hidden,
  onHidden,
  autoDjOn,
  learnerActive,
}: {
  hidden: readonly HideableSpace[];
  onHidden: (next: HideableSpace[]) => void;
  autoDjOn: boolean;
  learnerActive: boolean;
}) {
  const djShown = !hidden.includes('dj');
  // Only hiding is locked. If DJ were already hidden while either ran, a
  // locked switch would keep it hidden too, and the off switch with it.
  const djLock: ReturnType<typeof djHideLock> = djShown
    ? djHideLock({ autoDjOn, learnerActive })
    : { kind: 'free' };
  const setShown = (id: HideableSpace, shown: boolean): void => {
    const rest = hidden.filter((h) => h !== id);
    onHidden(shown ? rest : [...rest, id]);
  };

  return (
    <SettingGroup>
      <SwitchRow id="showListen" checked locked onChange={() => {}} />
      <SwitchRow
        id="hideDj"
        checked={djShown}
        onChange={(v) => setShown('dj', v)}
        locked={djLock.kind === 'locked'}
        description={djLock.kind === 'locked' ? djLock.reason : undefined}
      />
      {window.api.stems.supported && (
        <SwitchRow
          id="hideStems"
          checked={!hidden.includes('stems')}
          onChange={(v) => setShown('stems', v)}
        />
      )}
    </SettingGroup>
  );
}

/** Today's visual controls, as they were, until the Visuals page is rebuilt
 *  from the new controls. Each old section sits in a group card so the page
 *  matches its neighbours' layout. */
function LegacyGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SettingGroup title={title}>
      <div className="settings-legacy">{children}</div>
    </SettingGroup>
  );
}

function LegacyVisualsPage({
  settings,
  update,
  updateVisual,
}: Pick<Props, 'settings' | 'update' | 'updateVisual'>) {
  return (
    <>
      <LegacyGroup title="Style">
        <Segmented
          value={settings.waveformStyle}
          options={[
            { id: 'spectrum', label: 'Spectrum' },
            { id: 'ribbon', label: 'Ribbon' },
            { id: 'radial', label: 'Radial' },
            { id: 'mirror', label: 'Mirror' },
            { id: 'bars', label: 'Bars' },
            { id: 'line', label: 'Line' },
            { id: 'filled', label: 'Filled' },
            { id: 'particles', label: 'Particles' },
            { id: 'silk', label: 'Silk' },
            { id: 'lissajous', label: 'Scope' },
            { id: 'crystal', label: 'Bloom' },
            { id: 'ripples', label: 'Ripples' },
            { id: 'expanse', label: 'Expanse' },
            { id: 'nova', label: 'Nova' },
          ]}
          onChange={(v) => updateVisual('waveformStyle', v as VisualProfile['waveformStyle'])}
        />
      </LegacyGroup>

      {settings.waveformStyle === 'particles' && (
        <LegacyGroup title="Particles">
          <Slider
            label="Density"
            value={settings.particleDensity}
            min={0.15}
            max={2}
            step={0.05}
            onChange={(v) => updateVisual('particleDensity', v)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          <Slider
            label="Size"
            value={settings.particleSize}
            min={0.3}
            max={2.5}
            step={0.05}
            onChange={(v) => updateVisual('particleSize', v)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
        </LegacyGroup>
      )}

      {RADIAL_STYLES.has(settings.waveformStyle) && (
        <LegacyGroup title={RADIAL_LABELS[settings.waveformStyle] ?? 'Scope'}>
          {/* One stored value, two meanings — see scopeDensity in settings.ts. */}
          <Slider
            label={CURVE_STYLES.has(settings.waveformStyle) ? 'Resolution' : 'Density'}
            value={settings.scopeDensity}
            min={0.05}
            max={1}
            step={0.01}
            onChange={(v) => updateVisual('scopeDensity', v)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          {/* Immersive only, because the effect is: four corner glows have
              nowhere to go across a 110px strip, so the banner profile
              never draws them and a slider here would be inert. */}
          {settings.immersive && (
            <Slider
              label="Ambience"
              value={settings.scopeAmbience}
              min={0}
              max={2}
              step={0.05}
              onChange={(v) => updateVisual('scopeAmbience', v)}
              format={(v) => (v === 0 ? 'off' : `${Math.round(v * 100)}%`)}
            />
          )}
        </LegacyGroup>
      )}

      {BAR_STYLES.has(settings.waveformStyle) && (
        <LegacyGroup title="Bar shape">
          <Slider
            label="Width"
            value={settings.barWidth}
            min={1}
            max={12}
            step={1}
            onChange={(v) => updateVisual('barWidth', v)}
            format={(v) => `${v.toFixed(0)} px`}
          />
          <Slider
            label="Gap"
            value={settings.barGap}
            min={0}
            max={6}
            step={1}
            onChange={(v) => updateVisual('barGap', v)}
            format={(v) => `${v.toFixed(0)} px`}
          />
        </LegacyGroup>
      )}

      <LegacyGroup title="Motion">
        <Slider
          label="Glow"
          value={settings.glow}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => updateVisual('glow', v)}
        />
        <Slider
          label="Motion trail"
          value={settings.trail}
          min={0}
          max={0.6}
          step={0.01}
          onChange={(v) => updateVisual('trail', v)}
        />
        <Slider
          label={settings.autoGain ? 'Sensitivity (trim)' : 'Sensitivity'}
          value={settings.sensitivity}
          min={0.5}
          max={10}
          step={0.05}
          onChange={(v) => updateVisual('sensitivity', v)}
          format={(v) => `${v.toFixed(2)}×`}
          trailing={
            <button
              type="button"
              className={`segmented-button ${settings.autoGain ? 'is-active' : ''}`}
              onClick={() => updateVisual('autoGain', !settings.autoGain)}
              title="Auto level: normalizes loudness across songs so quiet tracks don't disappear and loud ones don't clip"
            >
              Auto
            </button>
          }
        />
        <Slider
          label="Smoothing"
          value={settings.smoothing}
          min={0}
          max={.95}
          step={0.01}
          onChange={(v) => updateVisual('smoothing', v)}
        />
        <ToggleRow
          title="Spatial spectrum"
          hint="Lows drive the left, highs drive the right"
          value={settings.spectralPosition}
          onToggle={() => updateVisual('spectralPosition', !settings.spectralPosition)}
          tooltip="Low frequencies drive the left side, highs drive the right — each part of the visual reacts to the audio at its position."
        />
      </LegacyGroup>

      <LegacyGroup title="Palette">
        <div className="palette-grid">
          {Object.values(PALETTES).map((p) => (
            <button
              key={p.id}
              className={`palette-swatch ${settings.palette === p.id ? 'is-active' : ''}`}
              onClick={() => update('palette', p.id as SharedSettings['palette'])}
              aria-label={p.label}
              style={{
                background: `linear-gradient(135deg, ${(p.id === 'custom'
                  ? settings.customColors.map((c, i) => ({ color: c, pos: i / 2 }))
                  : p.stops
                )
                  .map((s) => `${s.color} ${s.pos * 100}%`)
                  .join(', ')})`,
              }}
            >
              <span className="palette-label">{p.label}</span>
            </button>
          ))}
        </div>
        <ToggleRow
          title="Auto-tint from album art"
          hint="Overrides the palette above with colors from the current track"
          value={settings.autoTintFromAlbumArt}
          onToggle={() => update('autoTintFromAlbumArt', !settings.autoTintFromAlbumArt)}
          tooltip={"When on, colors are extracted from the currently-playing Spotify track's album art and override the palette above. When off, the palette above is used literally."}
        />
        {settings.palette === 'custom' && (
          <div className="custom-palette-row">
            {(['Low', 'Mid', 'High'] as const).map((label, i) => (
              <label className="custom-swatch" key={label}>
                <input
                  type="color"
                  value={settings.customColors[i]}
                  onChange={(e) => {
                    const next = [...settings.customColors] as [string, string, string];
                    next[i] = e.target.value;
                    update('customColors', next);
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        )}
      </LegacyGroup>
    </>
  );
}

/**
 * Launch-at-login + hide-to-menu-bar controls.
 *
 * Unlike everything else in this panel, launch-at-login isn't app settings —
 * it's OS state (a macOS login item), owned by the main process. So it has
 * its own fetch on mount and subscribes to `onChange`, which fires when the
 * same option is toggled from the tray menu. Without that subscription the
 * two controls would silently disagree.
 */
function MenuBarSection() {
  const [atLogin, setAtLogin] = useState<boolean | null>(null);
  const [notchOn, setNotchOn] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.api.loginItem
      .get()
      .then((value) => {
        if (!cancelled) setAtLogin(value);
      })
      .catch(() => {
        if (!cancelled) setAtLogin(false);
      });
    const off = window.api.loginItem.onChange((value) => setAtLogin(value));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Same story as launch-at-login: main owns it (it has to, the HUD is
  // created before any renderer exists) and the tray can change it too.
  useEffect(() => {
    let cancelled = false;
    void window.api.notch
      .getEnabled()
      .then((value) => {
        if (!cancelled) setNotchOn(value);
      })
      .catch(() => {
        if (!cancelled) setNotchOn(false);
      });
    const off = window.api.notch.onEnabledChange((value) => setNotchOn(value));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const toggleNotch = useCallback((): void => {
    // Until `getEnabled` answers, the row renders "Off" whatever the truth is,
    // so a click here would act on a state we don't have yet — and toggling
    // the HUD off when the user meant to turn it on looks like the switch is
    // broken rather than racing.
    if (notchOn === null) return;
    const next = !notchOn;
    setNotchOn(next); // optimistic — creating the window takes a moment
    void window.api.notch
      .setEnabled(next)
      .then((actual) => setNotchOn(actual))
      .catch(() => setNotchOn(!next));
  }, [notchOn]);

  const toggle = useCallback((): void => {
    const next = !(atLogin ?? false);
    setAtLogin(next); // optimistic — the write is fast but not instant
    void window.api.loginItem
      .set(next)
      // Main re-reads the login item and returns the truth; if the OS
      // refused the write, snap back rather than showing a lie.
      .then((actual) => setAtLogin(actual))
      .catch(() => setAtLogin(!next));
  }, [atLogin]);

  return (
    <>
      <SwitchRow id="notchHud" checked={notchOn ?? false} onChange={() => toggleNotch()} />
      <SwitchRow id="launchAtLogin" checked={atLogin ?? false} onChange={() => toggle()} />
      <SettingRow
        id="hideToMenuBar"
        control={
          <SettingButton onClick={() => void window.api.window.hide()}>Hide</SettingButton>
        }
      />
    </>
  );
}

/** Both feedback buttons land here. There is no backend to receive a report,
 *  so they open a pre-filled GitHub issue in the user's browser instead —
 *  same repo `build.publish` in package.json already points at. */
const ISSUES_URL = 'https://github.com/omkarxpatel/Electron/issues/new';

/**
 * Pre-fills the environment line, because it is the thing every bug report
 * gets asked for afterwards and the thing a user is least able to answer.
 * All three values are synchronous renderer state — no IPC round-trip, so
 * the browser opens on the click rather than a tick later.
 */
/** Never let the rejection vanish. Main REFUSES urls outside its allowlist by
 *  throwing, and these callers used to `void` the promise — so when the
 *  allowlist and the URL disagreed, the buttons did nothing and said nothing.
 *  A console error is not much, but it is the difference between a five
 *  minute fix and a mystery. */
function openIssueOrWarn(kind: 'bug' | 'feedback'): void {
  openIssue(kind).catch((err) => {
    console.error(`[settings] could not open the ${kind} issue page`, err);
  });
}

function openIssue(kind: 'bug' | 'feedback'): Promise<void> {
  const env = [
    `App ${window.api.app.version} (${window.api.app.arch})`,
    `Electron ${window.api.electronVersion}`,
    window.api.platform,
  ].join(' · ');

  const body =
    kind === 'bug'
      ? `**What happened?**\n\n\n**What did you expect instead?**\n\n\n**Steps to reproduce**\n1. \n2. \n\n---\n${env}\n`
      : `**What would you like to see?**\n\n\n**Why would it help?**\n\n\n---\n${env}\n`;

  const params = new URLSearchParams({
    title: kind === 'bug' ? '[Bug] ' : '[Feedback] ',
    labels: kind === 'bug' ? 'bug' : 'enhancement',
    body,
  });
  return window.api.shell.openExternal(`${ISSUES_URL}?${params.toString()}`);
}

/**
 * Version + auto-update status mirror of the main-process state machine.
 * Renders the same state the top-bar UpdateBanner renders, but in a denser
 * Settings-panel form factor: always visible (even when up-to-date), with
 * a manual "Check for updates" trigger for users who want to force a check.
 *
 * All state lives in updateService — this is a pure consumer.
 */
function AboutSection() {
  const version = window.api.app.version;
  const state = useUpdateState();
  /** null until main answers. Same shape as the notch toggle above: the
   *  value is owned by main, so there is a window where we do not know it
   *  and must not render a switch claiming either position. */
  const [autoInstall, setAutoInstall] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    void window.api.update
      .getAutoInstall()
      .then((on) => {
        if (alive) setAutoInstall(on);
      })
      .catch(() => {
        if (alive) setAutoInstall(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggleAutoInstall = useCallback((): void => {
    if (autoInstall === null) return;
    const next = !autoInstall;
    setAutoInstall(next);
    void window.api.update
      .setAutoInstall(next)
      // Main returns what it actually persisted, so a preference that failed
      // to write puts the switch back instead of promising a restart.
      .then((actual) => setAutoInstall(actual))
      .catch(() => setAutoInstall(!next));
  }, [autoInstall]);

  const handleCheck = useCallback(() => void checkForUpdate(), []);

  return (
    <SettingGroup>
      {/* The version is the row's title and the update status its
          description, so the one line answers "am I up to date?". Search
          finds it as Check for updates, its button. */}
      <SettingRow
        id="checkUpdates"
        title={`Version ${version}`}
        description={formatStateSummary(state)}
        control={
          <SettingButton
            onClick={handleCheck}
            busy={state.kind === 'checking' || state.kind === 'downloading'}
          >
            {state.kind === 'checking' ? 'Checking…' : 'Check for updates'}
          </SettingButton>
        }
      />
      <UpdateNotice state={state} onRetry={handleCheck} />
      <SwitchRow
        id="autoInstall"
        checked={autoInstall ?? false}
        onChange={() => toggleAutoInstall()}
        description={
          autoInstall
            ? 'Restarts on its own once nothing is playing.'
            : 'Ask before installing, as now.'
        }
      />
      <SettingRow
        id="reportBug"
        control={<SettingButton onClick={() => openIssueOrWarn('bug')}>Report a bug</SettingButton>}
      />
      <SettingRow
        id="sendFeedback"
        control={
          <SettingButton onClick={() => openIssueOrWarn('feedback')}>Send feedback</SettingButton>
        }
      />
    </SettingGroup>
  );
}

/** What to do about an update in progress, under the version row. Nothing
 *  for the states that need nothing doing (idle, checking, up to date,
 *  skipped): the version row's description already says those. */
function UpdateNotice({ state, onRetry }: { state: UpdateState; onRetry: () => void }) {
  const handleDownload = useCallback(() => void downloadUpdate(), []);
  const handleInstall = useCallback(() => void installUpdate(), []);
  const handleOpenPage = useCallback(
    (url?: string) => void openReleasePage(url),
    [],
  );
  const handleSkip = useCallback(
    (v: string) => void dismissVersion(v),
    [],
  );

  let notice: ReactNode = null;

  if (state.kind === 'available') {
    notice = (
      <div className="settings-about-update">
        <div className="settings-about-update-text">
          <strong>v{state.version} is available</strong>
          <span className="settings-about-update-asset">
            Download it to install on your next quit, or skip this version.
          </span>
        </div>
        <div className="settings-about-update-actions">
          <SettingButton onClick={handleDownload}>Download</SettingButton>
          <SettingButton onClick={() => handleOpenPage(state.releasePageUrl)}>
            View release
          </SettingButton>
          <SettingButton onClick={() => handleSkip(state.version)}>Skip</SettingButton>
        </div>
      </div>
    );
  }

  if (state.kind === 'downloading') {
    notice = (
      <div className="settings-about-update">
        <div className="settings-about-update-text">
          <strong>Downloading v{state.version}</strong>
          <span className="settings-about-update-asset">
            {state.progress.percent.toFixed(0)}% · {formatBytes(state.progress.transferred)} /{' '}
            {formatBytes(state.progress.total)}
          </span>
        </div>
        <div className="settings-about-progress" role="progressbar" aria-valuenow={state.progress.percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="settings-about-progress-fill" style={{ width: `${state.progress.percent}%` }} />
        </div>
      </div>
    );
  }

  if (state.kind === 'downloaded') {
    notice = (
      <div className="settings-about-update">
        <div className="settings-about-update-text">
          <strong>v{state.version} ready to install</strong>
          <span className="settings-about-update-asset">
            Restart now, or it installs on your next quit. Settings and Spotify
            auth are preserved.
          </span>
        </div>
        <div className="settings-about-update-actions">
          <SettingButton onClick={handleInstall}>Restart now</SettingButton>
        </div>
      </div>
    );
  }

  if (state.kind === 'error') {
    notice = (
      <div className="settings-about-update settings-about-update-error">
        <div className="settings-about-update-text">
          <strong>{state.category === 'network' ? "Couldn't reach the update server" : 'Update check failed'}</strong>
          <span className="settings-about-update-asset">{truncate(state.message, 140)}</span>
        </div>
        <div className="settings-about-update-actions">
          {state.canRetry && <SettingButton onClick={onRetry}>Retry</SettingButton>}
          <SettingButton onClick={() => handleOpenPage(state.lastReleasePageUrl)}>
            Open release page
          </SettingButton>
        </div>
      </div>
    );
  }

  if (state.kind === 'manual-fallback') {
    notice = (
      <div className="settings-about-update settings-about-update-error">
        <div className="settings-about-update-text">
          <strong>Auto-update couldn't finish</strong>
          <span className="settings-about-update-asset">{state.reason}</span>
        </div>
        <div className="settings-about-update-actions">
          <SettingButton onClick={() => handleOpenPage(state.releasePageUrl)}>
            Download manually
          </SettingButton>
        </div>
      </div>
    );
  }

  return notice && <div className="settings-about-notice">{notice}</div>;
}

function formatStateSummary(state: UpdateState): string {
  switch (state.kind) {
    case 'idle': return 'Idle';
    case 'checking': return 'Checking…';
    case 'up-to-date': return `Up to date · last checked ${formatRelative(state.checkedAt)}`;
    case 'skipped': return `v${state.version} available · you skipped it`;
    case 'available': return `v${state.version} available`;
    case 'downloading': return `Downloading v${state.version} (${state.progress.percent.toFixed(0)}%)`;
    case 'downloaded': return `v${state.version} ready to install`;
    case 'error': return 'Update check failed';
    case 'manual-fallback': return 'Auto-install failed — manual download required';
  }
}

function formatRelative(ts: number): string {
  const delta = Date.now() - ts;
  if (delta < 60_000) return 'just now';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} min ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} hr ago`;
  return `${Math.floor(delta / 86_400_000)} days ago`;
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  trailing?: React.ReactNode;
}

/** Standalone on/off setting. Own layout rather than borrowing `.slider-row`,
 *  which is shaped for a range input and left toggles cramped against their
 *  label. Renders a <div>, not a <label> — a <label> wrapping a <button> is
 *  invalid and made the whole row a confusing double click target. */
function ToggleRow({
  title,
  hint,
  value,
  onToggle,
  tooltip,
}: {
  title: string;
  hint?: string;
  value: boolean;
  onToggle: () => void;
  tooltip?: string;
}) {
  return (
    <div className="setting-toggle-row">
      <span className="setting-toggle-label">
        <span className="setting-toggle-title">{title}</span>
        {hint && <span className="setting-toggle-hint">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        className={`segmented-button ${value ? 'is-active' : ''}`}
        onClick={onToggle}
        title={tooltip}
      >
        {value ? 'On' : 'Off'}
      </button>
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, format, trailing }: SliderProps) {
  const display = format ? format(value) : value.toFixed(2);
  return (
    <label className="slider-row">
      <div className="slider-labels">
        <span>{label}</span>
        <span className="slider-value">
          {trailing}
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (v: T) => void;
}

function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.id}
          className={`segmented-button ${value === o.id ? 'is-active' : ''}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

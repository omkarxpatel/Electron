import { memo, useCallback, useState } from 'react';
import { AudioSourceSelector } from './AudioSourceSelector';
import { OutputDeviceSelector } from './OutputDeviceSelector';
import { ToolsLauncher } from './ToolsLauncher';
import { RoutingPill, type RoutingFace } from './RoutingPill';
import type { SourceMode } from '../audio/useAudioSource';
import type { SinkVolumeState } from '../types/api';
import type { ToolCard, ToolId } from '../spaces/model';
import type { SettingEntry } from '../settings/catalog';

/**
 * Top app bar: logo, wordmark, then Tools, the routing pill and the gear.
 *
 * Open/closed state lives in the parent, which needs it for Esc and the
 * shortcuts. The one thing held here is the pill's face: the names the two
 * pickers report, which change rarely and which nothing above the bar reads,
 * so App does not re-render when a device is renamed or disconnects.
 */

/** Shown on the controls Stems takes away while it is open. */
const STEMS_INERT_TITLE = 'Leave Stems to change this';

interface Props {
  // Audio source
  sourceMode: SourceMode;
  sourceDeviceId: string | null;
  sourceBusy: boolean;
  sourceError: string | null;
  onUseSystemAudio: () => void;
  onUseDevice: (id: string) => void;
  onDisconnect: () => void;
  // Audio output
  outputDeviceId: string | null;
  onSelectOutput: (id: string | null) => void;
  sinkVolume: SinkVolumeState;
  // Raw bypass (the wordmark)
  rawBypass: boolean;
  onToggleRawBypass: () => void;
  // Settings drawer
  panelOpen: boolean;
  onTogglePanel: () => void;
  // Tools launcher
  launcherOpen: boolean;
  launcherFocusSearch: boolean;
  launcherFocusTool: ToolId | null;
  onLauncherChange: (open: boolean, focusSearch?: boolean) => void;
  cards: ToolCard[];
  toolsDot: boolean;
  onPickTool: (id: ToolId) => void;
  onPickSetting: (entry: SettingEntry) => void;
  // Routing pill
  routingOpen: boolean;
  onRoutingChange: (open: boolean) => void;
  /** Stems is open. Separation is running on what is captured now, so the
   *  devices, the bypass and a reload are out of reach until it is left, as
   *  they were when Stems covered the bar. Tools and the gear stay live. */
  stemsInert: boolean;
}

export const ChromeBar = memo(ChromeBarImpl);

function ChromeBarImpl({
  sourceMode,
  sourceDeviceId,
  sourceBusy,
  sourceError,
  onUseSystemAudio,
  onUseDevice,
  onDisconnect,
  outputDeviceId,
  onSelectOutput,
  sinkVolume,
  rawBypass,
  onToggleRawBypass,
  panelOpen,
  onTogglePanel,
  launcherOpen,
  launcherFocusSearch,
  launcherFocusTool,
  onLauncherChange,
  cards,
  toolsDot,
  onPickTool,
  onPickSetting,
  routingOpen,
  onRoutingChange,
  stemsInert,
}: Props) {
  // Empty until the pickers' first report, from their mount effects: one
  // frame at launch.
  const [inputName, setInputName] = useState('');
  const [output, setOutput] = useState<{ label: string; missing: boolean }>({ label: '', missing: false });
  const face: RoutingFace = {
    input: inputName,
    output: output.label,
    // mode is set only once a capture has started, so anything but 'none'
    // is sound arriving.
    state: sourceError ? 'error' : sourceMode !== 'none' ? 'live' : 'idle',
    error: sourceError,
    busy: sourceBusy,
    outputMissing: output.missing,
  };

  return (
    <header className="topbar">
      <div className="brand">
        <ReloadLogo inert={stemsInert} />
        {/* The wordmark takes the whole chain out of circuit.
            Answering "what does this actually sound like?" by hand meant
            three controls in three places -- Live in the EQ header, the
            enhancer's ON, and the effects A/B behind its popover -- so it
            was never the one keypress it should be. This drives the same
            A/B switch the Effects panel does, and turns Live on when it is
            off, because with the Mac's output pointed at BlackHole an app
            that is not playing is not "unprocessed", it is silent. */}
        <button
          type="button"
          className="title brand-bypass"
          onClick={onToggleRawBypass}
          aria-pressed={rawBypass}
          disabled={stemsInert}
          title={
            stemsInert
              ? STEMS_INERT_TITLE
              : rawBypass
                ? 'Hearing the input untouched. Click to put the EQ, enhancer and effects back in circuit.'
                : 'Play the input untouched -- EQ, enhancer and effects out of circuit'
          }
        >
          Electron
          {rawBypass && <span className="brand-raw">RAW</span>}
        </button>
      </div>
      <div className="topbar-right">
        <ToolsLauncher
          open={launcherOpen}
          onOpenChange={onLauncherChange}
          focusSearch={launcherFocusSearch}
          focusTool={launcherFocusTool}
          cards={cards}
          dot={toolsDot}
          onPickTool={onPickTool}
          onPickSetting={onPickSetting}
        />
        <RoutingPill open={routingOpen} onOpenChange={onRoutingChange} inert={stemsInert} face={face}>
          <span className="rp-section">Input</span>
          <AudioSourceSelector
            mode={sourceMode}
            deviceId={sourceDeviceId}
            busy={sourceBusy}
            error={sourceError}
            onUseSystemAudio={onUseSystemAudio}
            onUseDevice={onUseDevice}
            onDisconnect={onDisconnect}
            // null here means "System default", which is not a non-choice — it
            // routes to the OS default output, the device enumerateDevices()
            // lists under the id `default`.
            outputDeviceId={outputDeviceId ?? 'default'}
            onFace={setInputName}
          />
          <span className="rp-section">Output</span>
          <OutputDeviceSelector
            outputDeviceId={outputDeviceId}
            onSelect={onSelectOutput}
            sinkVolume={sinkVolume}
            // Only 'device' mode captures a device. System-audio capture takes
            // whatever the OS plays, so there is no one device to collide with.
            inputDeviceId={sourceMode === 'device' ? sourceDeviceId : null}
            onFace={setOutput}
          />
        </RoutingPill>
        <button
          className="icon-button gear-button"
          onClick={onTogglePanel}
          aria-label="Settings"
          aria-pressed={panelOpen}
        >
          <GearIcon />
        </button>
      </div>
    </header>
  );
}

/**
 * The brand mark, which turns into a reload control when you reach for it.
 *
 * It is the escape hatch for the states the UI has no button for: an audio
 * graph that has stopped, a visualizer that froze, a bundle left stale by an
 * update. Quitting and reopening did that already — this is the same thing
 * without losing the window, and it is parked on the logo because that is
 * dead space in the title bar rather than another icon to learn.
 *
 * The bars do not become the arrow: four straight lines and a circle share
 * no point for point morph worth writing. They hand over instead — the bars
 * drop back and turn away as the arrow turns in — which at this size reads
 * as one mark changing its mind.
 */
function ReloadLogo({ inert }: { inert: boolean }) {
  const [reloading, setReloading] = useState(false);

  const reload = useCallback((): void => {
    setReloading(true);
    // The page is torn down from under us, so there is no success path to
    // handle and nothing to sequence after it. A rejection only means the
    // reload never started, which leaves the spinner lying.
    void window.api.app.reload().catch((err) => {
      console.error('ChromeBar: reload failed', err);
      setReloading(false);
    });
  }, []);

  return (
    <button
      type="button"
      className="brand-reload"
      data-reloading={reloading ? 'true' : 'false'}
      onClick={reload}
      disabled={inert}
      aria-label="Reload the app"
      title={inert ? STEMS_INERT_TITLE : 'Reload the app'}
    >
      <LogoIcon />
      <RefreshIcon />
    </button>
  );
}

function LogoIcon() {
  return (
    <svg
      className="brand-logo"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="5" y1="15" x2="5" y2="9" />
      <line x1="10" y1="18" x2="10" y2="6" />
      <line x1="14.5" y1="16" x2="14.5" y2="8" />
      <line x1="19" y1="14" x2="19" y2="10" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg
      className="brand-refresh"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <polyline points="20 4 20 10 14 10" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

import { useEffect, useMemo, useRef } from 'react';
import type { StemsSession } from '../state/useStemsSession';
import type { StemsState } from '../audio/stemsMachine';
import { laneValue } from '../audio/stemEnvelopes';
import { MAX_WINDOW_MS, STEM_DISPLAY_ORDER, STEM_ORDER, effectiveGains } from '../audio/stemsTiming';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { StemLanes } from './StemLanes';
import { StemSpectrum } from './StemSpectrum';
import { StemStage } from './StemStage';
import { PART_COLOURS, PART_LABELS } from './stemColours';

/**
 * The Stems screen: what is playing, split into vocals, drums, bass and other,
 * each with its own solo, mute and level.
 *
 * The rows are here. The scrolling lanes, the spectrum and the stereo stage
 * are drawn into `.stems-lanes`, `.stems-spectrum` and `.stems-stage` by
 * StemLanes, StemSpectrum and StemStage.
 */

interface Props {
  session: StemsSession;
  /** False once nobody can see the window: the meters stop scheduling frames. */
  active: boolean;
  panelOpen: boolean;
  onTogglePanel: () => void;
  /** What the macOS slider took off the capture, in dB, for the visuals to add back. */
  captureCompensationDb: number;
}

export function StemsScreen({ session, active, panelOpen, onTogglePanel, captureCompensationDb }: Props) {
  const { state, mix, setPart, envelopes, close } = session;
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const meterActive = active && budgetActive;

  const meterRefs = useRef<Array<HTMLDivElement | null>>([]);
  // The loop outlives any one render; it reads the newest of these.
  const gains = useMemo(() => effectiveGains(mix).gains, [mix]);
  const gainsRef = useRef(gains);
  gainsRef.current = gains;
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;

  // The player mutates the ring in place from its envelope events and nothing
  // re-renders when it does, so a meter read at render time would freeze. One
  // rAF loop writes the DOM directly. Inactive means no frame is scheduled.
  useEffect(() => {
    if (!meterActive) return;
    let rafId = 0;
    let lastTick = 0;
    // What the last frame wrote from. The newest point only moves when an
    // envelope post lands, 20 times a second, so most frames rewrote the same
    // four values. Reset with the effect, so the first frame always writes.
    let drawnHead = -1;
    let drawnCount = -1;
    let drawnGains: readonly number[] | null = null;
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      lastTick = now;
      const gains = gainsRef.current;
      if (envelopes.head === drawnHead && envelopes.count === drawnCount && gains === drawnGains) return;
      drawnHead = envelopes.head;
      drawnCount = envelopes.count;
      drawnGains = gains;
      STEM_DISPLAY_ORDER.forEach((name, row) => {
        const el = meterRefs.current[row];
        if (!el) return;
        // The ring and the gains are in STEM_ORDER, the rows are not.
        const idx = STEM_ORDER.indexOf(name);
        const v = Math.min(1, Math.max(0, laneValue(envelopes, idx, 0) * gains[idx]));
        el.style.setProperty('--level', v.toFixed(3));
      });
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [meterActive, envelopes]);

  return (
    <section className="stems-screen" aria-label="Stems">
      <header className="stems-header">
        <span className="stems-title">STEMS</span>
        <StemsPill state={state} />
        <div className="stems-controls">
          <button className="immersive-chip" onClick={onTogglePanel} aria-pressed={panelOpen} title="Visual settings">
            Settings
          </button>
          <button className="immersive-chip" onClick={close} title="Exit Stems (Esc)">
            Exit stems
          </button>
        </div>
      </header>

      <div className="stems-body">
        <div className="stems-rows">
          {STEM_DISPLAY_ORDER.map((name, row) => {
            const part = mix[name];
            return (
              <div className="stems-row" key={name} style={{ ['--part' as string]: PART_COLOURS[name] }}>
                <span className="stems-name">
                  <span className="stems-dot" aria-hidden />
                  {PART_LABELS[name]}
                </span>
                <button
                  className="stems-toggle"
                  aria-pressed={part.solo}
                  aria-label={`Solo ${PART_LABELS[name]}`}
                  onClick={() => setPart(name, { solo: !part.solo })}
                >
                  S
                </button>
                <button
                  className="stems-toggle"
                  aria-pressed={part.mute}
                  aria-label={`Mute ${PART_LABELS[name]}`}
                  onClick={() => setPart(name, { mute: !part.mute })}
                >
                  M
                </button>
                <div
                  className="stems-meter"
                  ref={(el) => {
                    meterRefs.current[row] = el;
                  }}
                  aria-hidden
                >
                  <div className="stems-meter-fill" />
                </div>
                <input
                  className="stems-level"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(part.level * 100)}
                  aria-label={`${PART_LABELS[name]} level`}
                  onChange={(e) => setPart(name, { level: Number(e.target.value) / 100 })}
                />
                <span className="stems-percent">{Math.round(part.level * 100)}%</span>
              </div>
            );
          })}
        </div>
        <div className="stems-lanes">
          <StemLanes envelopes={envelopes} mix={mix} active={active} />
          <StemsOverlay state={state} />
        </div>
      </div>

      <div className="stems-panel">
        <div className="stems-spectrum">
          <StemSpectrum player={session.player} mix={mix} active={active} />
        </div>
        <div className="stems-stage">
          <StemStage player={session.player} mix={mix} active={active} compensationDb={captureCompensationDb} />
        </div>
      </div>
    </section>
  );
}

// ── Pill ──────────────────────────────────────────────────────────────────

function StemsPill({ state }: { state: StemsState }) {
  if (state.kind !== 'filling' && state.kind !== 'running') return null;
  const late = state.kind === 'running' && state.late;
  return (
    <span className="stems-pill" data-late={late ? 'true' : 'false'}>
      ● {state.delayS.toFixed(1)} s behind live
      {late && ' · separation fell behind'}
    </span>
  );
}

// ── Overlay ───────────────────────────────────────────────────────────────

function StemsOverlay({ state }: { state: StemsState }) {
  switch (state.kind) {
    case 'preparing':
      return <div className="stems-overlay">Preparing separation…</div>;
    case 'downloading': {
      const pct = state.totalBytes > 0 ? Math.floor((state.receivedBytes / state.totalBytes) * 100) : 0;
      return <div className="stems-overlay">Downloading the separation model… {pct}%</div>;
    }
    case 'filling':
      return <div className="stems-overlay">Separating…</div>;
    case 'too-slow':
      return (
        <div className="stems-overlay">
          <div>This Mac can't separate in real time</div>
          <div className="stems-overlay-detail">
            Its slowest window took {(state.slowestMs / 1000).toFixed(2)} s; the limit is {(MAX_WINDOW_MS / 1000).toFixed(2)} s.
          </div>
        </div>
      );
    case 'unsupported':
      return <div className="stems-overlay">{state.reason}</div>;
    case 'error':
      return <div className="stems-overlay">{state.message}</div>;
    default:
      return null;
  }
}

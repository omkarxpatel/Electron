import { useEffect, useMemo, useRef } from 'react';
import type { StemsSession } from '../state/useStemsSession';
import type { StemsState } from '../audio/stemsMachine';
import { holdPeak, levelFraction, meterPeak, type PeakHold } from '../audio/stemEnvelopes';
import { MAX_WINDOW_MS, STEM_DISPLAY_ORDER, STEM_ORDER, effectiveGains } from '../audio/stemsTiming';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { useHeardPlayback } from '../state/useHeardPlayback';
import { useLyrics } from '../lyrics/useLyrics';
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

// The newest 100 ms of points: one point flickers with the analyser's block
// size, the max over a short window is steady.
const METER_WINDOW_POINTS = 10;

interface Props {
  session: StemsSession;
  /** False once nobody can see the window: the meters stop scheduling frames. */
  active: boolean;
  panelOpen: boolean;
  onTogglePanel: () => void;
  /** What the macOS slider took off the capture, in dB, for the visuals to add
   *  back: the value for what is heard, not the slider now. The stems drawn here
   *  were captured D ago, under the slider as it was then (useHeardValue). */
  captureCompensationDb: number;
  /** Whether App is drawing the lyric line over this screen (settings.showLyrics). */
  lyricsShown: boolean;
}

export function StemsScreen({ session, active, panelOpen, onTogglePanel, captureCompensationDb, lyricsShown }: Props) {
  const { state, mix, setPart, envelopes, close } = session;
  const { active: budgetActive, frameCapHz } = useFrameBudget();
  const meterActive = active && budgetActive;

  // Same arguments as ImmersiveLyrics, so the cache and the in-flight dedupe
  // share one fetch. With lyrics off the title is null: useLyrics then does
  // nothing, so a track the user chose not to see lyrics for is not sent to
  // the lyrics service just to size a padding.
  const { playback } = useHeardPlayback();
  const track = playback?.item ?? null;
  const lyrics = useLyrics(
    lyricsShown ? (track?.name ?? null) : null,
    track?.artists?.[0]?.name ?? null,
    track?.album?.name,
    track?.duration_ms,
  );
  const lyricSpace = lyricsShown && (lyrics.loading || lyrics.lines.length > 0) ? 'reserved' : 'none';

  const meterRefs = useRef<Array<HTMLDivElement | null>>([]);
  // The loop outlives any one render; it reads the newest of these.
  const gains = useMemo(() => effectiveGains(mix).gains, [mix]);
  const gainsRef = useRef(gains);
  gainsRef.current = gains;
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;
  const compensationDbRef = useRef(captureCompensationDb);
  compensationDbRef.current = captureCompensationDb;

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
    let drawnCompensationDb = NaN;
    // Peak-hold per row, and when the holds were last advanced. A skipped
    // frame must not lose its time: the next one charges the whole gap.
    const holds: PeakHold[] = STEM_DISPLAY_ORDER.map(() => ({ value: 0, heldMs: 0 }));
    let holdsAt = 0;
    // True while any marker sits above its meter, held or falling. Such a
    // frame cannot be skipped: a paused track changes nothing in the ring,
    // and its marker would hang there forever.
    let unsettled = false;
    const tick = (now: number): void => {
      rafId = requestAnimationFrame(tick);
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      lastTick = now;
      const gains = gainsRef.current;
      const compensationDb = compensationDbRef.current;
      if (
        !unsettled && envelopes.head === drawnHead && envelopes.count === drawnCount
        && gains === drawnGains && compensationDb === drawnCompensationDb
      ) {
        // Every marker is at its meter, so nothing is held or falling and this
        // time is owed to no one. Left uncharged, the first frame after a
        // long quiet stretch would bill all of it to a fresh hold and drop
        // the marker with no 1 s pause.
        holdsAt = now;
        return;
      }
      drawnHead = envelopes.head;
      drawnCount = envelopes.count;
      drawnGains = gains;
      drawnCompensationDb = compensationDb;
      const dtMs = holdsAt === 0 ? 0 : now - holdsAt;
      holdsAt = now;
      unsettled = false;
      STEM_DISPLAY_ORDER.forEach((name, row) => {
        const el = meterRefs.current[row];
        if (!el) return;
        // The ring and the gains are in STEM_ORDER, the rows are not.
        const idx = STEM_ORDER.indexOf(name);
        const level = levelFraction(meterPeak(envelopes, idx, METER_WINDOW_POINTS) * gains[idx], compensationDb);
        holds[row] = holdPeak(holds[row], level, dtMs);
        if (holds[row].value > level) unsettled = true;
        el.style.setProperty('--level', level.toFixed(3));
        el.style.setProperty('--peak', holds[row].value.toFixed(3));
      });
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [meterActive, envelopes]);

  return (
    <section className="stems-screen" data-lyric-space={lyricSpace} aria-label="Stems">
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
                  <div className="stems-meter-peak" />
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
          <StemLanes envelopes={envelopes} mix={mix} active={active} compensationDb={captureCompensationDb} />
          <StemsOverlay state={state} />
        </div>
      </div>

      <div className="stems-panel">
        <div className="stems-spectrum">
          <StemSpectrum player={session.player} mix={mix} active={active} compensationDb={captureCompensationDb} />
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

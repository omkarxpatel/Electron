import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createStageScene, type StageScene } from './scene';
import { audienceZones } from './fixtures';
import { blocksPadKeys } from './perform';
import { useLiveShow, type LiveShowState } from './useLiveShow';
import type { ShowRuntime } from './showRuntime';
import type { SongsApi } from './songStore';
import type { SectionId, ShowOutput, Stage, Toggles, ViewId } from './types';

// ── Constants ─────────
/** Phase 1 draws only. A hardware output is one more entry here (spec D10). */
const NO_OUTPUTS: readonly ShowOutput[] = [];
const NOTHING_HIDDEN: ReadonlySet<string> = new Set();
const ZONE_INTERVAL_MS = 250;
const ARROW_LOOK_PX = 12;
const WAITING_COPY = 'Waiting for music. Play something in Audio Visualizer.';
/** Inputs that take no letters, so B, X and F still belong to the show while one has focus. */
const NON_TEXT_INPUT_TYPES = new Set([
  'range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image',
]);
/** The mockup's section names (SECT, L441). */
const SECTION_NAMES: Record<SectionId | 'idle', string> = {
  idle: 'Idle', intro: 'Intro', groove: 'Groove', build: 'Build', drop: 'Drop', break: 'Breakdown',
};

export interface StageViewProps {
  stage: Stage;
  toggles: Toggles;
  onToggles: (patch: Partial<Toggles>) => void;
  onHaze: (haze: number) => void;
  /** Ends a Haze drag, so the whole drag is one undo step. */
  onHazeEnd?: () => void;
  view: ViewId;
  onView: (id: ViewId) => void;
  /**
   * The side panel. It is dropped in Output mode, which keeps only the canvas.
   * `show` is the HUD's state, so the pads and the record bar follow the show at 4 Hz.
   * `scene` is the 3D view, for the Sound tab's listener that follows the camera.
   */
  side?: (output: boolean, show: LiveShowState, scene: StageScene | null) => ReactNode;
  /**
   * The timeline dock, under the stage while it is open (T, or the Timeline
   * button). Handed `output` like `side`: it stays mounted but hidden in
   * Output mode, so its zoom and undo outlive a trip to the projector.
   */
  bottom?: (output: boolean, show: LiveShowState) => ReactNode;
  /** The window's one show runtime: the loop writes the beat into it, the pads read it. */
  rt: ShowRuntime;
  /** The window's one songs store: the loop replays its takes and saves the one a track change stops. */
  songs: SongsApi;
  /**
   * What solo and mute hide. Only the 3D view is told: the show loop and its
   * outputs never see it. Output mode ignores it, and it applies again on the
   * way out.
   */
  hidden: ReadonlySet<string>;
}

/** 83000 -> "1:23". Whole seconds, floored, as a player shows them. */
function fmtClock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Where a letter key is typing, not playing: src/App.tsx's isTextEntry, plus
 * <select>, whose type-ahead picks an option by its first letter. Without
 * it, typing a name with a B, X or F in the builder fired the blinder, blacked
 * out the rig or threw the window into Output mode.
 */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(target.type);
}

function zoneLine(stage: Stage, scene: StageScene): { text: string; ok: boolean } {
  const { inZone, total } = scene.safety();
  if (audienceZones(stage).length === 0) return { text: 'This stage has no crowd area to protect', ok: true };
  if (total === 0) return { text: 'No lasers are on right now', ok: true };
  if (inZone > 0) return { text: `${inZone} of ${total} laser beams dip below 3 m over the crowd`, ok: false };
  return { text: `All ${total} laser beams stay above 3 m over the crowd`, ok: true };
}

export function StageView({ stage, toggles, onToggles, onHaze, onHazeEnd, view, onView, side, bottom, rt, songs, hidden }: StageViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<StageScene | null>(null);
  const [output, setOutput] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const [zone, setZone] = useState<{ text: string; ok: boolean } | null>(null);
  const show = useLiveShow(scene, stage, toggles, NO_OUTPUTS, rt, songs);

  // ── Scene ─────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s = createStageScene(canvas);
    setScene(s);
    const fit = (): void => s.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      setScene(null);
      s.dispose();
    };
  }, []);

  // The view is the store's, so it survives a reload; the scene only follows it.
  useEffect(() => {
    scene?.setView(view);
  }, [scene, view]);
  // Output mode is the show on the projector. A solo left on in the builder
  // dropped lights there, with no panel on screen to say why.
  useEffect(() => {
    scene?.setHidden(output ? NOTHING_HIDDEN : hidden);
  }, [scene, hidden, output]);

  // ── Output mode ─────────
  const toggleOutput = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    // F and the button are user gestures, which Electron grants fullscreen for; a refusal has nothing to show.
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  }, []);
  useEffect(() => {
    // The mode is whatever the browser says, so Esc (which it handles) and the button cannot disagree.
    const sync = (): void => setOutput(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  // ── Held keys ─────────
  // Blinder and Blackout are held, as a light desk's flash buttons are: a latched
  // Blackout left on by accident reads as a crashed show.
  useEffect(() => {
    const onKey = (down: boolean) => (e: KeyboardEvent): void => {
      // By code, as RESERVED_CODES reserves them and pads bind them: matched by
      // e.key, on Dvorak or AZERTY the key no pad could take and the key that
      // fired the blinder were two different keys.
      const c = e.code;
      // Releasing always lets go, whatever is held: press X, hold Cmd, release X
      // must not leave Blackout on, and in a live set a stuck blackout reads as
      // a crashed show.
      if (!down) {
        if (c === 'KeyB') onToggles({ blinder: false });
        else if (c === 'KeyX') onToggles({ blackout: false });
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTextEntry(e.target)) return;
      if (c === 'KeyB') onToggles({ blinder: true });
      else if (c === 'KeyX') onToggles({ blackout: true });
      else if (c === 'KeyF') toggleOutput();
      // Also not from a focused select or slider: those own their letters, and
      // a select's type-ahead would toggle the dock.
      else if (c === 'KeyT' && !blocksPadKeys(document.activeElement as HTMLElement | null)) setTimeline((v) => !v);
    };
    const kd = onKey(true), ku = onKey(false);
    // A key released while the window was not focused never sends its keyup.
    const release = (): void => onToggles({ blinder: false, blackout: false });
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', release);
    };
  }, [onToggles, toggleOutput]);

  // ── Safety zone line ─────────
  useEffect(() => {
    if (!scene || !toggles.safety) {
      setZone(null);
      return;
    }
    const tick = (): void => {
      const z = zoneLine(stage, scene);
      setZone((p) => (p && p.text === z.text && p.ok === z.ok ? p : z));
    };
    tick();
    const t = window.setInterval(tick, ZONE_INTERVAL_MS);
    return () => window.clearInterval(t);
  }, [scene, stage, toggles.safety]);

  // ── Looking around ─────────
  const drag = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = drag.current;
    if (!d || !scene) return;
    scene.look(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
  };
  const onCanvasKey = (e: React.KeyboardEvent<HTMLCanvasElement>): void => {
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-ARROW_LOOK_PX, 0], ArrowRight: [ARROW_LOOK_PX, 0], ArrowUp: [0, -ARROW_LOOK_PX], ArrowDown: [0, ARROW_LOOK_PX],
    };
    const v = d[e.key];
    if (!v || !scene) return;
    e.preventDefault();
    scene.look(v[0], v[1]);
  };

  const held = (key: 'blinder' | 'blackout') => ({
    onPointerDown: () => onToggles({ [key]: true }),
    onPointerUp: () => onToggles({ [key]: false }),
    onPointerLeave: () => onToggles({ [key]: false }),
    onPointerCancel: () => onToggles({ [key]: false }),
    // From keyboard focus Space and Enter hold it the same way; the window blur reset covers the rest.
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        onToggles({ [key]: true });
      }
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') onToggles({ [key]: false });
    },
    onBlur: () => onToggles({ [key]: false }),
  });

  return (
    <div className={output ? 'stage-app output' : 'stage-app'}>
      <div className="stage-main">
        <div className="stage-view">
          <canvas
            ref={canvasRef}
            tabIndex={0}
            aria-label="3D view of the stage. Drag, or use the arrow keys, to look around."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onDoubleClick={() => scene?.resetLook()}
            onKeyDown={onCanvasKey}
          />
          {!output && (
            <div className="hud" id="hud">
              {show.waiting ? (
                <b>{WAITING_COPY}</b>
              ) : (
                <>
                  <b>{SECTION_NAMES[show.section]}</b>
                  <span>{show.track ? `${show.track.title} · ` : ''}{show.bpm ?? '—'} BPM</span>
                  {show.time && <span id="htime">{fmtClock(show.time.positionMs)} / {fmtClock(show.time.durationMs)}{show.time.isPlaying ? '' : ' · paused'}</span>}
                </>
              )}
              {/* Outside the waiting branch: a take stays armed through a quiet passage, and must still say so. */}
              {show.recording && <b id="hrec">● Recording</b>}
            </div>
          )}
          {!output && zone && <div className={zone.ok ? 'hud z ok' : 'hud z'} id="hzone">{zone.text}</div>}
          {/* The one thing Output mode shows besides the show: R still arms a
              take there, and a Replace take silences the song's take, so an
              armed take with no sign of it would go unnoticed in front of an
              audience. A dim dot and no text, so the projected picture stays clean. */}
          {output && show.recording && <div className="rec-dot" id="hrec-dot" role="img" aria-label="Recording" />}
        </div>
        <div className="chrome">
          <div className="bar">
            <div className="seg" role="group" aria-label="Where you watch from">
              {(scene?.views() ?? []).map((v) => (
                <button key={v.id} className="btn" aria-pressed={v.id === view} onClick={() => onView(v.id)}>{v.name}</button>
              ))}
            </div>
            <button className="btn out" id="timeline-btn" aria-pressed={timeline} onClick={() => setTimeline((v) => !v)}>Timeline</button>
            <button className="btn" onClick={toggleOutput}>Output</button>
          </div>
          <div className="bar toggles">
            <button className="btn" aria-pressed={toggles.freeze} onClick={() => onToggles({ freeze: !toggles.freeze })}>Freeze movement</button>
            <button className="btn" aria-pressed={toggles.blinder} {...held('blinder')}>Blinder</button>
            <button className="btn" aria-pressed={toggles.blackout} {...held('blackout')}>Blackout (hold)</button>
            <button className="btn w" aria-pressed={toggles.safety} onClick={() => onToggles({ safety: !toggles.safety })}>Safety zone</button>
            <label className="rng">Haze <input type="range" min="0" max="1" step="0.01" value={stage.haze} onChange={(e) => onHaze(+e.target.value)} onPointerUp={onHazeEnd} onKeyUp={onHazeEnd} onBlur={onHazeEnd} /></label>
            <label className="chk"><input type="checkbox" checked={toggles.fullStrobe} onChange={(e) => onToggles({ fullStrobe: e.target.checked })} /> Full-speed strobes</label>
          </div>
          <p className="hint">Drag the view to look around; double-click to reset it. Strobes are held to three flashes a second unless you turn on full speed. Hold B for the blinder, X for blackout, F for output, T for the timeline. Pads fire from their keys unless you're typing in a field.</p>
        </div>
        {timeline && bottom?.(output, show)}
      </div>
      {side?.(output, show, scene)}
    </div>
  );
}

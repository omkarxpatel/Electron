import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { alignDelays, hearAt, heatmap } from '../acoustics';
import { ItemFields } from '../builder/ItemFields';
import { PlanView, type PlanOverlay } from '../builder/PlanView';
import { soundSources } from '../fixtures';
import type { StageScene } from '../scene';
import type { StageStoreApi } from '../store';
import type { ItemKind, Stage, StageItem, ViewId } from '../types';
import { HearCard } from './HearCard';

// ── Constants ─────────
/** How often a listener that follows the camera reads where it is: a view change glides for 0.9 s, so this tracks it. */
const FOLLOW_INTERVAL_MS = 250;
/** A smaller move leaves the pin where it is, so a camera standing still re-hears nothing. */
const FOLLOW_MOVE_M = 0.25;
const SOUND_KINDS: ReadonlySet<ItemKind> = new Set<ItemKind>(['speaker', 'sub', 'frontfill', 'delaytower']);
export type HeatMode = 'off' | PlanOverlay['mode'];
const HEAT_MODES: readonly (readonly [HeatMode, string])[] = [['off', 'Off'], ['level', 'Level'], ['clarity', 'Clarity']];
const LEGEND: Record<PlanOverlay['mode'], string> = {
  level: 'Yellow is the loudest spot, and dark blue is 30 dB quieter or more.',
  clarity: 'Green is clear, and red is where late sound smears the music.',
};

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export interface Spot {
  x: number;
  z: number;
}

/**
 * What the Sound tab remembers while the Stage window is open: StageApp holds
 * it, keyed by stage id, because the tab unmounts whenever Build or Perform is
 * shown and a pin placed with care went back to the middle of the crowd. Never
 * persisted. A null listener is "not placed yet": the middle of the crowd.
 */
export interface SoundSession {
  listener: Spot | null;
  follow: boolean;
  mode: HeatMode;
}

export const FRESH_SOUND: SoundSession = { listener: null, follow: false, mode: 'off' };

/** Where the listener starts: the middle of the crowd, or of the room with no crowd. */
function startSpot(stage: Stage): Spot {
  const cr = stage.items.find((i) => i.kind === 'crowd'), r = stage.room;
  return cr ? { x: cr.x, z: cr.z } : { x: 0, z: r.z0 + r.d / 2 };
}

const isSound = (it: StageItem | undefined): it is StageItem => !!it && SOUND_KINDS.has(it.kind);

export interface SoundPanelProps {
  api: StageStoreApi;
  view: ViewId;
  /** The 3D view, for a listener that follows the camera. Null until it exists. */
  scene: StageScene | null;
  session: SoundSession;
  onSession: (patch: Partial<SoundSession>) => void;
}

/** The Sound tab (spec goal 8): where the rig is heard from, a heatmap of the room, and the speakers' own settings. */
export function SoundPanel({ api, view, scene, session, onSession }: SoundPanelProps) {
  const { stage, edit, endEdit } = api;
  const { room } = stage;
  const { follow, mode } = session;
  // Remembered from a bigger room or edited away since: the pin is put back
  // on the plan rather than left outside it.
  const listener = useMemo<Spot>(() => {
    const p = session.listener ?? startSpot(stage);
    return { x: clamp(p.x, -room.w / 2, room.w / 2), z: clamp(p.z, room.z0, room.z0 + room.d) };
  }, [session.listener, stage.items, room]); // eslint-disable-line react-hooks/exhaustive-deps
  const listenerRef = useRef(listener);
  listenerRef.current = listener;
  const setFollow = (v: boolean): void => onSession({ follow: v });
  const setMode = (m: HeatMode): void => onSession({ mode: m });
  const [sel, setSel] = useState<string | null>(() => stage.items.find((i) => isSound(i))?.id ?? null);
  const speakers = stage.items.filter((i) => isSound(i));
  const item = speakers.find((i) => i.id === sel) ?? null;

  // ── Hearing ─────────
  // Resolved once per edit of the items and handed to every call, so the card,
  // the heatmap and Align hear the same points. Keyed on the items and the
  // room rather than the stage: Haze is a stage edit too, and a haze drag
  // redid a 4096-cell heatmap on every move.
  const sources = useMemo(() => soundSources(stage), [stage.items]); // eslint-disable-line react-hooks/exhaustive-deps
  // With no sources there is nothing to map: drawn anyway, every cell is the
  // loudest and the plan went solid yellow under "Yellow is the loudest spot".
  const overlay = useMemo<PlanOverlay | null>(
    () => (mode === 'off' || sources.length === 0 ? null : { ...heatmap(stage, sources, mode), mode }),
    [sources, stage.room, mode], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const hearing = useMemo(() => hearAt(sources, listener), [sources, listener]);

  // ── Following the camera ─────────
  // Polled a few times a second, never per frame, and only a real move sets
  // state: the card re-hears when the listener moves, not when time passes.
  useEffect(() => {
    if (!follow || !scene) return;
    const tick = (): void => {
      const p = scene.listenerPos();
      // A view can stand outside a small room; the pin stays on the plan.
      const x = clamp(p.x, -room.w / 2, room.w / 2), z = clamp(p.z, room.z0, room.z0 + room.d);
      const l = listenerRef.current;
      if (Math.hypot(l.x - x, l.z - z) > FOLLOW_MOVE_M) onSession({ listener: { x, z } });
    };
    tick();
    const t = window.setInterval(tick, FOLLOW_INTERVAL_MS);
    return () => window.clearInterval(t);
  }, [follow, scene, room, onSession]);

  // ── Editing ─────────
  // The plan here moves sound only: a light dragged by accident while placing
  // the listener would be an edit nobody meant.
  const select = useCallback((id: string) => {
    if (isSound(stage.items.find((i) => i.id === id))) setSel(id);
  }, [stage.items]);
  const move = useCallback((id: string, x: number, z: number, live: boolean) => {
    edit((s) => {
      const it = s.items.find((i) => i.id === id);
      return !isSound(it) || (it.x === x && it.z === z) ? s : { ...s, items: s.items.map((i) => (i.id === id ? { ...i, x, z } : i)) };
    }, live);
  }, [edit]);
  const place = useCallback((x: number, z: number) => onSession({ listener: { x, z } }), [onSession]);
  const hasTowers = speakers.some((i) => i.kind === 'delaytower');

  return (
    <div id="pane-sound">
      <PlanView
        stage={stage} view={view} selId={sel} onSelect={select} onMove={move} onMoveEnd={endEdit}
        overlay={overlay} listener={listener} onListener={follow ? undefined : place}
      />
      <p className="hint">
        {follow
          ? 'Seen from above, stage at the top. The white ring is the listener, standing where the camera is.'
          : 'Seen from above, stage at the top. The white ring is the listener: drag it, or click the floor, to listen from there.'}
      </p>
      {overlay && <p className="hint" id="heat-legend">{LEGEND[overlay.mode]}</p>}
      {mode !== 'off' && !overlay && <p className="hint" id="heat-empty">No speakers on this stage yet, so there is nothing to map.</p>}
      <label className="f">
        <span>Heatmap</span>
        <select id="heat-mode" value={mode} onChange={(e) => setMode(e.target.value as HeatMode)}>
          {HEAT_MODES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <small className="hint">Colors the plan by how loud or how clear the music is at each spot.</small>
      </label>
      <div className="f">
        <label className="chk">
          <input type="checkbox" id="listener-follow" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow the camera
        </label>
        <small className="hint">Puts the listener where the camera is. Turn it off to drag the pin.</small>
      </div>
      <HearCard hearing={hearing} />
      <div className="acts align">
        <button className="btn" id="align" disabled={!hasTowers} onClick={() => edit((s) => alignDelays(s, soundSources(s)))}>Align delays</button>
      </div>
      {/* Disabled says why: a greyed button with no reason reads as broken. */}
      <p className="hint" id="align-hint">
        {hasTowers
          ? 'Sets each delay tower so it lands 10 ms after the main speakers, which keeps the sound coming from the stage.'
          : 'Add a delay tower first, under Sound in the Build tab. Align delays then sets it to land 10 ms after the main speakers.'}
      </p>
      <h3 className="sub">Speakers</h3>
      {speakers.length > 0 ? (
        <div className="list" aria-label="Speakers on this stage">
          {speakers.map((it) => (
            <div className="lrow" key={it.id}>
              <button className={it.id === sel ? 'btn on' : 'btn'} data-id={it.id} aria-pressed={it.id === sel} onClick={() => setSel(it.id)}>{it.name}</button>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint">No speakers on this stage yet. Add them under Sound in the Build tab.</p>
      )}
      <p className="hint">Pick a speaker to change where it points, how loud it is and its delay.</p>
      <div id="sound-props">
        {item && (
          <ItemFields
            item={item}
            room={stage.room}
            groups={[...new Set(stage.items.flatMap((it) => (it.group ? [it.group] : [])))]}
            onChange={(key, value, live) => edit((s) => ({ ...s, items: s.items.map((i) => (i.id === item.id ? { ...i, [key]: value } : i)) }), live)}
            onEnd={endEdit}
          />
        )}
      </div>
    </div>
  );
}

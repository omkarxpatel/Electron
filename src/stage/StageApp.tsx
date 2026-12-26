import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BuildPanel, type Preview } from './builder/BuildPanel';
import { isFixture } from './fixtures';
import { PerformPanel } from './perform/PerformPanel';
import { RecordBar } from './perform/RecordBar';
import { usePerform } from './perform/usePerform';
import type { RecorderMode } from './replay';
import { createShowRuntime, recordPadEdges, startRecording, stopRecording } from './showRuntime';
import { useSongs } from './songStore';
import { FRESH_SOUND, SoundPanel, type SoundSession } from './sound/SoundPanel';
import { StageView } from './StageView';
import { useStageStore } from './store';
import { TimelineDock } from './timeline/TimelineDock';
import { trackTimeAt } from './trackClock';
import type { StageItem, Toggles } from './types';
import type { LiveShowState } from './useLiveShow';
import type { StageScene } from './scene';

// Full-speed strobes lives here and nowhere else: it is never persisted, so a
// reload is always back inside the 3-flashes-a-second cap (spec D8). Only the
// StageStore is ever written to storage.
const INITIAL_TOGGLES: Toggles = { freeze: false, blinder: false, blackout: false, safety: false, fullStrobe: false };

type Tab = 'build' | 'perform' | 'sound';
const TABS: readonly (readonly [Tab, string])[] = [['build', 'Build'], ['perform', 'Perform'], ['sound', 'Sound']];
/** What the button that opens a hidden panel says, by the tab it opens on. */
const OPEN_NAMES: Record<Tab, string> = { build: 'Build the stage', perform: 'Perform', sound: 'Sound' };

// ── Solo and mute ─────────
const NONE: ReadonlySet<string> = new Set();

/**
 * What solo and mute hide in the preview: the muted fixtures and, while
 * anything is soloed, every fixture that is not. Only ids on the stage count,
 * so deleting the one soloed piece does not leave everything else dark.
 */
function hiddenIds(items: readonly StageItem[], solo: ReadonlySet<string>, mute: ReadonlySet<string>): ReadonlySet<string> {
  const fx = items.filter((i) => isFixture(i.kind));
  const soloing = fx.some((i) => solo.has(i.id));
  return new Set(fx.filter((i) => mute.has(i.id) || (soloing && !solo.has(i.id))).map((i) => i.id));
}

export function StageApp() {
  const api = useStageStore();
  const { stage, edit } = api;
  // One per window, for its whole life: the loop and the pads share it, and a
  // second one would leave a held pad's cue where the loop no longer looks.
  const [rt] = useState(createShowRuntime);
  // One per window too: the loop replays from it and the panels edit it, and
  // two copies would each save over the other's takes.
  const songs = useSongs();
  const songsRef = useRef(songs);
  songsRef.current = songs;
  const [recMode, setRecMode] = useState<RecorderMode>('replace');
  const recModeRef = useRef(recMode);
  recModeRef.current = recMode;

  // ── Recording ─────────
  const toggleRecord = useCallback(() => {
    const now = Date.now();
    if (rt.recording) stopRecording(rt, songsRef.current, trackTimeAt(rt.track, now)?.positionMs ?? rt.lastPositionMs);
    else startRecording(rt, songsRef.current, recModeRef.current, now);
  }, [rt]);
  useEffect(() => {
    rt.onEdges = (edges) => recordPadEdges(rt, edges, Date.now());
    // Closing or reloading mid-take keeps what was played: the take is stopped
    // where the song is and saved, then written before the page goes.
    const onHide = (): void => {
      if (!rt.recording) return;
      stopRecording(rt, songsRef.current, trackTimeAt(rt.track, Date.now())?.positionMs ?? rt.lastPositionMs);
      songsRef.current.flush();
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      rt.onEdges = null;
      window.removeEventListener('pagehide', onHide);
    };
  }, [rt]);

  // Up here, not in the Perform tab: pad keys play whichever tab is open, and in Output mode.
  const perform = usePerform(rt, stage, toggleRecord);
  const [toggles, setToggles] = useState<Toggles>(INITIAL_TOGGLES);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>('build');
  const onToggles = useCallback((patch: Partial<Toggles>) => setToggles((t) => ({ ...t, ...patch })), []);
  // Haze is the stage's own, so it is an ordinary stage edit (undoable, saved with your own stages).
  const onHaze = useCallback((haze: number) => edit((s) => (s.haze === haze ? s : { ...s, haze }), true), [edit]);

  // Solo and mute are preview only (goal 7): held here, never persisted, and
  // handed to nothing but the 3D view, so the frame, the mixer and every
  // output see the show as it is. They belong to the stage they were set on:
  // another stage opens with everything showing, not with whatever shares an
  // id there (every built-in has a laser-1) hidden.
  const [preview, setPreview] = useState<{ stageId: string; solo: ReadonlySet<string>; mute: ReadonlySet<string> }>(
    { stageId: '', solo: NONE, mute: NONE },
  );
  const mine = preview.stageId === stage.id;
  const solo = mine ? preview.solo : NONE, mute = mine ? preview.mute : NONE;
  const togglePreview = useCallback((which: 'solo' | 'mute', id: string) => setPreview((p) => {
    const cur = p.stageId === stage.id ? p : { stageId: stage.id, solo: NONE, mute: NONE };
    const next = new Set(cur[which]);
    if (!next.delete(id)) next.add(id);
    return { ...cur, [which]: next };
  }), [stage.id]);
  // A deleted piece's solo and mute go with it, and an Undo brings it back
  // with neither. freshId gives the next piece of that kind the lowest free
  // id, which is the deleted one's: solo laser-3, delete it, add a laser, and
  // the new laser-3 came in soloed, everything else dark with no click.
  useEffect(() => {
    setPreview((p) => {
      if (p.stageId !== stage.id) return p;
      const ids = new Set(stage.items.map((i) => i.id));
      const keep = (s: ReadonlySet<string>): ReadonlySet<string> => ([...s].every((id) => ids.has(id)) ? s : new Set([...s].filter((id) => ids.has(id))));
      const solo = keep(p.solo), mute = keep(p.mute);
      return solo === p.solo && mute === p.mute ? p : { ...p, solo, mute };
    });
  }, [stage.id, stage.items]);
  // The Sound tab's pin, heat mode and Follow the camera, the same way: they
  // outlive a tab switch, belong to their stage, and are never saved.
  const [soundState, setSoundState] = useState<{ stageId: string; session: SoundSession }>({ stageId: '', session: FRESH_SOUND });
  const sound = soundState.stageId === stage.id ? soundState.session : FRESH_SOUND;
  const onSound = useCallback((patch: Partial<SoundSession>) => setSoundState((p) => ({
    stageId: stage.id, session: { ...(p.stageId === stage.id ? p.session : FRESH_SOUND), ...patch },
  })), [stage.id]);
  const hidden = useMemo(() => hiddenIds(stage.items, solo, mute), [stage.items, solo, mute]);
  const previewApi: Preview = { solo, mute, hidden, toggle: togglePreview };
  // Both stores can fail to save at once; one line saying so is enough.
  const notices = [...new Set([perform.notice, ...songs.notices].filter((n): n is string => n !== null))];
  const side = (output: boolean, show: LiveShowState, scene: StageScene | null) =>
    output ? null : open ? (
      <aside className="side" aria-label="Build, perform and sound">
        <div className="side-head">
          <div className="tabs" role="tablist" aria-label="Panel">
            {TABS.map(([id, name]) => (
              <button key={id} role="tab" id={'tab-' + id} aria-selected={tab === id} aria-controls={'pane-' + id} onClick={() => setTab(id)}>{name}</button>
            ))}
          </div>
          <button className="btn" aria-expanded onClick={() => setOpen(false)}>Hide</button>
        </div>
        {notices.map((n) => <p key={n} className="notice" role="status">{n}</p>)}
        <div className="in" role="tabpanel" aria-labelledby={'tab-' + tab}>
          {tab === 'build' && <BuildPanel api={api} view={api.store.view} preview={previewApi} />}
          {tab === 'perform' && (
            <PerformPanel
              api={perform} stage={stage} padsLive={show.padsLive} padsReplay={show.padsReplay} lanesReplay={show.lanesReplay}
              record={<RecordBar show={show} songs={songs} mode={recMode} onMode={setRecMode} onRecord={toggleRecord} />}
            />
          )}
          {tab === 'sound' && <SoundPanel api={api} view={api.store.view} scene={scene} session={sound} onSession={onSound} />}
        </div>
      </aside>
    ) : (
      <button className="btn side-open" aria-expanded={false} onClick={() => setOpen(true)}>{OPEN_NAMES[tab]}</button>
    );
  // The one songs store and pad list, the same ones the loop and the Perform tab use.
  const bottom = (output: boolean, show: LiveShowState) => (
    <TimelineDock rt={rt} stage={stage} songs={songs} perform={perform} show={show} hidden={output} />
  );
  return (
    <StageView
      stage={stage} toggles={toggles} onToggles={onToggles} onHaze={onHaze} onHazeEnd={api.endEdit}
      view={api.store.view} onView={api.setView} side={side} bottom={bottom} rt={rt} songs={songs} hidden={hidden}
    />
  );
}

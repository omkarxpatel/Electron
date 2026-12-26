import { useCallback, useState } from 'react';
import { BuildPanel } from './builder/BuildPanel';
import { PerformPanel } from './perform/PerformPanel';
import { usePerform } from './perform/usePerform';
import { createShowRuntime } from './showRuntime';
import { StageView } from './StageView';
import { useStageStore } from './store';
import type { Toggles } from './types';

// Full-speed strobes lives here and nowhere else: it is never persisted, so a
// reload is always back inside the 3-flashes-a-second cap (spec D8). Only the
// StageStore is ever written to storage.
const INITIAL_TOGGLES: Toggles = { freeze: false, blinder: false, blackout: false, safety: false, fullStrobe: false };

type Tab = 'build' | 'perform';
const TABS: readonly (readonly [Tab, string])[] = [['build', 'Build'], ['perform', 'Perform']];

export function StageApp() {
  const api = useStageStore();
  const { stage, edit } = api;
  // One per window, for its whole life: the loop and the pads share it, and a
  // second one would leave a held pad's cue where the loop no longer looks.
  const [rt] = useState(createShowRuntime);
  // Up here, not in the Perform tab: pad keys play whichever tab is open, and in Output mode.
  const perform = usePerform(rt, stage);
  const [toggles, setToggles] = useState<Toggles>(INITIAL_TOGGLES);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>('build');
  const onToggles = useCallback((patch: Partial<Toggles>) => setToggles((t) => ({ ...t, ...patch })), []);
  // Haze is the stage's own, so it is an ordinary stage edit (undoable, saved with your own stages).
  const onHaze = useCallback((haze: number) => edit((s) => (s.haze === haze ? s : { ...s, haze }), true), [edit]);
  const side = (output: boolean, padsLive: readonly string[]) =>
    output ? null : open ? (
      <aside className="side" aria-label="Build and perform">
        <div className="side-head">
          <div className="tabs" role="tablist" aria-label="Panel">
            {TABS.map(([id, name]) => (
              <button key={id} role="tab" id={'tab-' + id} aria-selected={tab === id} aria-controls={'pane-' + id} onClick={() => setTab(id)}>{name}</button>
            ))}
          </div>
          <button className="btn" aria-expanded onClick={() => setOpen(false)}>Hide</button>
        </div>
        {perform.notice && <p className="notice" role="status">{perform.notice}</p>}
        <div className="in" role="tabpanel" aria-labelledby={'tab-' + tab}>
          {tab === 'build'
            ? <BuildPanel api={api} view={api.store.view} />
            : <PerformPanel api={perform} stage={stage} padsLive={padsLive} />}
        </div>
      </aside>
    ) : (
      <button className="btn side-open" aria-expanded={false} onClick={() => setOpen(true)}>{tab === 'build' ? 'Build the stage' : 'Perform'}</button>
    );
  return (
    <StageView
      stage={stage} toggles={toggles} onToggles={onToggles} onHaze={onHaze} onHazeEnd={api.endEdit}
      view={api.store.view} onView={api.setView} side={side} rt={rt}
    />
  );
}

import { useCallback, useState } from 'react';
import { BuildPanel } from './builder/BuildPanel';
import { StageView } from './StageView';
import { useStageStore } from './store';
import type { Toggles } from './types';

// Full-speed strobes lives here and nowhere else: it is never persisted, so a
// reload is always back inside the 3-flashes-a-second cap (spec D8). Only the
// StageStore is ever written to storage.
const INITIAL_TOGGLES: Toggles = { freeze: false, blinder: false, blackout: false, safety: false, fullStrobe: false };

export function StageApp() {
  const api = useStageStore();
  const { stage, edit } = api;
  const [toggles, setToggles] = useState<Toggles>(INITIAL_TOGGLES);
  const [open, setOpen] = useState(true);
  const onToggles = useCallback((patch: Partial<Toggles>) => setToggles((t) => ({ ...t, ...patch })), []);
  // Haze is the stage's own, so it is an ordinary stage edit (undoable, saved with your own stages).
  const onHaze = useCallback((haze: number) => edit((s) => (s.haze === haze ? s : { ...s, haze }), true), [edit]);
  const side = (output: boolean) =>
    output ? null : open ? (
      <aside className="side" aria-label="Stage builder">
        <div className="side-head">
          <h2>Build the stage</h2>
          <button className="btn" aria-expanded onClick={() => setOpen(false)}>Hide</button>
        </div>
        <div className="in"><BuildPanel api={api} view={api.store.view} /></div>
      </aside>
    ) : (
      <button className="btn side-open" aria-expanded={false} onClick={() => setOpen(true)}>Build the stage</button>
    );
  return (
    <StageView
      stage={stage} toggles={toggles} onToggles={onToggles} onHaze={onHaze} onHazeEnd={api.endEdit}
      view={api.store.view} onView={api.setView} side={side}
    />
  );
}

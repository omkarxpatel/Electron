import { useEffect, useRef, useState } from 'react';
import { BUILT_IN } from '../model';
import type { StageStoreApi } from '../store';

const ARM_MS = 3000;
const STAGE_NAME_MAX_CHARS = 40;

/** Mockup pState (L1665). */
function stateCopy(isBuiltIn: boolean, edited: boolean): string {
  if (!isBuiltIn) return 'Your stage. Changes are saved as you make them.';
  return edited
    ? 'You changed this built-in stage. Save as new stage to keep the changes; picking another stage drops them.'
    : 'A built-in stage. Change anything, then save it as your own.';
}

export function PresetBar({ api }: { api: StageStoreApi }) {
  const { store, stage, isBuiltIn, edited } = api;
  const [armed, setArmed] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const focusName = useRef(false);

  // A delete armed on one stage must not carry over to the next one picked.
  useEffect(() => setArmed(false), [stage.id]);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed]);
  // After Save as new stage the name is what you want next: it is "Club box copy".
  useEffect(() => {
    if (focusName.current && nameRef.current) {
      focusName.current = false;
      nameRef.current.focus();
      nameRef.current.select();
    }
  }, [stage.id]);

  return (
    <>
      <div className="row">
        <label className="vh" htmlFor="presetSel">Stage</label>
        <select id="presetSel" value={stage.id} onChange={(e) => api.select(e.target.value)}>
          <optgroup label="Built in">
            {BUILT_IN.map((b) => <option key={b.id} value={b.id}>{b.name}{b.id === stage.id && edited ? ' (changed)' : ''}</option>)}
          </optgroup>
          {store.user.length > 0 && (
            <optgroup label="Yours">
              {store.user.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn" id="pSaveAs" onClick={() => { focusName.current = true; api.saveAsNew(); }}>Save as new stage</button>
        {!isBuiltIn && (
          <button className="btn danger" id="pDel" onClick={() => (armed ? api.remove() : setArmed(true))}>
            {armed ? 'Click again to delete it' : 'Delete this stage'}
          </button>
        )}
      </div>
      {!isBuiltIn && (
        <label className="f">
          <span>Name</span>
          <input ref={nameRef} key={stage.id} type="text" id="pName" maxLength={STAGE_NAME_MAX_CHARS} defaultValue={stage.name} onChange={(e) => api.rename(e.target.value)} />
        </label>
      )}
      <p className="hint" id="pState">{stateCopy(isBuiltIn, edited)}</p>
    </>
  );
}

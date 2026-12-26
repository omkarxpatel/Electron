import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keyLabel, PADS_PER_BANK } from '../perform';
import type { LaneId, PadCue, PadTrigger, Stage } from '../types';
import { everyLane, LaneModes } from './LaneModes';
import { PadEditor } from './PadEditor';
import type { PerformApi } from './usePerform';

const BANK_LETTERS = ['A', 'B', 'C', 'D'];
const TRIGGER_NAMES: Record<PadTrigger, string> = { tap: 'Tap', hold: 'Hold', toggle: 'Toggle', shot: 'Shot' };

export interface PerformPanelProps {
  api: PerformApi;
  stage: Stage;
  /** Pad ids lit right now, from the show's 4 Hz HUD tick. */
  padsLive: readonly string[];
  /** Pad ids the song's take is playing now, from the same tick. */
  padsReplay: readonly string[];
  /**
   * Lanes a cue the AI wrote into the take is playing now. Every pad on one
   * gets a fainter, dashed ring: the take is driving its lane, not playing it.
   */
  lanesReplay: readonly LaneId[];
  /** The record bar, above the banks: arm a take, then play. */
  record?: ReactNode;
}

export function PerformPanel({ api, stage, padsLive, padsReplay, lanesReplay, record }: PerformPanelProps) {
  const { store, pads } = api;
  const [editing, setEditing] = useState(false);
  const [selId, setSelId] = useState<string | null>(null);
  const sel = pads.find((p) => p.id === selId) ?? null;
  const full = pads.length >= PADS_PER_BANK;

  // ── Selection ─────────
  // A pad that appears in the bank you're on was added or duplicated here: open
  // it. Another bank, or a deleted pad, falls back to the first pad.
  const prev = useRef({ bank: store.bank, ids: pads.map((p) => p.id) });
  useEffect(() => {
    const was = prev.current;
    const ids = pads.map((p) => p.id);
    prev.current = { bank: store.bank, ids };
    const fresh = was.bank === store.bank ? ids.find((id) => !was.ids.includes(id)) : undefined;
    if (fresh) setSelId(fresh);
    else if (!selId || !ids.includes(selId)) setSelId(ids[0] ?? null);
  }, [pads, store.bank, selId]);

  // Binding belongs to the pad on screen: another pad, another bank, leaving
  // edit mode or leaving the tab stops it, so a key never lands on a pad you can't see.
  const { startBinding } = api;
  useEffect(() => {
    startBinding(null);
  }, [editing, selId, store.bank, startBinding]);
  useEffect(() => () => startBinding(null), [startBinding]);

  // ── Playing by pointer ─────────
  /** The pad this pointer pressed, so a key-held pad is not released by a pointer passing over it. */
  const pointerPad = useRef<PadCue | null>(null);
  const release = (): void => {
    const p = pointerPad.current;
    pointerPad.current = null;
    if (p) api.press(p, 'up');
  };
  const play = (p: PadCue) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (editing || e.button !== 0) return;
      pointerPad.current = p;
      api.press(p, 'down');
    },
    onPointerUp: release,
    onPointerLeave: release,
    onPointerCancel: release,
    // From keyboard focus Space and Enter play it the same way; the window blur reset covers the rest.
    onKeyDown: (e: React.KeyboardEvent) => {
      if (editing || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault();
      if (!e.repeat) api.press(p, 'down');
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (!editing && (e.key === ' ' || e.key === 'Enter')) api.press(p, 'up');
    },
    onClick: () => {
      if (editing) setSelId(p.id);
    },
  });

  return (
    <div id="pane-perform">
      <LaneModes api={api} />
      {record}
      <div className="seg banks" role="group" aria-label="Banks">
        {store.banks.map((b, i) => (
          <button key={i} className="btn" id={`bank-${i}`} aria-pressed={store.bank === i} aria-label={b.name} onClick={() => api.setBank(i)}>
            {BANK_LETTERS[i]}
          </button>
        ))}
      </div>
      <p className="hint">Four banks of up to 16 pads. Keys fire the bank you're on.</p>
      {/* The mixer ignores every human cue in Autopilot; a grid that still lit up under your hands would say otherwise. */}
      {everyLane(store.modes, 'ai') && <p className="hint warn" id="pads-autopilot">Autopilot is on, so pads light nothing.</p>}

      {pads.length > 0 ? (
        <div className={editing ? 'pads editing' : 'pads'} role="group" aria-label={`Pads in bank ${BANK_LETTERS[store.bank]}`}>
          {pads.map((p) => (
            <button
              key={p.id}
              className={'pad' + (editing && p.id === selId ? ' sel' : '')
                + (padsReplay.includes(p.id) ? ' rep' : lanesReplay.includes(p.target.lane) ? ' rep-lane' : '')}
              data-pad={p.id}
              aria-pressed={padsLive.includes(p.id)}
              style={{ '--pad': p.color } as React.CSSProperties}
              {...play(p)}
            >
              <b>{p.name || 'Pad'}</b>
              <span>{p.key ? keyLabel(p.key) : 'No key'} · {TRIGGER_NAMES[p.trigger]}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="hint">No pads in this bank yet.</p>
      )}

      <div className="acts pad-bar">
        <button className="btn" id="edit-pads" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>Edit pads</button>
        <button className="btn" id="add-pad" disabled={full} onClick={() => { api.addPad(); setEditing(true); }}>Add a pad</button>
      </div>
      <p className="hint">Click a pad to change it. Turn this off to play.</p>
      <p className="hint">{full ? 'This bank is full (16 pads)' : 'Add a pad puts a new one at the end of this bank.'}</p>

      {editing && sel && <PadEditor pad={sel} bank={store.banks[store.bank]} stage={stage} api={api} />}
    </div>
  );
}

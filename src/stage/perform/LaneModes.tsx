import { useEffect, useState } from 'react';
import { LANES } from '../director';
import { LANE_COLORS } from '../perform';
import type { LaneId, LaneMode, LaneModes as Modes } from '../types';
import type { PerformApi } from './usePerform';

// ── Constants ─────────
/** The one-click modes, each setting every lane to one mode (spec goal 1). */
const ALL_MODES: readonly { id: string; mode: LaneMode; name: string; line: string }[] = [
  { id: 'mode-autopilot', mode: 'ai', name: 'Autopilot', line: 'The AI runs every lane. Your pads and takes are ignored.' },
  { id: 'mode-mix', mode: 'mix', name: 'Mix', line: "The AI runs, and your cues win while they're on. The AI takes over again on the next beat." },
  { id: 'mode-handson', mode: 'you', name: 'Hands on', line: 'The AI is silent. Only your pads and takes light anything.' },
];
const LANE_MODES: readonly (readonly [LaneMode, string])[] = [['ai', 'AI'], ['mix', 'Mix'], ['you', 'You']];

/** Whether every lane is in `mode`: a one-click mode reads as on only then, never for a mix of lanes. */
export const everyLane = (modes: Modes, mode: LaneMode): boolean => LANES.every((l) => modes[l.id] === mode);

/** Who runs the show: the AI, you, or both, for every lane at once or lane by lane. */
export function LaneModes({ api }: { api: PerformApi }) {
  const { modes } = api.store;
  const setAll = (mode: LaneMode): void => {
    const next = {} as Modes;
    for (const l of LANES) next[l.id] = mode;
    api.setModes(next);
  };
  const setLane = (lane: LaneId, mode: LaneMode): void => {
    if (modes[lane] !== mode) api.setModes({ ...modes, [lane]: mode });
  };

  // ── Lane by lane, folded ─────────
  // Folded by default: open, the rows pushed the pads below the fold of a
  // 900 px window, and the pads are what is played. Lanes set apart open it,
  // on load too, so a lane left on its own mode is never hidden from view.
  const mixed = !ALL_MODES.some((m) => everyLane(modes, m.mode));
  const [open, setOpen] = useState(mixed);
  useEffect(() => {
    if (mixed) setOpen(true);
  }, [mixed]);

  return (
    <section className="modes" aria-labelledby="modes-h">
      <h3 className="sub" id="modes-h">Who runs the show</h3>
      <div className="mode-all">
        {ALL_MODES.map((m) => (
          <div key={m.id} className="mode-opt">
            <button className="btn" id={m.id} aria-pressed={everyLane(modes, m.mode)} aria-describedby={m.id + '-d'} onClick={() => setAll(m.mode)}>
              {m.name}
            </button>
            <p className="hint" id={m.id + '-d'}>{m.line}</p>
          </div>
        ))}
      </div>
      <p className="hint">Set who runs each kind of light on its own.</p>
      <details className="lane-more" id="lane-modes-more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Set each kind of light</summary>
        <div className="lane-modes">
          {LANES.map((l) => (
            <div key={l.id} className="lane-mode" data-lane-mode={l.id}>
              <span className="lm-name" id={'lm-' + l.id}>
                <i style={{ background: LANE_COLORS[l.id] }} />
                {l.name}
              </span>
              <div className="seg" role="group" aria-labelledby={'lm-' + l.id}>
                {LANE_MODES.map(([mode, name]) => (
                  <button key={mode} className="btn" data-mode={mode} aria-pressed={modes[l.id] === mode} onClick={() => setLane(l.id, mode)}>
                    {name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

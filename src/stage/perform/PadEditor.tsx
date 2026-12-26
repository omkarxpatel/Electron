import { useEffect, useRef, useState } from 'react';
import { LANES } from '../director';
import { resolveTarget } from '../mixer';
import { PALS } from '../palette';
import {
  keyConflicts, keyLabel, LANE_COLORS, PAD_NAME_MAX_CHARS, PADS_PER_BANK, SHOT_LANES,
} from '../perform';
import type { CueLook, CueTarget, LaneId, PadBank, PadCue, PadTrigger, Quantize, Stage } from '../types';
import { emptyTargetLine, type PerformApi } from './usePerform';

// ── Options (the mockup's CUEF, L497) ─────────
type Opts = readonly (readonly [string, string])[];
const PAL_OPTS: Opts = [
  ['song', 'Song colors'], ['songAlt', 'Song colors, swapped'], ['fixture', 'Each fixture’s own'],
  ...Object.entries(PALS).map(([k, v]) => [k, v.name] as const),
];
const PATTERNS: Opts = [['fan', 'Fan'], ['cone', 'Cone'], ['tunnel', 'Tunnel'], ['scan', 'Scan'], ['zigzag', 'Lattice'], ['sheet', 'Sheet'], ['chaos', 'Chaos']];
const HPATTERNS: Opts = [['sweep', 'Sweep'], ['fan', 'Fan'], ['ballyhoo', 'Ballyhoo'], ['still', 'Still']];
const TPATTERNS: Opts = [['chase', 'Chase'], ['pulse', 'Pulse'], ['still', 'Steady']];
const CONTENTS: Opts = [['spectrum', 'Spectrum'], ['wave', 'Waveform'], ['tunnel', 'Tunnel'], ['particles', 'Particles'], ['logo', 'Text'], ['title', 'Song title'], ['album', 'Album colors'], ['off', 'Off']];
// The mockup's RATES without 'Speeding up': the mixer keeps 'ramp' only so a baked AI build matches the director.
const RATES: Opts = [['hit', 'Once at the start'], ['beat', 'Every beat'], ['8th', 'Every 8th note'], ['16th', 'Every 16th note']];
const FIRES: Opts = [['once', 'Once at the start'], ['bar', 'Every bar'], ['beat', 'Every beat']];

interface LookField {
  key: 'pat' | 'pal' | 'content';
  label: string;
  opts: Opts;
  /** What `pat` reads as when it holds none of `opts` ('fixture' on a strobe is every beat to the mixer). */
  fallback: string;
  hint: string;
}
const COLORS: LookField = { key: 'pal', label: 'Colors', opts: PAL_OPTS, fallback: 'song', hint: 'Song colors follow the key of what is playing.' };
const CUEF: Record<LaneId, LookField[]> = {
  screens: [{ key: 'content', label: 'Content', opts: [['fixture', 'Each screen’s own'], ...CONTENTS], fallback: 'fixture', hint: 'What the screens show while the pad is on.' }, COLORS],
  lasers: [{ key: 'pat', label: 'Pattern', opts: [['fixture', 'Each laser’s own'], ...PATTERNS], fallback: 'fixture', hint: 'The shape the beams make.' }, COLORS],
  beams: [{ key: 'pat', label: 'Movement', opts: [['fixture', 'Each row’s own'], ...HPATTERNS], fallback: 'fixture', hint: 'How the heads move.' }, COLORS],
  tubes: [{ key: 'pat', label: 'Pattern', opts: [['fixture', 'Each row’s own'], ...TPATTERNS], fallback: 'fixture', hint: 'How the light runs along the tubes.' }, COLORS],
  strobes: [{ key: 'pat', label: 'Flashes', opts: RATES, fallback: 'beat', hint: 'How often they flash, held to three a second unless Full-speed strobes is on.' }],
  co2: [{ key: 'pat', label: 'Fires', opts: FIRES, fallback: 'once', hint: 'When the jets fire while the pad is on.' }],
  flame: [{ key: 'pat', label: 'Fires', opts: FIRES, fallback: 'once', hint: 'When the flames fire while the pad is on.' }],
  spark: [],
  mirrorball: [],
  // The plan offers no "each bar's own" here, so lookFor starts a pad moved to this lane on chase: left on
  // 'fixture', the select would show chase while the bars ran their own pattern.
  pixels: [{ key: 'pat', label: 'Pattern', opts: TPATTERNS, fallback: 'chase', hint: 'How the light runs along the bars.' }],
  wash: [],
  follow: [],
  confetti: [{ key: 'pat', label: 'Fires', opts: FIRES, fallback: 'once', hint: 'When the cannons fire while the pad is on.' }],
  fog: [],
};
/** Speed multiplies movement, and only these lanes move. */
const SPEED_LANES: readonly LaneId[] = ['lasers', 'beams', 'tubes'];
const SPEED_RANGE: readonly [number, number] = [0.25, 4];
/** One of the lane, for "Every …": "Every Lasers" does not read as a sentence. */
const ONE_OF: Record<LaneId, string> = {
  screens: 'screen', lasers: 'laser', beams: 'moving head', tubes: 'light tube',
  strobes: 'strobe and blinder', co2: 'CO2 jet', flame: 'flame', spark: 'cold spark',
  mirrorball: 'mirror ball', pixels: 'pixel bar', wash: 'PAR wash', follow: 'followspot', confetti: 'confetti cannon', fog: 'fog machine',
};
const TRIGGERS: readonly (readonly [PadTrigger, string])[] = [['tap', 'Tap'], ['hold', 'Hold'], ['toggle', 'Toggle'], ['shot', 'Shot']];
const QUANTIZES: readonly (readonly [Quantize, string])[] = [['off', 'Off'], ['beat', 'Next beat'], ['bar', 'Next bar']];
const DELETE_ARM_MS = 3000;
/**
 * A list rather than a number field: a controlled number field fights a
 * half-typed "0." and snaps back. Every value is inside LENGTH_BEATS_RANGE.
 */
const LENGTHS_BEATS: readonly number[] = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];

const laneInfo = (id: LaneId) => LANES.find((l) => l.id === id)!;
/** `<input type="color">` takes only #rrggbb; a stored #abc would show black. */
const hex6 = (c: string): string => (/^#[0-9a-f]{3}$/i.test(c) ? '#' + [...c.slice(1)].map((d) => d + d).join('') : c);

/** The look a pad keeps on another lane: `pat` means a pattern, a rate or a fire mode by lane, so it starts over. */
function lookFor(lane: LaneId, look: CueLook): CueLook {
  const pat = lane === 'strobes' ? 'beat' : lane === 'co2' || lane === 'flame' || lane === 'confetti' ? 'once' : lane === 'pixels' ? 'chase' : 'fixture';
  return { ...look, pat, content: 'fixture' };
}

// ── Look fields ─────────
export interface LookFieldsProps {
  lane: LaneId;
  look: CueLook;
  /** 'pad-' here, 'ev-' in the timeline's Inspector: both can be on screen at once, and ids must not repeat. */
  idPrefix: string;
  onLook: (patch: Partial<CueLook>) => void;
}

/** A lane's look fields, shared with the timeline's Inspector so a cue there reads and edits as its pad does. */
export function LookFields({ lane, look, idPrefix, onLook }: LookFieldsProps) {
  return (
    <>
      {CUEF[lane].map((f) => {
        const v = look[f.key];
        const value = f.opts.some(([o]) => o === v) ? v : f.fallback;
        return (
          <label className="f" key={f.key + f.label}>
            <span>{f.label}</span>
            <select id={idPrefix + f.key} value={value} onChange={(e) => onLook({ [f.key]: e.target.value } as Partial<CueLook>)}>
              {f.opts.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
            </select>
            <small className="hint">{f.hint}</small>
          </label>
        );
      })}
      <label className="f">
        <span>Level<output id={idPrefix + 'lvl-now'}>{Math.round(look.lvl * 100)}%</output></span>
        <input type="range" id={idPrefix + 'lvl'} min="0" max="1" step="0.05" value={look.lvl} onChange={(e) => onLook({ lvl: +e.target.value })} />
        <small className="hint">How bright the pad’s look is, from off to full.</small>
      </label>
      {SPEED_LANES.includes(lane) && (
        <label className="f">
          <span>Speed<output id={idPrefix + 'speed-now'}>{look.speed}×</output></span>
          <input type="range" id={idPrefix + 'speed'} min={SPEED_RANGE[0]} max={SPEED_RANGE[1]} step="0.25" value={look.speed} onChange={(e) => onLook({ speed: +e.target.value })} />
          <small className="hint">Multiplies how fast the lights move. 1× is each fixture’s own speed.</small>
        </label>
      )}
    </>
  );
}

// ── Editor ─────────
export interface PadEditorProps {
  pad: PadCue;
  bank: PadBank;
  stage: Stage;
  api: PerformApi;
}

export function PadEditor({ pad, bank, stage, api }: PadEditorProps) {
  const set = (patch: Partial<PadCue>): void => api.updatePad(pad.id, patch);
  const setLook = (patch: Partial<CueLook>): void => set({ look: { ...pad.look, ...patch } });
  const lane = pad.target.lane, info = laneInfo(lane);
  const binding = api.bindingPadId === pad.id;

  // ── Two-step delete ─────────
  const [armed, setArmed] = useState(false);
  const armTimer = useRef(0);
  useEffect(() => {
    setArmed(false);
    return () => window.clearTimeout(armTimer.current);
  }, [pad.id]);
  const onDelete = (): void => {
    window.clearTimeout(armTimer.current);
    if (armed) {
      setArmed(false);
      api.deletePad(pad.id);
      return;
    }
    setArmed(true);
    armTimer.current = window.setTimeout(() => setArmed(false), DELETE_ARM_MS);
  };

  // ── Target ─────────
  const kinds = info.kinds as readonly string[];
  const onLane = stage.items.filter((it) => kinds.includes(it.kind));
  const groups = [...new Set(onLane.flatMap((it) => (it.group?.trim() ? [it.group.trim()] : [])))];
  // Read before the pad's own group joins the list: a group nothing on the lane is in any more is not one to pick.
  const noGroups = groups.length === 0;
  const t = pad.target;
  if (t.kind === 'group' && !groups.includes(t.group.trim())) groups.push(t.group);
  const missingItem = t.kind === 'item' && !onLane.some((it) => it.id === t.itemId);
  const targetWhy = emptyTargetLine(t, resolveTarget(stage, t, LANES));

  const setLane = (id: LaneId): void => {
    if (id === lane) return;
    set({
      target: { kind: 'lane', lane: id },
      look: lookFor(id, pad.look),
      // A shot on a lane with no shot gesture is never saved, so it is changed here rather than dropped on reload.
      trigger: pad.trigger === 'shot' && !SHOT_LANES.includes(id) ? 'tap' : pad.trigger,
      // Still the old lane's colour: it follows the lane. A colour someone picked stays.
      color: pad.color.toLowerCase() === LANE_COLORS[lane] ? LANE_COLORS[id] : pad.color,
    });
  };
  const setLights = (kind: CueTarget['kind']): void => {
    if (kind === 'lane') set({ target: { kind, lane } });
    else if (kind === 'group' && groups[0]) set({ target: { kind, lane, group: groups[0] } });
    else if (kind === 'item' && onLane[0]) set({ target: { kind, lane, itemId: onLane[0].id } });
  };

  // ── Key ─────────
  const conflict = pad.key ? keyConflicts(bank, pad.key, pad.id)[0] ?? null : null;

  // A stored length that is not on the list (sanitize allows any in range) is still shown, not replaced.
  const lengths = LENGTHS_BEATS.includes(pad.lengthBeats) ? LENGTHS_BEATS : [...LENGTHS_BEATS, pad.lengthBeats].sort((a, b) => a - b);
  const shotOk = SHOT_LANES.includes(lane);

  return (
    <div className="pad-editor" aria-label={`Edit ${pad.name || 'pad'}`}>
      <h3 className="sub">{pad.name || 'Pad'}</h3>

      <label className="f">
        <span>Name</span>
        <input type="text" id="pad-name" maxLength={PAD_NAME_MAX_CHARS} value={pad.name} onChange={(e) => set({ name: e.target.value })} />
        <small className="hint">Shown on the pad.</small>
      </label>
      <label className="f">
        <span>Color</span>
        <input type="color" id="pad-color" value={hex6(pad.color)} onChange={(e) => set({ color: e.target.value })} />
        <small className="hint">The pad’s color in the grid.</small>
      </label>
      <div className="f">
        <span>Key<output id="pad-key-now">{pad.key ? keyLabel(pad.key) : 'None'}</output></span>
        <div className="acts">
          <button className="btn" id="pad-key" aria-pressed={binding} onClick={() => api.startBinding(binding ? null : pad.id)}>Press a key</button>
          {pad.key && <button className="btn" id="pad-key-clear" onClick={() => set({ key: null })}>Clear key</button>}
        </div>
        <small className="hint">Press a key to fire this pad. B, X, F, T, R, Esc and the arrow keys are kept for the stage.</small>
        {conflict && <small className="hint warn" id="pad-conflict">{keyLabel(pad.key!)} is also on {conflict.name}. Only the first one fires.</small>}
      </div>

      <label className="f">
        <span>Lane</span>
        <select id="pad-lane" value={lane} onChange={(e) => setLane(e.target.value as LaneId)}>
          {LANES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <small className="hint">Which part of the rig this pad plays.</small>
      </label>
      <label className="f">
        <span>Lights</span>
        <select id="pad-lights" value={t.kind} onChange={(e) => setLights(e.target.value as CueTarget['kind'])}>
          <option value="lane">Every {ONE_OF[lane]}</option>
          {/* A group or item target needs one to name: an empty one is dropped on reload. */}
          <option value="group" disabled={groups.length === 0}>A group</option>
          <option value="item" disabled={onLane.length === 0 && !missingItem}>One item</option>
        </select>
        <small className="hint">The whole lane, a group you named in the Build tab, or one piece.</small>
        {noGroups && !targetWhy && <small className="hint" id="pad-no-groups">No groups yet. Name one in the Build tab.</small>}
      </label>
      {t.kind === 'group' && !noGroups && (
        <label className="f">
          <span>Group</span>
          <select id="pad-group" value={t.group} onChange={(e) => set({ target: { ...t, group: e.target.value } })}>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <small className="hint">Set a group on any piece in the Build tab.</small>
        </label>
      )}
      {t.kind === 'item' && (
        <label className="f">
          <span>Item</span>
          <select id="pad-item" value={t.itemId} onChange={(e) => set({ target: { ...t, itemId: e.target.value } })}>
            {missingItem && <option value={t.itemId}>Removed item</option>}
            {onLane.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
          </select>
          <small className="hint">One piece on this lane.</small>
        </label>
      )}
      {targetWhy && <p className="hint warn" id="pad-target-why">{targetWhy}</p>}

      <h3 className="sub">Look</h3>
      <LookFields lane={lane} look={pad.look} idPrefix="pad-" onLook={setLook} />

      <label className="f">
        <span>Trigger</span>
        <select id="pad-trigger" value={pad.trigger} onChange={(e) => set({ trigger: e.target.value as PadTrigger })}>
          {TRIGGERS.filter(([k]) => k !== 'shot' || shotOk).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <small className="hint">Tap runs for a set number of beats. Hold stays on while you hold it. Toggle stays on until you press it again. Shot is one hit.</small>
      </label>
      {pad.trigger === 'tap' && (
        <label className="f">
          <span>Length in beats</span>
          <select id="pad-length" value={String(pad.lengthBeats)} onChange={(e) => set({ lengthBeats: +e.target.value })}>
            {lengths.map((n) => <option key={n} value={String(n)}>{n}</option>)}
          </select>
          <small className="hint">How long a tap runs. Four beats is one bar.</small>
        </label>
      )}
      <label className="f">
        <span>Quantize</span>
        <select id="pad-quantize" value={pad.quantize} onChange={(e) => set({ quantize: e.target.value as Quantize })}>
          {QUANTIZES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <small className="hint">Waits for the next beat or bar so the cue lands in time.</small>
      </label>

      <div className="acts pad-acts">
        <button className="btn" id="pad-dup" onClick={() => api.duplicatePad(pad.id)} disabled={bank.pads.length >= PADS_PER_BANK}>Duplicate</button>
        <button className="btn" id="pad-earlier" onClick={() => api.movePad(pad.id, -1)} disabled={bank.pads[0]?.id === pad.id}>Move earlier</button>
        <button className="btn" id="pad-later" onClick={() => api.movePad(pad.id, 1)} disabled={bank.pads[bank.pads.length - 1]?.id === pad.id}>Move later</button>
        <button className="btn danger" id="pad-del" onClick={onDelete}>{armed ? 'Click again to delete it' : 'Delete'}</button>
      </div>
      <p className="hint">Duplicate copies the pad without its key. Move earlier and later change its place in the grid.</p>
    </div>
  );
}

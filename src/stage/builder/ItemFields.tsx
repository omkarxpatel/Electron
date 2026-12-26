import { FIELDS, GROUP_MAX_CHARS } from '../model';
import type { FieldSpec, Room, StageItem } from '../types';

// Kinds with no height or no turn: the mockup's NOY and NOYAW (L463). A riser,
// a catwalk and a tower stand on the floor too; their own Height is how tall they are.
const NO_HEIGHT = new Set(['deck', 'crowd', 'barrier', 'sub', 'riser', 'catwalk', 'tower']);
const NO_TURN = new Set(['deck', 'crowd']);
const TEXT_MAX_CHARS = 24;

const range = (key: string, label: string, min: number, max: number, step: number, unit: string): FieldSpec =>
  ({ key, label, type: 'range', min, max, step, unit });

/** Mockup commonFields (L1637): the fields every piece has, with ends that follow the room. */
function commonFields(it: StageItem, r: Room): FieldSpec[] {
  const f: FieldSpec[] = [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'group', label: 'Group', type: 'text' },
    range('x', 'Left to right', -r.w / 2, r.w / 2, 0.5, ' m'),
    range('z', 'Front to back', r.z0, r.z0 + r.d, 0.5, ' m'),
  ];
  if (!NO_HEIGHT.has(it.kind)) f.push(range('y', 'Height', 0, r.h, 0.1, ' m'));
  if (!NO_TURN.has(it.kind)) f.push(range('yaw', 'Turn', -180, 180, 1, '°'));
  return f;
}

function show(f: FieldSpec & { type: 'range' }, v: number): string {
  return (f.step < 1 ? Math.round(v * 100) / 100 : Math.round(v)) + f.unit;
}

export interface ItemFieldsProps {
  item: StageItem;
  room: Room;
  /** `live` is a slider or text move: it joins one undo step until `onEnd`. */
  onChange: (key: string, value: number | string | boolean, live: boolean) => void;
  onEnd: () => void;
  /** Every group name on this stage, offered as suggestions so one is spelled one way. */
  groups?: readonly string[];
}

export function ItemFields({ item, room, onChange, onEnd, groups = [] }: ItemFieldsProps) {
  const rec = item as unknown as Record<string, unknown>;
  const gesture = { onPointerUp: onEnd, onKeyUp: onEnd, onBlur: onEnd };
  return (
    <>
      <h3 className="sub">{item.name}</h3>
      {[...commonFields(item, room), ...FIELDS[item.kind]].map((f) => {
        const id = 'p-' + f.key, v = rec[f.key];
        if (f.type === 'range') {
          const n = typeof v === 'number' ? v : f.min;
          return (
            <label className="f" key={f.key}>
              <span>{f.label}<output id={'o-' + f.key}>{show(f, n)}</output></span>
              <input type="range" id={id} min={f.min} max={f.max} step={f.step} value={n} onChange={(e) => onChange(f.key, +e.target.value, true)} {...gesture} />
              {f.hint && <small className="hint">{f.hint}</small>}
            </label>
          );
        }
        if (f.type === 'select') {
          return (
            <label className="f" key={f.key}>
              <span>{f.label}</span>
              <select id={id} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value, false)}>
                {f.options.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
              </select>
              {f.hint && <small className="hint">{f.hint}</small>}
            </label>
          );
        }
        if (f.type === 'color') {
          return (
            <label className="f" key={f.key}>
              <span>{f.label}</span>
              <input type="color" id={id} value={typeof v === 'string' ? v : '#ffffff'} onChange={(e) => onChange(f.key, e.target.value, true)} {...gesture} />
              {f.hint && <small className="hint">{f.hint}</small>}
            </label>
          );
        }
        if (f.type === 'check') {
          const box = (
            <label className="chk" key={f.key}>
              <input type="checkbox" id={id} checked={v === true} onChange={(e) => onChange(f.key, e.target.checked, false)} /> {f.label}
            </label>
          );
          // Under the box, not inside its label: .chk is one row, and the line would squeeze in beside the label.
          return f.hint ? <div className="f" key={f.key}>{box}<small className="hint">{f.hint}</small></div> : box;
        }
        if (f.key === 'group') {
          return (
            <label className="f" key={f.key}>
              <span>{f.label}</span>
              <input type="text" id={id} list="p-group-list" maxLength={GROUP_MAX_CHARS} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value, true)} onBlur={(e) => { const g = e.target.value.trim(); if (g !== e.target.value) onChange(f.key, g, false); onEnd(); }} />
              <datalist id="p-group-list">{groups.map((g) => <option key={g} value={g} />)}</datalist>
              <small className="hint">Name a group to light these together from a pad, like Truss left.</small>
            </label>
          );
        }
        return (
          <label className="f" key={f.key}>
            <span>{f.label}</span>
            <input type="text" id={id} maxLength={TEXT_MAX_CHARS} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value, true)} onBlur={onEnd} />
            {f.hint && <small className="hint">{f.hint}</small>}
          </label>
        );
      })}
    </>
  );
}

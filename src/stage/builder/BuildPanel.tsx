import { useCallback, useEffect, useState } from 'react';
import { isFixture } from '../fixtures';
import { ADD_GROUPS, DEF, FIELDS, ROOM_LIMITS, duplicateItem, mirrorItem, newItem } from '../model';
import type { StageStoreApi } from '../store';
import type { ItemKind, Stage, StageItem, ViewId } from '../types';
import { ItemFields } from './ItemFields';
import { PlanView } from './PlanView';
import { PresetBar } from './PresetBar';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const DEG = Math.PI / 180;
/** Effects on the deck sit this far back from its front edge, as CO2 jets do. */
const DECK_EDGE_INSET_M = 0.5;
/** A pixel bar runs along the very lip of the deck, just above its floor. */
const PIXEL_BAR_LIP_M = 0.2;
const PIXEL_BAR_RISE_M = 0.1;
const FOLLOW_BACK_INSET_M = 1.5;
const CEILING_GAP_M = 1;
/** An outdoor stage's "ceiling" is 40 m up; a ball hung there is a speck nobody sees. */
const MIRROR_MAX_HANG_M = 12;
/**
 * A front fill stands its box's depth back from the deck's front edge, and
 * half its box's height above the deck: the 3D view centres the box on its
 * height, so at the deck's own height half of it sank into the floor.
 */
const FRONT_FILL_INSET_M = 0.3;
const FRONT_FILL_RISE_M = 0.15;
/** A delay tower's box (scene/rig.ts DELAY_BOX_H_M), centred on its height: the whole box stays under the ceiling's gap. */
const DELAY_TOWER_BOX_M = 0.8;
/** The Add equipment names, so Find matches "moving heads" as well as "heads". */
const KIND_NAMES: Record<string, string> = Object.fromEntries(ADD_GROUPS.flatMap(([, kinds]) => kinds));
const NO_GROUP = 'No group';
const takenIds = (s: Stage): Set<string> => new Set(s.items.map((i) => i.id));
const defaultSel = (s: Stage): string | null => (s.items.find((i) => i.kind === 'laser') ?? s.items[0])?.id ?? null;
const patchItem = (s: Stage, id: string, patch: Partial<StageItem>): Stage => ({
  ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
});
/** A slider's ends, so a size taken from the room still fits the piece's own slider. */
function rangeOf(kind: ItemKind, key: string): [number, number] {
  const f = FIELDS[kind].find((x) => x.key === key);
  return f?.type === 'range' ? [f.min, f.max] : [-Infinity, Infinity];
}

/** Mockup placeNew (L1676): new gear lands where it belongs on the stage that is open, not at the default stage's coordinates. */
function placeNew(stage: Stage, kind: ItemKind): StageItem {
  const it = newItem(kind, takenIds(stage));
  it.name = DEF[kind].name + ' ' + (stage.items.filter((i) => i.kind === kind).length + 1);
  const dk = stage.items.find((i) => i.kind === 'deck'), tr = stage.items.find((i) => i.kind === 'truss'), r = stage.room;
  if (dk && ['co2', 'flame', 'spark', 'blinder', 'tubes'].includes(kind)) { it.z = dk.z + (dk.d ?? 0) / 2 - 0.5; it.y = dk.h ?? 0; }
  if (dk && kind === 'booth') { it.z = dk.z + (dk.d ?? 0) / 2 - 2.2; it.y = dk.h ?? 0; }
  if (dk && kind === 'sub') it.z = dk.z + (dk.d ?? 0) / 2 + 0.8;
  if (dk && kind === 'barrier') it.z = dk.z + (dk.d ?? 0) / 2 + 2.6;
  if (tr && ['laser', 'heads', 'strobe'].includes(kind)) { it.y = tr.y - 0.35; it.z = tr.z; }
  if (dk && kind === 'screen') {
    const h = it.h ?? 0;
    it.z = Math.max(r.z0 + 0.4, dk.z - (dk.d ?? 0) / 2 + 0.3);
    it.y = Math.min(r.h - h / 2 - 0.2, (dk.h ?? 0) + h / 2 + 0.6);
  }
  if (kind === 'truss') it.y = Math.min(it.y, r.h - 0.5);
  // The six venue-builder kinds have DEF positions from a 48 m hall, which land
  // outside a small room or in mid-air; each goes where it is rigged instead.
  if (dk && ['confetti', 'pixelbar', 'lowfog'].includes(kind)) {
    it.z = dk.z + (dk.d ?? 0) / 2 - (kind === 'pixelbar' ? PIXEL_BAR_LIP_M : DECK_EDGE_INSET_M);
    it.y = (dk.h ?? 0) + (kind === 'pixelbar' ? PIXEL_BAR_RISE_M : 0);
  }
  // A PAR row hangs on the truss with the heads, else just under the ceiling.
  if (kind === 'par') {
    if (tr) { it.y = tr.y - 0.35; it.z = tr.z; } else it.y = Math.min(it.y, r.h - CEILING_GAP_M);
  }
  if (kind === 'followspot') {
    // Facing the deck from the back of the room; the frame aims it at the DJ
    // from there. Off the centre line, where it stood in the Balcony view's camera.
    it.x = r.w / 4;
    it.z = r.z0 + r.d - FOLLOW_BACK_INSET_M;
    it.y = Math.min(it.y, r.h - CEILING_GAP_M);
    if (dk) it.yaw = Math.round(Math.atan2(dk.x - it.x, dk.z - it.z) / DEG);
  }
  if (kind === 'mirrorball') {
    // Over the middle of the dance floor, hung just under the ceiling.
    const cr = stage.items.find((i) => i.kind === 'crowd');
    it.x = cr ? cr.x : 0;
    it.z = cr ? cr.z : r.z0 + r.d / 2;
    it.y = Math.min(r.h - CEILING_GAP_M - (it.w ?? 0) / 2, MIRROR_MAX_HANG_M);
  }
  if (dk && kind === 'catwalk') {
    // Out from the front of the deck into the crowd, level with it: a catwalk
    // that starts metres short of the deck is a platform, not a walk.
    it.x = dk.x;
    it.z = dk.z + (dk.d ?? 0) / 2 + (it.d ?? 0) / 2;
    it.h = clamp(dk.h ?? 0, ...rangeOf(kind, 'h'));
  }
  // A tower through a club's 6.5 m ceiling reads as a broken model.
  if (kind === 'tower') it.h = clamp(Math.min(it.h ?? 0, r.h - CEILING_GAP_M), ...rangeOf(kind, 'h'));
  // The sound kinds' DEF positions are a 48 m hall's too: a front fill floated
  // in front of the festival's deck, and a delay tower's box stood 9 m up
  // through the club's ceiling.
  if (dk && kind === 'frontfill') {
    it.x = dk.x;
    it.z = dk.z + (dk.d ?? 0) / 2 - FRONT_FILL_INSET_M;
    it.y = (dk.h ?? 0) + FRONT_FILL_RISE_M;
  }
  if (kind === 'delaytower') {
    // Out in the crowd, a third of the way back through it, left of centre so
    // a Mirror makes the pair; facing the back of the crowd (yaw 0, +z).
    const cr = stage.items.find((i) => i.kind === 'crowd');
    const front = cr ? cr.z - (cr.d ?? 0) / 2 : dk ? dk.z + (dk.d ?? 0) / 2 : r.z0, back = cr ? cr.z + (cr.d ?? 0) / 2 : r.z0 + r.d;
    it.x = cr ? cr.x - (cr.w ?? 0) / 4 : -r.w / 4;
    it.z = front + (back - front) / 3;
    it.y = Math.min(it.y, r.h - CEILING_GAP_M - DELAY_TOWER_BOX_M / 2);
    it.yaw = 0;
  }
  it.y = clamp(it.y, 0, r.h);
  it.z = clamp(it.z, r.z0, r.z0 + r.d);
  it.x = clamp(it.x, -r.w / 2, r.w / 2);
  return it;
}

// ── Item list ─────────
/** The rows Find leaves, by group: named groups A to Z, then the pieces in none. */
function listGroups(items: readonly StageItem[], find: string): [string, StageItem[]][] {
  const q = find.trim().toLowerCase();
  const by = new Map<string, StageItem[]>();
  for (const it of items) {
    // Trimmed as resolveTarget trims it, so a row sits with what a pad would light with it.
    const g = it.group?.trim() ?? '';
    if (q && ![it.name, g, it.kind, KIND_NAMES[it.kind] ?? ''].some((t) => t.toLowerCase().includes(q))) continue;
    const rows = by.get(g);
    if (rows) rows.push(it);
    else by.set(g, [it]);
  }
  return [...by].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
}

/** Solo and mute, held by StageApp: preview only, never saved. */
export interface Preview {
  solo: ReadonlySet<string>;
  mute: ReadonlySet<string>;
  /** What the 3D view is hiding now, so those rows can say so. */
  hidden: ReadonlySet<string>;
  toggle(which: 'solo' | 'mute', id: string): void;
}

const ROOM_FIELDS = [
  { key: 'w', label: 'Width', range: ROOM_LIMITS.w, step: 1 },
  { key: 'd', label: 'Depth', range: ROOM_LIMITS.d, step: 1 },
  { key: 'h', label: 'Ceiling', range: ROOM_LIMITS.h, step: 0.5 },
] as const;

export function BuildPanel({ api, view, preview }: { api: StageStoreApi; view: ViewId; preview: Preview }) {
  const { stage, edit, endEdit } = api;
  const [sel, setSel] = useState<string | null>(() => defaultSel(stage));
  const item = stage.items.find((i) => i.id === sel) ?? null;
  const [find, setFind] = useState('');
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const listed = listGroups(stage.items, find);
  const fold = (g: string): void => setFolded((f) => {
    const n = new Set(f);
    if (!n.delete(g)) n.add(g);
    return n;
  });

  // Another stage has other ids; pick what the mockup does, the first laser.
  useEffect(() => setSel(defaultSel(stage)), [stage.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Undo can remove the selected piece.
  useEffect(() => {
    if (sel && !item) setSel(stage.items[0]?.id ?? null);
  }, [sel, item, stage.items]);

  const move = useCallback((id: string, x: number, z: number, live: boolean) => {
    edit((s) => {
      const it = s.items.find((i) => i.id === id);
      return !it || (it.x === x && it.z === z) ? s : patchItem(s, id, { x, z });
    }, live);
  }, [edit]);

  const add = (kind: ItemKind): void => {
    const it = placeNew(stage, kind);
    edit((s) => ({ ...s, items: [...s.items, it] }));
    setSel(it.id);
  };
  const mirror = (): void => {
    if (!item) return;
    const m = mirrorItem(item, takenIds(stage));
    edit((s) => ({ ...s, items: [...s.items, m] }));
    setSel(m.id);
  };
  const duplicate = (): void => {
    if (!item) return;
    const m = duplicateItem(item, stage.room, takenIds(stage));
    edit((s) => ({ ...s, items: [...s.items, m] }));
    setSel(m.id);
  };
  const del = (): void => {
    if (!item) return;
    const i = stage.items.findIndex((x) => x.id === item.id);
    const rest = stage.items.filter((x) => x.id !== item.id);
    edit((s) => ({ ...s, items: s.items.filter((x) => x.id !== item.id) }));
    setSel(rest[Math.min(i, rest.length - 1)]?.id ?? null);
  };

  return (
    <div id="pane-build">
      <PresetBar api={api} />
      <PlanView stage={stage} view={view} selId={sel} onSelect={setSel} onMove={move} onMoveEnd={endEdit} />
      <p className="hint">Seen from above, stage at the top. Drag any piece; the arrow keys move the selected one.</p>
      <details open>
        <summary>Add equipment</summary>
        <div id="adds">
          {ADD_GROUPS.map(([group, kinds]) => (
            <div className="grp" key={group}>
              <b>{group}</b>
              <div className="acts">
                {kinds.map(([k, label]) => <button className="btn" key={k} data-add={k} onClick={() => add(k)}>{label}</button>)}
              </div>
            </div>
          ))}
        </div>
      </details>
      <label className="f">
        <span>Find</span>
        <input type="search" id="item-find" value={find} onChange={(e) => setFind(e.target.value)} />
        <small className="hint">Shows only names, groups or kinds that match.</small>
      </label>
      <p className="hint">Solo or mute changes only this preview, never the show or what hardware would get.</p>
      <div className="list" aria-label="Everything on this stage">
        {listed.map(([g, rows]) => (
          <div className="lgrp" key={g}>
            <button className="lgrp-h" data-group={g} aria-expanded={!folded.has(g)} onClick={() => fold(g)}>{g || NO_GROUP} ({rows.length})</button>
            {!folded.has(g) && rows.map((it) => (
              <div className={preview.hidden.has(it.id) ? 'lrow off' : 'lrow'} key={it.id}>
                <button className={it.id === sel ? 'btn on' : 'btn'} data-id={it.id} aria-pressed={it.id === sel} onClick={() => setSel(it.id)}>{it.name}</button>
                {/* Structure has no light to hide. */}
                {isFixture(it.kind) && (
                  <>
                    <button className="btn solo" aria-pressed={preview.solo.has(it.id)} aria-label={`Solo ${it.name}`} onClick={() => preview.toggle('solo', it.id)}>Solo</button>
                    <button className="btn w mute" aria-pressed={preview.mute.has(it.id)} aria-label={`Mute ${it.name}`} onClick={() => preview.toggle('mute', it.id)}>Mute</button>
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
        {listed.length === 0 && find.trim() !== '' && <p className="hint">Nothing on this stage matches that.</p>}
      </div>
      <p className="hint">Click a group's name to fold its rows away, and again to open them.</p>
      <div className="acts">
        <button className="btn" id="mirror" onClick={mirror} disabled={!item}>Mirror</button>
        <button className="btn" id="dup" onClick={duplicate} disabled={!item}>Duplicate</button>
        <button className="btn" id="del" onClick={del} disabled={!item}>Delete</button>
        <button className="btn" id="undo" onClick={api.undo} disabled={!api.canUndo}>Undo</button>
      </div>
      <div id="props">
        {item ? (
          <ItemFields
            item={item}
            room={stage.room}
            groups={[...new Set(stage.items.flatMap((it) => (it.group ? [it.group] : [])))]}
            onChange={(key, value, live) => edit((s) => patchItem(s, item.id, { [key]: value }), live)}
            onEnd={endEdit}
          />
        ) : (
          <p className="hint">Pick something on the plan or in the list above.</p>
        )}
      </div>
      <details>
        <summary>Room size</summary>
        <div id="roomf">
          {ROOM_FIELDS.map((f) => (
            <label className="f" key={f.key}>
              <span>{f.label}<output id={'ro-' + f.key}>{stage.room[f.key]} m</output></span>
              <input
                type="range" id={'r-' + f.key} min={f.range[0]} max={f.range[1]} step={f.step} value={stage.room[f.key]}
                onChange={(e) => edit((s) => ({ ...s, room: { ...s.room, [f.key]: +e.target.value } }), true)}
                onPointerUp={endEdit} onKeyUp={endEdit} onBlur={endEdit}
              />
            </label>
          ))}
          <p className="hint">The back wall stays put; depth grows toward the back of the room.</p>
        </div>
      </details>
    </div>
  );
}

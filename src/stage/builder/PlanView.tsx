import { useEffect, useMemo, useRef, useState } from 'react';
import { followTarget, mirrorSpotWorld } from '../fixtures';
import { LANE_COLORS } from '../perform';
import { viewsFor } from '../scene/views';
import type { Stage, StageItem, ViewId } from '../types';

// ── Constants ─────────
const DEG = Math.PI / 180;
const PLAN_PAD_PX = 16;
const PICK_RADIUS_PX = 14;
const AREA_SLOP_PX = 3;
const TIE_PX = 1;
const NUDGE_M = 0.5;
const ACCENT = '#67d4e4';
/** Positions snap to half a metre, as the sliders do. */
const SNAP_M = 0.5;
/** The heat overlay sits under the pieces, faint enough that they still read over it. */
const OVERLAY_ALPHA = 0.55;
/** Level is coloured over the 30 dB under the loudest spot; anything quieter is the darkest blue. */
const LEVEL_RANGE_DB = 30;
const CLARITY_MAX = 100;
/** Quiet to loud: dark blue, teal, yellow. Smeared to clear: red, amber, green. */
const LEVEL_STOPS: readonly Rgb[] = [[27, 42, 122], [31, 158, 137], [253, 231, 37]];
const CLARITY_STOPS: readonly Rgb[] = [[215, 48, 39], [254, 196, 79], [26, 152, 80]];
const PIN_R_PX = 7;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

type Pt = [number, number];
type Rgb = readonly [number, number, number];
type Shape =
  | { t: 'rect'; x0: number; x1: number; z0: number; z1: number }
  /** A footprint that turns with its piece, corners in order. */
  | { t: 'quad'; p: Pt[] }
  | { t: 'seg'; a: Pt; b: Pt }
  | { t: 'pts'; p: Pt[] };

// ── Shapes ─────────
/** Where unit i of a row hangs: the same rule beamWorld uses, so the plan shows what the 3D view draws. */
function rowPos(it: StageItem, i: number, n: number): Pt {
  const yaw = it.yaw * DEG;
  const o = (i - (n - 1) / 2) * (it.gap || 1);
  return [it.x + Math.cos(yaw) * o, it.z - Math.sin(yaw) * o];
}

function shapeOf(it: StageItem): Shape {
  const yaw = it.yaw * DEG, rx = Math.cos(yaw), rz = -Math.sin(yaw), w = it.w ?? 0, d = it.d ?? 0;
  switch (it.kind) {
    case 'deck': case 'crowd': case 'booth':
      return { t: 'rect', x0: it.x - w / 2, x1: it.x + w / 2, z0: it.z - d / 2, z1: it.z + d / 2 };
    // Turned, as the 3D view turns them: a catwalk can run out into the crowd at any angle.
    case 'riser': case 'catwalk': case 'tower': {
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      return { t: 'quad', p: [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]): Pt => [it.x + rx * u + fx * v, it.z + rz * u + fz * v]) };
    }
    case 'screen': case 'barrier': case 'truss': case 'pixelbar':
      return { t: 'seg', a: [it.x - rx * w / 2, it.z - rz * w / 2], b: [it.x + rx * w / 2, it.z + rz * w / 2] };
    // One thing on the plan each: a mirror ball's count is its pin spots, a fog machine's w and d are its fog.
    case 'laser': case 'speaker': case 'frontfill': case 'delaytower': case 'mirrorball': case 'followspot': case 'lowfog':
      return { t: 'pts', p: [[it.x, it.z]] };
    default: {
      const n = Math.max(1, (it.count ?? 0) | 0);
      return { t: 'pts', p: Array.from({ length: n }, (_, i) => rowPos(it, i, n)) };
    }
  }
}

function planColor(it: StageItem): string {
  switch (it.kind) {
    case 'screen': return ACCENT;
    case 'laser': case 'heads': case 'tubes': case 'pixelbar': case 'par':
      return it.colorMode === 'palette' || it.colorMode === 'beat' ? ACCENT : it.colorMode === 'rainbow' ? '#ff7aa8' : it.color ?? ACCENT;
    case 'strobe': return '#f4f6fb';
    case 'blinder': return it.color ?? '#ffb357';
    case 'co2': return '#9fdcff';
    case 'flame': return '#ff8a2a';
    case 'spark': return '#ffd45e';
    // The Perform tab's lane colours, so a fixture and the pads that light it match.
    case 'mirrorball': return LANE_COLORS.mirrorball;
    case 'followspot': return it.color ?? LANE_COLORS.follow;
    case 'confetti': return LANE_COLORS.confetti;
    case 'lowfog': return LANE_COLORS.fog;
    case 'speaker': case 'frontfill': case 'delaytower': return '#9aa5b5';
    case 'barrier': return '#8792a3';
    case 'truss': return '#4a5566';
    default: return '#6f7b8b';
  }
}

/** Whether (mx, my) is inside the rectangle with corners p, give or take `slop`. */
function inQuad(p: Pt[], mx: number, my: number, slop: number): boolean {
  const [a, b, , d] = p, ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - a[0], vy = d[1] - a[1];
  const lu = Math.hypot(ux, uy) || 1, lv = Math.hypot(vx, vy) || 1;
  const u = ((mx - a[0]) * ux + (my - a[1]) * uy) / lu, v = ((mx - a[0]) * vx + (my - a[1]) * vy) / lv;
  return u >= -slop && u <= lu + slop && v >= -slop && v <= lv + slop;
}

function segDist(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1;
  const t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l, 0, 1);
  return Math.hypot(px - a[0] - dx * t, py - a[1] - dy * t);
}

// ── Heat overlay ─────────
/** The acoustic model's heatmap for the plan: `values[row·cols + col]`, cell (col, row) from (x0, z0) in `cellM` squares. */
export interface PlanOverlay {
  values: Float32Array;
  cols: number;
  rows: number;
  x0: number;
  z0: number;
  cellM: number;
  mode: 'level' | 'clarity';
}

function ramp(stops: readonly Rgb[], t: number): Rgb {
  const u = clamp(t, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(u)), k = u - i, a = stops[i], b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** One pixel a cell, scaled over the room when drawn. Level is relative to the loudest cell, so a quieter rig reads the same way. */
function heatImage(o: PlanOverlay): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = o.cols;
  c.height = o.rows;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(o.cols, o.rows);
  let max = -Infinity;
  for (const v of o.values) if (v > max) max = v;
  for (let i = 0; i < o.values.length; i++) {
    const v = o.values[i];
    const [r, g, b] = o.mode === 'level' ? ramp(LEVEL_STOPS, (v - max + LEVEL_RANGE_DB) / LEVEL_RANGE_DB) : ramp(CLARITY_STOPS, v / CLARITY_MAX);
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ── Component ─────────
interface Proj {
  s: number;
  ox: number;
  oy: number;
}

export interface PlanViewProps {
  stage: Stage;
  view: ViewId;
  selId: string | null;
  onSelect: (id: string) => void;
  /** `live` is true while a pointer drag is moving it. */
  onMove: (id: string, x: number, z: number, live: boolean) => void;
  onMoveEnd: () => void;
  /** The Sound tab's heatmap, drawn under the pieces. */
  overlay?: PlanOverlay | null;
  /** Where the Sound tab's listener stands. */
  listener?: { x: number; z: number } | null;
  /** Given, the pin can be dragged, and a press on open floor puts it there. */
  onListener?: (x: number, z: number) => void;
}

type Drag = { kind: 'item'; id: string; dx: number; dz: number; moved: boolean } | { kind: 'pin'; dx: number; dz: number };

export function PlanView({ stage, view, selId, onSelect, onMove, onMoveEnd, overlay = null, listener = null, onListener }: PlanViewProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pv = useRef<Proj>({ s: 1, ox: 0, oy: 0 });
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState(0);
  // Built once per heatmap, not per draw: a drag redraws the plan on every move.
  const heat = useMemo(() => (overlay ? heatImage(overlay) : null), [overlay]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => setSize(c.clientWidth));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  // ── Drawing ─────────
  useEffect(() => {
    const c = ref.current, ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const W = c.clientWidth, H = c.clientHeight, r = stage.room;
    if (!W || !H) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = pv.current;
    p.s = Math.min((W - PLAN_PAD_PX) / r.w, (H - PLAN_PAD_PX) / r.d);
    p.ox = W / 2;
    p.oy = H / 2 - (r.z0 + r.d / 2) * p.s;
    // Read by the harness, which has to turn metres into pixels to drag.
    c.dataset.scale = String(p.s);
    c.dataset.ox = String(p.ox);
    c.dataset.oy = String(p.oy);
    const J = (x: number, z: number): Pt => [p.ox + x * p.s, p.oy + z * p.s];

    ctx.clearRect(0, 0, W, H);
    let [a, b] = J(-r.w / 2, r.z0);
    let [e, f] = J(r.w / 2, r.z0 + r.d);
    ctx.strokeStyle = '#262d39';
    ctx.lineWidth = 1;
    ctx.strokeRect(a, b, e - a, f - b);
    if (overlay && heat) {
      // The last row and column of cells can run past the room's edge, so the room clips them.
      const [hx, hy] = J(overlay.x0, overlay.z0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(a, b, e - a, f - b);
      ctx.clip();
      ctx.globalAlpha = OVERLAY_ALPHA;
      ctx.drawImage(heat, hx, hy, overlay.cols * overlay.cellM * p.s, overlay.rows * overlay.cellM * p.s);
      ctx.restore();
    }
    ctx.font = '12px Inter, sans-serif';
    ctx.textBaseline = 'middle';
    // Fog lies over the deck and the booth, so its area is drawn on top of theirs.
    // A riser or catwalk stands on the deck or in the crowd, and the booth can stand on a riser.
    const order = (k: string): number => (k === 'crowd' ? 0 : k === 'deck' ? 1 : k === 'riser' || k === 'catwalk' || k === 'tower' ? 1.5 : k === 'booth' ? 2 : k === 'lowfog' ? 2.5 : 3);
    let selPt: [number, number, string] | null = null;

    for (const it of [...stage.items].sort((u, v) => order(u.kind) - order(v.kind))) {
      const sh = shapeOf(it), col = planColor(it);
      ctx.strokeStyle = ctx.fillStyle = col;
      ctx.lineWidth = 1.5;
      let cx = 0, cy = 0;
      if (sh.t === 'rect') {
        [a, b] = J(sh.x0, sh.z0);
        [e, f] = J(sh.x1, sh.z1);
        cx = (a + e) / 2;
        cy = (b + f) / 2;
        if (it.kind === 'crowd') {
          ctx.fillStyle = 'rgba(103,212,228,.07)';
          ctx.fillRect(a, b, e - a, f - b);
          ctx.fillStyle = '#6f7b8b';
          ctx.fillText(it.name, a + 5, f - 10);
        } else if (it.kind === 'deck') {
          ctx.fillStyle = '#1b222c';
          ctx.fillRect(a, b, e - a, f - b);
          if (e - a > 60) {
            ctx.fillStyle = '#6f7b8b';
            ctx.fillText(it.name, a + 5, b + 10);
          }
        } else {
          ctx.fillStyle = '#3a4554';
          ctx.fillRect(a, b, Math.max(3, e - a), Math.max(3, f - b));
        }
      } else if (sh.t === 'quad') {
        const pts = sh.p.map((q) => J(q[0], q[1]));
        cx = pts.reduce((s, q) => s + q[0], 0) / pts.length;
        cy = pts.reduce((s, q) => s + q[1], 0) / pts.length;
        ctx.beginPath();
        for (const [x, y] of pts) ctx.lineTo(x, y);
        ctx.closePath();
        ctx.fillStyle = '#232b36';
        ctx.fill();
        ctx.stroke();
        // A tower is crossed, as scaffolding is drawn on a plan.
        if (it.kind === 'tower') {
          ctx.beginPath();
          ctx.moveTo(...pts[0]); ctx.lineTo(...pts[2]);
          ctx.moveTo(...pts[1]); ctx.lineTo(...pts[3]);
          ctx.stroke();
        }
      } else if (sh.t === 'seg') {
        const A = J(...sh.a), B = J(...sh.b);
        cx = (A[0] + B[0]) / 2;
        cy = (A[1] + B[1]) / 2;
        ctx.lineWidth = it.kind === 'screen' ? 4 : it.kind === 'pixelbar' ? 3 : 2;
        if (it.kind === 'truss') ctx.setLineDash([5, 4]);
        // A row of pixels, not a solid strip.
        if (it.kind === 'pixelbar') ctx.setLineDash([2.5, 1.5]);
        ctx.beginPath();
        ctx.moveTo(...A);
        ctx.lineTo(...B);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        const pts = sh.p.map((q) => J(q[0], q[1])), yw = it.yaw * DEG;
        cx = pts.reduce((s, q) => s + q[0], 0) / pts.length;
        cy = pts.reduce((s, q) => s + q[1], 0) / pts.length;
        for (const [x, y] of pts) {
          switch (it.kind) {
            case 'laser':
              ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill();
              ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(yw) * 14, y + Math.cos(yw) * 14); ctx.stroke();
              break;
            case 'heads':
              ctx.fillRect(x - 3, y - 2, 6, 4);
              ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(yw) * 7, y + Math.cos(yw) * 7); ctx.stroke();
              break;
            case 'speaker': case 'sub':
              ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
              break;
            // A front fill is a low box in the deck lip; a delay tower a box on a mast, its foot round it.
            case 'frontfill':
              ctx.fillRect(x - 4, y - 2, 8, 4);
              break;
            case 'delaytower':
              ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
              ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
              break;
            case 'flame':
              ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 4, y + 3); ctx.lineTo(x - 4, y + 3); ctx.fill();
              break;
            case 'co2':
              ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.stroke();
              break;
            case 'blinder':
              ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
              break;
            case 'mirrorball': {
              // The ball, faceted, and a small dot where each pin spot hangs.
              ctx.beginPath(); ctx.arc(x, y, 5.5, 0, 7); ctx.stroke();
              ctx.beginPath(); ctx.moveTo(x - 5.5, y); ctx.lineTo(x + 5.5, y); ctx.moveTo(x, y - 5.5); ctx.lineTo(x, y + 5.5); ctx.stroke();
              for (let k = 0; k < Math.max(1, (it.count ?? 0) | 0); k++) {
                const o = mirrorSpotWorld(it, k).origin, [sx, sy] = J(o[0], o[2]);
                ctx.beginPath(); ctx.arc(sx, sy, 1.8, 0, 7); ctx.fill();
              }
              break;
            }
            case 'par':
              ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
              ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(yw) * 7, y + Math.cos(yw) * 7); ctx.stroke();
              break;
            case 'followspot': {
              // A cone along its turn, and a dashed line to the DJ it follows.
              const t = followTarget(stage), [tx, ty] = J(t[0], t[2]);
              ctx.save(); ctx.globalAlpha = 0.5; ctx.setLineDash([3, 4]);
              ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
              ctx.restore();
              ctx.beginPath(); ctx.moveTo(x + Math.sin(yw) * 9, y + Math.cos(yw) * 9);
              ctx.lineTo(x + Math.sin(yw + 2.6) * 6, y + Math.cos(yw + 2.6) * 6);
              ctx.lineTo(x + Math.sin(yw - 2.6) * 6, y + Math.cos(yw - 2.6) * 6);
              ctx.fill();
              break;
            }
            case 'confetti':
              ctx.beginPath(); ctx.moveTo(x, y - 4.5); ctx.lineTo(x + 4.5, y); ctx.lineTo(x, y + 4.5); ctx.lineTo(x - 4.5, y); ctx.fill();
              break;
            case 'lowfog': {
              // The fog's own area, turned with the machine, under the machine itself.
              const hw = (it.w ?? 0) / 2, hd = (it.d ?? 0) / 2, rx = Math.cos(yw), rz = -Math.sin(yw), fx = Math.sin(yw), fz = Math.cos(yw);
              ctx.beginPath();
              for (const [u, v] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) {
                const [px, py] = J(it.x + rx * u + fx * v, it.z + rz * u + fz * v);
                ctx.lineTo(px, py);
              }
              ctx.closePath();
              ctx.fillStyle = 'rgba(143,163,184,.12)';
              ctx.fill();
              ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
              ctx.fillStyle = col;
              ctx.fillRect(x - 4, y - 3, 8, 6);
              break;
            }
            default:
              ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
          }
        }
      }
      if (it.id === selId) selPt = [cx, cy, it.name];
    }

    if (selPt) {
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(selPt[0], selPt[1], 11, 0, 7); ctx.stroke();
      const tw = ctx.measureText(selPt[2]).width;
      const tx = clamp(selPt[0] + 14, 4, W - tw - 10), ty = clamp(selPt[1] - 14, 10, H - 10);
      ctx.fillStyle = 'rgba(10,12,16,.88)';
      ctx.fillRect(tx - 4, ty - 10, tw + 8, 20);
      ctx.fillStyle = '#e9eef4';
      ctx.fillText(selPt[2], tx, ty);
    }

    // Where the camera stands, so the plan answers "what am I looking at".
    const v = viewsFor(stage)[view];
    if (v) {
      const [x, y] = J(clamp(v.pos[0], -r.w / 2, r.w / 2), clamp(v.pos[2], r.z0, r.z0 + r.d));
      const yw = Math.atan2(v.look[0] - v.pos[0], v.look[2] - v.pos[2]);
      ctx.fillStyle = '#e9eef4';
      ctx.beginPath();
      ctx.moveTo(x + Math.sin(yw) * 10, y + Math.cos(yw) * 10);
      ctx.lineTo(x + Math.sin(yw + 2.5) * 7, y + Math.cos(yw + 2.5) * 7);
      ctx.lineTo(x + Math.sin(yw - 2.5) * 7, y + Math.cos(yw - 2.5) * 7);
      ctx.fill();
    }

    // The listener goes on top of everything: it is what the card under the plan describes.
    // A dark halo keeps the white ring readable over the heatmap's yellow.
    if (listener) {
      const [x, y] = J(listener.x, listener.z);
      ctx.fillStyle = 'rgba(10,12,16,.6)';
      ctx.beginPath(); ctx.arc(x, y, PIN_R_PX + 3, 0, 7); ctx.fill();
      ctx.strokeStyle = ctx.fillStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, PIN_R_PX, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 7); ctx.fill();
    }
  }, [stage, view, selId, size, overlay, heat, listener]);

  // ── Picking and moving ─────────
  const J = (x: number, z: number): Pt => [pv.current.ox + x * pv.current.s, pv.current.oy + z * pv.current.s];
  const distTo = (it: StageItem, mx: number, my: number): number => {
    const sh = shapeOf(it);
    if (sh.t === 'rect' || sh.t === 'quad') return Infinity;
    if (sh.t === 'seg') return segDist(mx, my, J(...sh.a), J(...sh.b));
    return Math.min(...sh.p.map((q) => { const o = J(q[0], q[1]); return Math.hypot(o[0] - mx, o[1] - my); }));
  };
  const pick = (mx: number, my: number): StageItem | null => {
    let best: StageItem | null = null, bd = PICK_RADIUS_PX;
    const areas: StageItem[] = [];
    for (const it of stage.items) {
      const sh = shapeOf(it);
      if (sh.t === 'rect') {
        const [a, b] = J(sh.x0, sh.z0), [c, d] = J(sh.x1, sh.z1);
        if (mx >= a - AREA_SLOP_PX && mx <= c + AREA_SLOP_PX && my >= b - AREA_SLOP_PX && my <= d + AREA_SLOP_PX) areas.push(it);
        continue;
      }
      if (sh.t === 'quad') {
        if (inQuad(sh.p.map((q) => J(q[0], q[1])), mx, my, AREA_SLOP_PX)) areas.push(it);
        continue;
      }
      const dd = distTo(it, mx, my);
      if (dd < bd) { bd = dd; best = it; }
    }
    if (best) {
      // A new laser lands exactly on its truss. Whatever is a pixel or so closer by float noise, the piece already
      // selected wins, or the first drag after Add moves the truss instead.
      const cur = stage.items.find((i) => i.id === selId);
      if (cur && cur !== best && distTo(cur, mx, my) <= bd + TIE_PX) return cur;
      return best;
    }
    // Areas sit under everything else, and a booth sits on a riser sits on a deck sits in a crowd.
    const rank: Record<string, number> = { booth: 0, riser: 1, catwalk: 1, tower: 1, deck: 2, crowd: 3 };
    areas.sort((p, q) => rank[p.kind] - rank[q.kind]);
    return areas[0] ?? null;
  };
  const world = (e: React.PointerEvent<HTMLCanvasElement>): [number, number, number, number] => {
    const rc = e.currentTarget.getBoundingClientRect(), p = pv.current;
    return [(e.clientX - rc.left - p.ox) / p.s, (e.clientY - rc.top - p.oy) / p.s, e.clientX - rc.left, e.clientY - rc.top];
  };
  const snap = (x: number, z: number): [number, number] => {
    const r = stage.room;
    return [clamp(Math.round(x / SNAP_M) * SNAP_M, -r.w / 2, r.w / 2), clamp(Math.round(z / SNAP_M) * SNAP_M, r.z0, r.z0 + r.d)];
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const [wx, wz, mx, my] = world(e);
    // The pin wins over whatever stands under it: it is the one thing on the plan you can always grab.
    if (onListener && listener) {
      const [px, py] = J(listener.x, listener.z);
      if (Math.hypot(px - mx, py - my) <= PICK_RADIUS_PX) {
        drag.current = { kind: 'pin', dx: listener.x - wx, dz: listener.z - wz };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }
    const it = pick(mx, my), sh = it && shapeOf(it);
    // Open floor, or an area such as the crowd: on the Sound tab that is somewhere to listen from.
    if (onListener && (!sh || sh.t === 'rect' || sh.t === 'quad')) {
      onListener(...snap(wx, wz));
      drag.current = { kind: 'pin', dx: 0, dz: 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (!it) return;
    onSelect(it.id);
    drag.current = { kind: 'item', id: it.id, dx: it.x - wx, dz: it.z - wz, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = drag.current;
    if (!d) return;
    const [wx, wz] = world(e), [x, z] = snap(wx + d.dx, wz + d.dz);
    if (d.kind === 'pin') {
      onListener?.(x, z);
      return;
    }
    d.moved = true;
    onMove(d.id, x, z, true);
  };
  const end = (): void => {
    const d = drag.current;
    if (d?.kind === 'item' && d.moved) onMoveEnd();
    drag.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>): void => {
    const it = stage.items.find((i) => i.id === selId);
    const d: Record<string, Pt> = { ArrowLeft: [-NUDGE_M, 0], ArrowRight: [NUDGE_M, 0], ArrowUp: [0, -NUDGE_M], ArrowDown: [0, NUDGE_M] };
    const v = d[e.key];
    if (!it || !v) return;
    e.preventDefault();
    const [x, z] = snap(it.x + v[0], it.z + v[1]);
    onMove(it.id, x, z, false);
  };

  return (
    <canvas
      ref={ref}
      className="plan"
      tabIndex={0}
      aria-label="Top-down plan of the room. Drag a piece to move it; arrow keys move the selected piece."
      data-overlay={overlay ? overlay.mode : 'off'}
      data-listener-x={listener?.x}
      data-listener-z={listener?.z}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  );
}

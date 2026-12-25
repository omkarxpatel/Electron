// Where each camera view stands and looks, worked out from the stage's own
// booth, crowd and barrier (mockup viewsFor, L1191-L1203). Placed from the
// room rather than fixed, so "Front row" is at the barrier of whatever stage
// is loaded and "Balcony" never ends up outside a low club's ceiling.
import type { Stage, StageItem, ViewId } from '../types';

const DEG = Math.PI / 180;

type Vec3 = [number, number, number];
export interface View {
  name: string;
  pos: Vec3;
  look: Vec3;
}

/** The order the views row shows them in, and their names there. */
export const VIEW_ORDER: readonly ViewId[] = ['floor', 'front', 'back', 'balcony', 'booth', 'side'];
export const VIEW_NAMES: Readonly<Record<ViewId, string>> = {
  floor: 'Crowd', front: 'Front row', back: 'Back of room', balcony: 'Balcony', booth: 'Behind the DJ', side: 'Side stage',
};

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export function viewsFor(stage: Stage): Record<ViewId, View> {
  const first = (k: StageItem['kind']): StageItem | null => stage.items.find((i) => i.kind === k) ?? null;
  const R = stage.room;
  // A stage with no booth still needs a centre to look at: the mockup's default booth.
  const bo = first('booth') ?? { x: 0, y: 1.4, z: -16.6, yaw: 0 };
  const cr = first('crowd'), br = first('barrier');
  const crD = cr?.d ?? 0;
  const back = cr ? cr.z + crD / 2 : R.z0 + R.d;
  const front = br ? br.z : cr ? cr.z - crD / 2 : bo.z + 4;
  const fy = Math.min(6.6, R.h * 0.5), focus: Vec3 = [bo.x, fy, bo.z - 3.5], dz = clamp((back - bo.z) * 0.5, 6, 21);
  const yw = (bo.yaw || 0) * DEG, fx = Math.sin(yw), fz = Math.cos(yw);
  return {
    floor: { name: VIEW_NAMES.floor, pos: [bo.x + 0.6, 1.75, bo.z + dz], look: focus },
    front: { name: VIEW_NAMES.front, pos: [bo.x - 1.2, 1.7, Math.min(front + 1.3, bo.z + dz)], look: [bo.x, Math.min(5, R.h * 0.5), bo.z - 2] },
    back: { name: VIEW_NAMES.back, pos: [bo.x - 3, 1.85, Math.min(back, R.z0 + R.d - 1) - 1], look: [bo.x, Math.min(5, R.h * 0.45), bo.z - 3] },
    balcony: { name: VIEW_NAMES.balcony, pos: [bo.x, Math.min(9.5, R.h * 0.75), Math.min(R.z0 + R.d - 2, back + 2)], look: [bo.x, Math.min(4, R.h * 0.35), bo.z] },
    booth: { name: VIEW_NAMES.booth, pos: [bo.x + 0.6 - fx * 2.1, bo.y + 2.1, bo.z - fz * 2.1], look: [bo.x + fx * 26, bo.y + 0.8, bo.z + fz * 26] },
    side: { name: VIEW_NAMES.side, pos: [bo.x - Math.min(R.w / 2 - 4, 19), Math.min(4, R.h * 0.6), bo.z + 10.6], look: [bo.x + 2, Math.min(5.5, R.h * 0.6), bo.z - 0.4] },
  };
}

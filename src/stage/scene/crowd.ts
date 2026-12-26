// The crowd: dark silhouettes that bob on the beat and put their hands up as
// the music builds (mockup buildCrowd L925-L940 and crowd L1149-L1161).
// Without them a view from the floor reads as an empty room; the beams need
// bodies in front of them to look like a show.
import * as THREE from 'three';
import type { Stage } from '../types';
import { hashStr } from './draw';

/** The mockup's MAXP. A festival floor at its density is about 1030 people. */
const MAX_PEOPLE = 1200;
/** Someone this close to the camera (squared metres) is hidden, or the view
 *  from the floor would be the inside of a head. */
const HIDE_NEAR_SQ_M = 0.9;
/** People keep this far from a deck or booth, so nobody stands inside one. */
const BLOCK_CLEARANCE_M = 1.2;
/**
 * What people stand clear of. A catwalk runs out into the crowd, so without it
 * here people stood inside the walk; a delay tower's mast stands in the crowd
 * too, and has no size of its own, so the clearance alone keeps its foot clear.
 */
const BLOCK_KINDS: ReadonlySet<string> = new Set(['deck', 'booth', 'riser', 'catwalk', 'tower', 'delaytower']);
const DEG = Math.PI / 180;
const WALL_CLEARANCE_M = 0.4;

interface Person {
  x: number;
  z: number;
  /** Height scale. */
  s: number;
  /** Phase of their bob, in beats. */
  ph: number;
  ry: number;
  /** The energy above which their hands go up. */
  raise: number;
  /** 1 for the ones who jump on the kick at a drop. */
  j: number;
}

export interface Crowd {
  /** Places people again, only if a crowd, deck, booth or the room moved. */
  build(stage: Stage): void;
  /**
   * `energy` 0 to 1 sets how hard they move. `still` holds them in place
   * (reduced motion). `beat` is the show's beat count.
   */
  update(camX: number, camZ: number, energy: number, kick: number, beat: number, still: boolean): void;
  dispose(): void;
}

export function createCrowd(scene: THREE.Scene, mat: THREE.Material): Crowd {
  const inst = (geo: THREE.BufferGeometry, n: number) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
    return m;
  };
  const body = inst(new THREE.CylinderGeometry(0.19, 0.24, 1.2, 7), MAX_PEOPLE);
  const head = inst(new THREE.SphereGeometry(0.13, 8, 6), MAX_PEOPLE);
  const arms = inst(new THREE.BoxGeometry(0.08, 0.7, 0.08), MAX_PEOPLE * 2);
  const people: Person[] = [];
  const dm = new THREE.Object3D();
  let key = '';

  function build(stage: Stage): void {
    const k = JSON.stringify(
      stage.items.filter((i) => i.kind === 'crowd' || BLOCK_KINDS.has(i.kind)).map((i) => [i.id, i.x, i.z, i.w, i.d, i.yaw, i.density]),
    ) + JSON.stringify(stage.room);
    if (k === key) return;
    key = k;
    people.length = 0;
    const r = stage.room, blocks = stage.items.filter((i) => BLOCK_KINDS.has(i.kind));
    for (const c of stage.items) {
      if (c.kind !== 'crowd') continue;
      // Seeded from the crowd's id, so the same stage always has the same people.
      let seed = hashStr(c.id) >>> 0;
      const R = (): number => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const w = c.w ?? 0, d = c.d ?? 0;
      const n = Math.round(w * d * (c.density ?? 0));
      for (let i = 0; i < n && people.length < MAX_PEOPLE; i++) {
        const x = c.x + (R() - 0.5) * w, z = c.z + (R() - 0.5) * d, s = 0.9 + R() * 0.2, ph = R(), ry = R() * 6.28, raise = 0.35 + R() * 0.75, j = R() < 0.35 ? 1 : 0;
        if (Math.abs(x) > r.w / 2 - WALL_CLEARANCE_M || z < r.z0 + WALL_CLEARANCE_M || z > r.z0 + r.d - WALL_CLEARANCE_M) continue;
        // In each block's own frame: a catwalk turned across the floor clears the walk, not the box around it.
        if (blocks.some((b) => {
          const a = b.yaw * DEG, dx = x - b.x, dz = z - b.z;
          return Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) < (b.w ?? 0) / 2 + BLOCK_CLEARANCE_M
            && Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) < (b.d ?? 0) / 2 + BLOCK_CLEARANCE_M;
        })) continue;
        people.push({ x, z, s, ph, ry, raise, j });
      }
    }
    body.count = head.count = people.length;
    arms.count = people.length * 2;
  }

  function update(camX: number, camZ: number, e: number, kk: number, beat: number, still: boolean): void {
    const bt = Math.max(0, beat);
    for (let i = 0; i < people.length; i++) {
      const p = people[i], hide = (p.x - camX) ** 2 + (p.z - camZ) ** 2 < HIDE_NEAR_SQ_M, s = hide ? 1e-4 : p.s;
      // Everyone bobs with the energy; the jumpers also leave the floor on the kick once it is near full.
      const bob = still ? 0 : e * 0.07 * Math.max(0, Math.sin((bt + p.ph) * Math.PI * 2)) + p.j * kk * 0.16 * Math.max(0, e - 0.8) * 5;
      dm.position.set(p.x, 0.95 * p.s + bob, p.z);
      dm.rotation.set(0, p.ry, 0);
      dm.scale.setScalar(s);
      dm.updateMatrix();
      body.setMatrixAt(i, dm.matrix);
      dm.position.y = 1.72 * p.s + bob;
      dm.updateMatrix();
      head.setMatrixAt(i, dm.matrix);
      const up = !hide && e > p.raise, wv = still ? 0 : 0.15 * Math.sin(bt * Math.PI + p.ph * 6);
      for (let k = 0; k < 2; k++) {
        const sd = k ? 1 : -1;
        dm.position.set(p.x + sd * 0.24 * p.s, 1.95 * p.s + bob, p.z);
        dm.rotation.set(0, 0, -sd * (0.32 + wv));
        dm.scale.setScalar(up ? p.s : 1e-4);
        dm.updateMatrix();
        arms.setMatrixAt(i * 2 + k, dm.matrix);
      }
    }
    body.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = arms.instanceMatrix.needsUpdate = true;
  }

  return {
    build,
    update,
    dispose() {
      for (const m of [body, head, arms]) {
        scene.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
    },
  };
}

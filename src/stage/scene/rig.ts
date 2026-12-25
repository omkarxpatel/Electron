// Everything in the room that does not light up: floor, back wall, deck,
// booth with its DJ, barrier, truss, speakers, subs and the fixture bodies.
// The mockup's syncStatic (L885-L924). Rebuilt whole on every setStage; it is
// a few hundred plain meshes over shared geometry and materials, so a rebuild
// costs nothing worth caching and leaks nothing when the old group is dropped.
import * as THREE from 'three';
import type { BeamState, Stage } from '../types';
import { beamWorld, type BeamRay } from '../fixtures';

const DEG = Math.PI / 180;
/** The Safety zone's sheet sits at the height a beam must stay above. */
const AUDIENCE_SAFE_HEIGHT_M = 3;

export interface Rig {
  /** The silhouette material, shared with the crowd so the room reads as one. */
  dark: THREE.MeshBasicMaterial;
  sync(stage: Stage): void;
  setSafety(on: boolean): void;
  dispose(): void;
}

export function createRig(scene: THREE.Scene): Rig {
  const basic = (c: number) => new THREE.MeshBasicMaterial({ color: c });
  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    plane: new THREE.PlaneGeometry(1, 1),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
    djBody: new THREE.CylinderGeometry(0.2, 0.24, 0.85, 8),
    djHead: new THREE.SphereGeometry(0.13, 10, 8),
  };
  const MAT = {
    floor: basic(0x07080b), wall: basic(0x06070a), deck: basic(0x0e1117), truss: basic(0x0b0d11),
    booth: basic(0x0b0d12), dark: basic(0x030405), spk: basic(0x0c0e12), barrier: basic(0x161a21),
    body: basic(0x14171c), glow: basic(0x1d3a46),
    zone: new THREE.MeshBasicMaterial({ color: 0xff2a44, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  };
  let group: THREE.Group | null = null;
  const zones: THREE.Mesh[] = [];
  let safety = false;
  // Where unit k of a row hangs is beamWorld's origin, so a body sits exactly
  // where its light leaves; the beam itself is not used.
  const still: BeamState = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };
  const ray: BeamRay = { origin: [0, 0, 0], dir: [0, 0, 0] };

  function sync(stage: Stage): void {
    if (group) scene.remove(group);
    const top = (group = new THREE.Group());
    scene.add(top);
    zones.length = 0;
    const r = stage.room;
    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, par?: THREE.Object3D) => {
      const m = new THREE.Mesh(geo, mat);
      (par ?? top).add(m);
      return m;
    };
    const box = (par: THREE.Object3D, x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: THREE.Material, rx?: number) => {
      const m = mesh(GEO.box, mat, par);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      if (rx) m.rotation.x = rx;
      return m;
    };
    const grp = (x: number, y: number, z: number, yaw: number) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = (yaw || 0) * DEG;
      top.add(g);
      return g;
    };
    const fl = mesh(GEO.plane, MAT.floor);
    fl.rotation.x = -Math.PI / 2;
    fl.position.set(0, 0, r.z0 + r.d / 2);
    fl.scale.set(r.w + 30, r.d + 30, 1);
    const wl = mesh(GEO.plane, MAT.wall);
    wl.position.set(0, r.h / 2, r.z0);
    wl.scale.set(r.w + 30, r.h, 1);

    for (const it of stage.items) {
      const w = it.w ?? 0, d = it.d ?? 0, h = it.h ?? 0;
      switch (it.kind) {
        case 'deck':
          box(top, it.x, h / 2, it.z, w, h, d, MAT.deck);
          break;
        case 'booth': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, h / 2, 0, w, h, d, MAT.booth);
          // The mixer's glow on the booth top, and the DJ standing behind it.
          const gl = mesh(GEO.plane, MAT.glow, q);
          gl.rotation.x = -Math.PI / 2;
          gl.position.set(Math.min(0.55, w / 2 - 0.3), h + 0.02, -0.1);
          gl.scale.set(0.5, 0.3, 1);
          const bz = -d / 2 - 0.1;
          mesh(GEO.djBody, MAT.dark, q).position.set(0, 1.22, bz);
          mesh(GEO.djHead, MAT.dark, q).position.set(0, 1.82, bz);
          for (const s of [-1, 1]) box(q, s * 0.26, 1.3, bz + 0.23, 0.08, 0.55, 0.08, MAT.dark, 0.9);
          break;
        }
        case 'barrier': {
          const q = grp(it.x, 0, it.z, it.yaw);
          box(q, 0, 0.55, 0, w, 1.1, 0.12, MAT.barrier);
          break;
        }
        case 'truss': {
          const q = grp(it.x, 0, it.z, it.yaw);
          box(q, 0, it.y, 0, w, 0.3, 0.3, MAT.truss);
          if (it.legs) for (const s of [-1, 1]) box(q, (s * w) / 2, it.y / 2, 0, 0.3, it.y, 0.3, MAT.truss);
          break;
        }
        case 'speaker': {
          // A line array hangs as a curve: each box tilts a little more than the one above.
          const q = grp(it.x, it.y, it.z, it.yaw), n = Math.max(1, (it.count ?? 0) | 0);
          box(q, 0, 0.08, 0, 1.1, 0.08, 0.5, MAT.truss);
          let yy = 0, zz = 0;
          for (let k = 0; k < n; k++) {
            const a = ((it.tilt || 0) * DEG * k) / Math.max(1, n - 1);
            yy -= 0.44 * Math.cos(a);
            zz += 0.22 * Math.sin(a);
            box(q, 0, yy + 0.2, zz, 0.95, 0.4, 0.6, MAT.spk, a);
          }
          break;
        }
        case 'sub': {
          const q = grp(it.x, 0, it.z, it.yaw), n = Math.max(1, (it.count ?? 0) | 0);
          for (let k = 0; k < n; k++) box(q, (k - (n - 1) / 2) * (it.gap ?? 0), 0.375, 0, 1.1, 0.75, 0.9, MAT.spk);
          break;
        }
        case 'laser': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, 0.16, -0.1, 0.34, 0.24, 0.44, MAT.body);
          break;
        }
        case 'heads': case 'strobe': case 'blinder': case 'co2': case 'flame': case 'spark': {
          const n = Math.max(1, (it.count ?? 0) | 0);
          for (let k = 0; k < n; k++) {
            beamWorld(it, k, still, ray);
            const q = grp(ray.origin[0], it.y, ray.origin[2], it.yaw);
            if (it.kind === 'heads') box(q, 0, 0.22, 0, 0.3, 0.36, 0.3, MAT.body);
            else if (it.kind === 'strobe') box(q, 0, 0, -0.06, 0.62, 0.18, 0.1, MAT.body);
            else if (it.kind === 'blinder') box(q, 0, 0, -0.09, 0.5, 0.26, 0.14, MAT.body);
            else if (it.kind === 'co2') {
              const m = mesh(GEO.cyl, MAT.body, q);
              m.position.set(0, 0.25, 0);
              m.scale.set(0.12, 0.5, 0.12);
            } else if (it.kind === 'flame') box(q, 0, 0.2, 0, 0.36, 0.4, 0.36, MAT.body);
            else box(q, 0, 0.12, 0, 0.3, 0.24, 0.3, MAT.body);
          }
          break;
        }
        case 'crowd': {
          const z = mesh(GEO.plane, MAT.zone);
          z.rotation.x = -Math.PI / 2;
          z.position.set(it.x, AUDIENCE_SAFE_HEIGHT_M, it.z);
          z.scale.set(w, d, 1);
          z.visible = safety;
          zones.push(z);
          break;
        }
      }
    }
  }

  return {
    dark: MAT.dark,
    sync,
    setSafety(on: boolean) {
      if (on === safety) return;
      safety = on;
      for (const z of zones) z.visible = on;
    },
    dispose() {
      if (group) scene.remove(group);
      group = null;
      for (const g of Object.values(GEO)) g.dispose();
      for (const m of Object.values(MAT)) m.dispose();
    },
  };
}

// Everything in the room that does not light up: floor, back wall, deck,
// booth with its DJ, barrier, truss, risers, catwalks, towers, speakers, subs,
// front fills, delay towers and the fixture bodies.
// The mockup's syncStatic (L885-L924). Rebuilt whole on every setStage; it is
// a few hundred plain meshes over shared geometry and materials, so a rebuild
// costs nothing worth caching and leaks nothing when the old group is dropped.
import * as THREE from 'three';
import type { BeamState, Stage } from '../types';
import { beamWorld, followTarget, mirrorSpotWorld, type BeamRay, type Vec3 } from '../fixtures';

const DEG = Math.PI / 180;
/** The Safety zone's sheet sits at the height a beam must stay above. */
const AUDIENCE_SAFE_HEIGHT_M = 3;
/** A scaffold tower's legs, its rails and the deck on top. */
const TOWER_LEG_M = 0.15;
const TOWER_RAIL_M = 0.08;
const TOWER_DECK_M = 0.2;
/** A front fill's box, low and wide so it sits in the deck lip under the sightline. */
const FILL_W_M = 0.6;
const FILL_H_M = 0.3;
const FILL_D_M = 0.4;
/** A delay tower's one box, the size of a line array's, on a square mast with a foot. */
const DELAY_BOX_H_M = 0.8;
const DELAY_MAST_M = 0.2;
const DELAY_FOOT_M = 1.4;

export interface Rig {
  /** The silhouette material, shared with the crowd so the room reads as one. */
  dark: THREE.MeshBasicMaterial;
  /**
   * The first booth's DJ: a silhouette until a followspot lights the side of
   * them facing it (`uLight`, `uDir`, set by specials.ts each frame). The
   * followspot's target is that DJ (fixtures.followTarget), so only they light.
   */
  dj: THREE.ShaderMaterial;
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
  const dark = new THREE.Color(0x030405);
  const dj = new THREE.ShaderMaterial({
    fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uBase: { value: new THREE.Vector3(dark.r, dark.g, dark.b) }, uLight: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3(0, 0, 1) } },
    vertexShader: `#include <fog_pars_vertex>
varying vec3 vN;
void main(){vN=normalize(mat3(modelMatrix)*normal);vec4 mvPosition=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `uniform vec3 uBase;uniform vec3 uLight;uniform vec3 uDir;
#include <fog_pars_fragment>
varying vec3 vN;
void main(){gl_FragColor=vec4(uBase+uLight*max(dot(normalize(vN),uDir),0.0),1.0);
#include <fog_fragment>
}`,
  });
  let group: THREE.Group | null = null;
  const zones: THREE.Mesh[] = [];
  let safety = false;
  // Where unit k of a row hangs is beamWorld's origin, so a body sits exactly
  // where its light leaves; the beam itself is not used.
  const still: BeamState = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };
  const ray: BeamRay = { origin: [0, 0, 0], dir: [0, 0, 0] };
  const UP = new THREE.Vector3(0, 1, 0), aim = new THREE.Vector3(), tgt: Vec3 = [0, 0, 0];

  function sync(stage: Stage): void {
    if (group) scene.remove(group);
    let djDone = false;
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
    /** A can of radius rad and length len whose lens is at (x, y, z), pointing along d: it sits behind its light. */
    const can = (x: number, y: number, z: number, d: Readonly<Vec3>, rad: number, len: number) => {
      const m = mesh(GEO.cyl, MAT.body);
      aim.set(d[0], d[1], d[2]).normalize();
      m.quaternion.setFromUnitVectors(UP, aim);
      m.position.set(x - aim.x * len / 2, y - aim.y * len / 2, z - aim.z * len / 2);
      m.scale.set(rad, len, rad);
    };
    /** A thin pipe from (x, y, z) up to the ceiling, which is what a light out in the room hangs from. */
    const drop = (x: number, y: number, z: number) => {
      const len = r.h - y;
      if (len <= 0) return;
      const m = mesh(GEO.cyl, MAT.truss);
      m.position.set(x, y + len / 2, z);
      m.scale.set(0.025, len, 0.025);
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
        // Decking, as the stage deck is, but turned with the piece: a catwalk runs out into the crowd at any angle.
        case 'riser':
        case 'catwalk': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, h / 2, 0, w, h, d, MAT.deck);
          break;
        }
        case 'tower': {
          // A scaffold tower: a leg at each corner, a ring of rails halfway up and a deck on top.
          const q = grp(it.x, it.y, it.z, it.yaw), lx = (w - TOWER_LEG_M) / 2, lz = (d - TOWER_LEG_M) / 2;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(q, sx * lx, h / 2, sz * lz, TOWER_LEG_M, h, TOWER_LEG_M, MAT.truss);
          for (const s of [-1, 1]) {
            box(q, 0, h / 2, s * lz, w, TOWER_RAIL_M, TOWER_RAIL_M, MAT.truss);
            box(q, s * lx, h / 2, 0, TOWER_RAIL_M, TOWER_RAIL_M, d, MAT.truss);
          }
          box(q, 0, h - TOWER_DECK_M / 2, 0, w, TOWER_DECK_M, d, MAT.deck);
          break;
        }
        case 'booth': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, h / 2, 0, w, h, d, MAT.booth);
          // The mixer's glow on the booth top, and the DJ standing behind it.
          const gl = mesh(GEO.plane, MAT.glow, q);
          gl.rotation.x = -Math.PI / 2;
          gl.position.set(Math.min(0.55, w / 2 - 0.3), h + 0.02, -0.1);
          gl.scale.set(0.5, 0.3, 1);
          const bz = -d / 2 - 0.1, who = djDone ? MAT.dark : dj;
          djDone = true;
          mesh(GEO.djBody, who, q).position.set(0, 1.22, bz);
          mesh(GEO.djHead, who, q).position.set(0, 1.82, bz);
          for (const s of [-1, 1]) box(q, s * 0.26, 1.3, bz + 0.23, 0.08, 0.55, 0.08, who, 0.9);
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
        // Each box is centred where the acoustic model hears it from, and its
        // Aim tips it, so a fill aimed into the front rows is seen to be.
        case 'frontfill': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, 0, 0, FILL_W_M, FILL_H_M, FILL_D_M, MAT.spk, -(it.aim ?? 0) * DEG);
          break;
        }
        case 'delaytower': {
          // A tower set lower than its own box is the box alone: a mast of negative height would draw inside out.
          const mast = it.y - DELAY_BOX_H_M / 2;
          if (mast > 0) {
            box(top, it.x, mast / 2, it.z, DELAY_MAST_M, mast, DELAY_MAST_M, MAT.truss);
            box(top, it.x, 0.05, it.z, DELAY_FOOT_M, 0.1, DELAY_FOOT_M, MAT.truss);
          }
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, 0, 0, 0.95, DELAY_BOX_H_M, 0.6, MAT.spk, -(it.aim ?? 0) * DEG);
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
        // The ball itself turns, so specials.ts draws it; here is what it and its pin spots hang from.
        case 'mirrorball': {
          const crown = it.y + w / 2;
          drop(it.x, crown + 0.16, it.z);
          box(top, it.x, crown + 0.08, it.z, 0.18, 0.16, 0.18, MAT.body);
          for (let k = 0; k < Math.max(1, (it.count ?? 0) | 0); k++) {
            mirrorSpotWorld(it, k, ray);
            can(ray.origin[0], ray.origin[1], ray.origin[2], ray.dir, 0.07, 0.24);
            drop(ray.origin[0], ray.origin[1] + 0.1, ray.origin[2]);
          }
          break;
        }
        case 'pixelbar': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, 0, 0, w, 0.11, 0.09, MAT.body);
          break;
        }
        case 'par': {
          // Each can points where its light goes: the item's tilt, straight ahead.
          still.tilt = it.tilt ?? 0;
          for (let k = 0; k < Math.max(1, (it.count ?? 0) | 0); k++) {
            beamWorld(it, k, still, ray);
            can(ray.origin[0], ray.origin[1], ray.origin[2], ray.dir, 0.14, 0.3);
          }
          still.tilt = 0;
          break;
        }
        case 'followspot': {
          // On a platform at the back of the room, its barrel pointing at the DJ the frame aims it at.
          followTarget(stage, tgt);
          ray.dir[0] = tgt[0] - it.x; ray.dir[1] = tgt[1] - it.y; ray.dir[2] = tgt[2] - it.z;
          can(it.x, it.y, it.z, ray.dir, 0.17, 1.2);
          box(top, it.x, it.y - 0.75, it.z, 1.2, 0.1, 1.2, MAT.truss);
          if (it.y > 0.8) box(top, it.x, (it.y - 0.8) / 2, it.z, 0.12, it.y - 0.8, 0.12, MAT.truss);
          break;
        }
        case 'confetti': {
          const n = Math.max(1, (it.count ?? 0) | 0);
          for (let k = 0; k < n; k++) {
            beamWorld(it, k, still, ray);
            const q = grp(ray.origin[0], it.y, ray.origin[2], it.yaw);
            box(q, 0, 0.05, 0, 0.36, 0.1, 0.36, MAT.body);
            const m = mesh(GEO.cyl, MAT.body, q);
            m.position.set(0, 0.38, 0);
            m.scale.set(0.11, 0.6, 0.11);
          }
          break;
        }
        case 'lowfog': {
          const q = grp(it.x, it.y, it.z, it.yaw);
          box(q, 0, 0.17, 0, 0.7, 0.34, 0.42, MAT.body);
          box(q, 0, 0.12, 0.26, 0.18, 0.1, 0.12, MAT.body);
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
    dj,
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
      dj.dispose();
    },
  };
}

// The venue builder's six kinds, drawn from the fixture frame as draw.ts draws
// the mockup's: a mirror ball, pixel bars, PAR washes, a followspot, confetti
// and low fog. Each is drawn from its FixtureState and its item's geometry,
// never from lanes or features, so a DMX output reading the same frame shows
// the same show (spec D10).
//
// Nothing here allocates per frame. Meshes that follow the stage (a ball per
// mirror ball, three fog layers per fog machine) are built in `sync`, which
// runs only when the stage changes; everything else is a fixed-capacity
// instanced mesh or point cloud, as beams.ts's layers are, written in place.
//
// Two things outlive the frame, because the frame cannot carry them:
// - Paper stays in the air long after a confetti shot leaves the frame's
//   2.2 s shot window, so each cannon keeps when its last two shots left and
//   places the paper analytically from that, as CO2 is placed from `ageS`.
// - Fog hangs: its density follows the machine's output a second or two
//   late, as a real one does, so a cue ending does not snap it out of the air.
//
// Solo and mute hide a fixture's light in the preview only. Each kind here
// skips a hidden id's light itself rather than not being called, because
// three of them keep something past the frame: a mirror ball still hangs and
// turns, and paper and fog keep being tracked, so unhiding one shows the show
// as it is now, not as it was when it was hidden.
import * as THREE from 'three';
import type { BeamState, FixtureState, Rgb, Room, Stage, StageItem } from '../types';
import { PIXELS_PER_BAR, beamWorld, followTarget, mirrorSpotWorld, rayLength, type BeamRay, type Vec3 } from '../fixtures';
import { finish, putBeam, type BeamLayer } from './beams';
import { hashStr, rand01 } from './draw';

type MirrorState = Extract<FixtureState, { kind: 'mirrorball' }>;
type PixelBarState = Extract<FixtureState, { kind: 'pixelbar' }>;
type ParState = Extract<FixtureState, { kind: 'par' }>;
type FollowState = Extract<FixtureState, { kind: 'followspot' }>;
type ConfettiState = Extract<FixtureState, { kind: 'confetti' }>;
type FogState = Extract<FixtureState, { kind: 'lowfog' }>;

/** What the painter lends: its haze-lit beam layers and flares, so these sit in the same haze as the rest of the rig. */
export interface Emit {
  /** The light in the haze so far this frame, linear RGB. */
  readonly hz: number[];
  /** A cone along unit d for L m, R m wide at its end: the moving heads' wash. */
  cone(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, R: number, r: number, g: number, b: number, I: number): void;
  /** A thin ray in the haze, a laser's look without its hit dot or Safety count. */
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, r: number, g: number, b: number, I: number): void;
  flare(x: number, y: number, z: number, r: number, g: number, b: number, I: number): void;
}

export interface Specials {
  /** Builds the per-item meshes and slots. Only on a stage change. */
  sync(stage: Stage): void;
  /** `hidden` is the ids solo and mute hide in the preview. */
  begin(room: Room, tS: number, hidden: ReadonlySet<string>): void;
  mirrorball(it: StageItem, s: MirrorState, E: Emit): void;
  pixelbar(it: StageItem, s: PixelBarState, E: Emit): void;
  par(it: StageItem, s: ParState, E: Emit): void;
  followspot(it: StageItem, s: FollowState, stage: Stage, E: Emit): void;
  confetti(it: StageItem, s: ConfettiState): void;
  lowfog(it: StageItem, s: FogState): void;
  /** `hz` is the frame's finished haze light: it lights the paper, the fog and the ball's facets. */
  end(hz: readonly number[]): void;
  dispose(): void;
}

// ── Constants ─────────
const DEG = Math.PI / 180;
// Capacities, as beams.ts's: past one a light is not drawn. A stage holds at most 200 items.
const MAX_DOTS = 6000;
const MAX_POOLS = 600;
const MAX_PIXELS = 200 * PIXELS_PER_BAR;
const MAX_PAPER = 8000;
/** FIELDS caps a mirror ball's pin spots at 4, and the ball's shader takes that many. */
const MAX_PIN_SPOTS = 4;
/** Latitude rings of mirror tiles. The shader and the reflected dots share them, so each dot is a tile you can see. */
const BALL_RINGS = 22;
const DOT_SIZE_M = 0.13;
const DOT_GAIN = 0.8;
/** A tile turned this far from a pin spot catches too little of it to throw a dot. */
const DOT_MIN_NDL = 0.08;
/** One reflected ray in this many is drawn in the haze; all of them is a solid web. */
const SPOKE_EVERY = 6;
const SPOKE_GAIN = 0.035;
const PIN_BEAM_GAIN = 0.22;
const PAR_BEAM_GAIN = 0.45;
const PAR_POOL_GAIN = 0.32;
/** Followspots past this many are not drawn, as beams.ts's capacities. */
const MAX_SHAFTS = 32;
const FOLLOW_BEAM_GAIN = 0.35;
const FOLLOW_DJ_GAIN = 0.9;
const FOLLOW_HALO_GAIN = 0.18;
const FOLLOW_WALL_GAIN = 0.2;
/** The DJ's halo sits this far behind them along the beam, so they stand in it as a silhouette. */
const FOLLOW_HALO_BEHIND_M = 0.4;
const POOL_LIFT_M = 0.03;
/** A beam grazing a surface spreads its pool along it; past this the pool is a smear, not a pool. */
const POOL_MAX_STRETCH = 4;
const PIXEL_GAIN = 1.5;
const PIXEL_GLOW = 0.3;
const PIXEL_FILL = 0.82;
const PIXEL_MAX_M = 0.14;
/** Pixels sit this far in front of the bar's housing (rig.ts), so they are not buried in it. */
const PIXEL_FRONT_M = 0.06;
/** How much of the haze's light reaches the paper, the fog and the ball: the square root of hz keeps a festival from saturating it. */
const LIGHT_PER_SQRT_HZ = 0.075;
const PAPER_PER_SHOT = 220;
const PAPER_EMIT_S = 0.35;
const PAPER_RISE_TAU_S = 0.22;
/** Paper falls from its throw height in about this long, as real paper flutters down in 7 to 11 s. */
const PAPER_FALL_S = 9;
const PAPER_LIFE_S = 14;
/** Two shots closer than this are the same one, seen again. */
const SAME_SHOT_S = 0.2;
const PAPER_SPREAD_RAD = 2.2;
const PAPER_DRIFT_MPS = 0.08;
const PAPER_W_M = 0.1;
const PAPER_H_M = 0.065;
const PAPER_FLOOR_M = 0.02;
/** Paper with no show light on it: a room is never quite black, and a shot fired in the dark still reads as paper. */
const PAPER_AMBIENT = 0.12;
const PAPER_COLORS = [1, 0.35, 0.6, 1, 0.8, 0.25, 0.3, 0.85, 1, 1, 1, 1, 0.6, 1, 0.35, 0.7, 0.45, 1];
/** Fog grid cell, so it can follow the deck and pour over its edge. */
const FOG_CELL_M = 0.5;
const FOG_LAYER_Y_M = [0.04, 0.22, 0.45];
const FOG_LAYER_AMT = [1, 0.6, 0.3];
const FOG_RISE_S = 0.8;
const FOG_FALL_S = 2.2;
/** Unlit, low fog is still faintly there, so Blackout (which leaves the machine running) does not read as fog off. */
const FOG_BASE: readonly [number, number, number] = [0.045, 0.05, 0.065];
const FOG_LIT_GAIN = 0.4;
const NOISE_PX = 128;
/** A fog sheet seen edge on is lit at most this many times over: the path through a real layer is long, not endless. */
const FOG_MAX_PATH = 6;

// ── Shaders ─────────
// The ball's mirror tiles are worked out per fragment from its normal, so it
// can turn by a uniform and catch each pin spot in the facets that face it.
const BALL_VS = `varying vec3 vN;varying vec3 vW;
void main(){vN=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.0);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const BALL_FS = `uniform float uRot;uniform vec3 uDir[${MAX_PIN_SPOTS}];uniform vec3 uCol[${MAX_PIN_SPOTS}];uniform vec3 uBase;
varying vec3 vN;varying vec3 vW;
const float PI=3.14159265;const float RINGS=${BALL_RINGS}.0;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
vec3 rotY(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);}
void main(){
 vec3 n=rotY(normalize(vN),-uRot);
 float la=(asin(clamp(n.y,-1.0,1.0))/PI+0.5)*RINGS,ring=floor(la);
 float lc=((ring+0.5)/RINGS-0.5)*PI,per=max(3.0,floor(2.0*RINGS*cos(lc)));
 float lo=(atan(n.x,n.z)/(2.0*PI)+0.5)*per,cell=floor(lo),oc=((cell+0.5)/per-0.5)*2.0*PI;
 float fy=fract(la),fx=fract(lo),grout=smoothstep(0.03,0.14,min(min(fy,1.0-fy),min(fx,1.0-fx)));
 float h=hash(vec2(ring,cell));
 vec3 tn=normalize(vec3(cos(lc)*sin(oc),sin(lc),cos(lc)*cos(oc))+0.05*(vec3(hash(vec2(cell,ring+7.0)),hash(vec2(ring+3.0,cell)),h)-0.5));
 vec3 N=rotY(tn,uRot),R=reflect(-normalize(cameraPosition-vW),N),col=uBase*(0.4+0.6*h);
 for(int i=0;i<${MAX_PIN_SPOTS};i++){float d=max(dot(R,uDir[i]),0.0);col+=uCol[i]*(pow(d,300.0)*5.0+pow(d,10.0)*0.12+max(dot(N,uDir[i]),0.0)*0.1);}
 gl_FragColor=vec4(col*grout,1.0);
}`;
// Two scrolls of one tiling noise make the fog roll; it thins to nothing 2 m
// in from its edges. Each layer is a thin sheet, so it is brighter the flatter
// it is seen, as the path through a real layer of fog is longer: without that,
// fog seen from the floor, nearly edge on, was a faint smear nobody could see.
// A followspot's shaft fades out along its last half instead of ending in a
// rim. Drawn as the heads' wash cone, its open mouth by the DJ was a bright
// disc over the whole view from the booth and from the front, which both
// look down the beam; a real shaft thins out into the light on the person.
const SHAFT_VS = `attribute vec3 aCol;
varying vec3 vCol;varying float vF;varying float vT;varying float vNear;
void main(){
 vec4 mv=modelViewMatrix*instanceMatrix*vec4(position,1.0);
 vec3 n=normalize(normalMatrix*(mat3(instanceMatrix)*vec3(normal.x,0.0,normal.z)));
 vec3 axis=normalize(mat3(modelViewMatrix)*instanceMatrix[1].xyz);
 vec3 v=normalize(-mv.xyz),vp=v-axis*dot(v,axis);
 vF=abs(dot(n,vp/max(length(vp),1e-4)));
 vT=position.y;
 vNear=smoothstep(0.3,2.5,-mv.z);
 vCol=aCol;
 gl_Position=projectionMatrix*mv;
}`;
const SHAFT_FS = `varying vec3 vCol;varying float vF;varying float vT;varying float vNear;
void main(){gl_FragColor=vec4(vCol*(pow(vF,1.8)*(1.0-smoothstep(0.4,1.0,vT))*vNear),1.0);}`;

const FOG_VS = `varying vec2 vUv;varying vec3 vW;void main(){vUv=uv;vec4 w=modelMatrix*vec4(position,1.0);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const FOG_FS = `uniform sampler2D uNoise;uniform float uTime;uniform float uAmt;uniform vec3 uCol;uniform vec2 uSize;uniform float uSeed;
varying vec2 vUv;varying vec3 vW;
void main(){
 vec2 p=vUv*uSize/7.0;
 float a=texture2D(uNoise,p+vec2(uTime*0.035+uSeed,uTime*0.011)).r,b=texture2D(uNoise,p*2.1+vec2(-uTime*0.024,uTime*0.03-uSeed)).r;
 vec2 e=min(vUv,1.0-vUv)*uSize;
 float path=min(${FOG_MAX_PATH}.0,1.0/max(abs(normalize(cameraPosition-vW).y),0.01));
 gl_FragColor=vec4(uCol*(uAmt*path*smoothstep(0.25,0.95,a*0.6+b*0.5)*smoothstep(0.0,2.2,min(e.x,e.y))),1.0);
}`;

// ── Textures ─────────
function disc(soft: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!, g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  // A PAR's pool fades out; a followspot's has the hard edge its iris gives it.
  g.addColorStop(soft ? 0.45 : 0.8, soft ? 'rgba(255,255,255,.6)' : 'rgba(255,255,255,.9)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Tiling value noise, three octaves, made once. */
function noiseTexture(): THREE.DataTexture {
  const N = NOISE_PX, data = new Uint8Array(N * N * 4);
  const at = (x: number, y: number, g: number): number => rand01((((x % g) + g) % g) * 7919 + (((y % g) + g) % g) * 104729 + g * 31);
  const ease = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let v = 0, amp = 0.55, sum = 0;
      for (let g = 4; g <= 16; g *= 2) {
        const fx = (x / N) * g, fy = (y / N) * g, ix = Math.floor(fx), iy = Math.floor(fy), tx = ease(fx - ix), ty = ease(fy - iy);
        const a = at(ix, iy, g), b = at(ix + 1, iy, g), c = at(ix, iy + 1, g), d = at(ix + 1, iy + 1, g);
        v += amp * (a + (b - a) * tx + (c + (d - c) * tx - a - (b - a) * tx) * ty);
        sum += amp;
        amp *= 0.5;
      }
      const k = (y * N + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = Math.round((v / sum) * 255);
      data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ── Layers ─────────
interface Quads {
  mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  mat: Float32Array;
  col: Float32Array;
  max: number;
}
// One range object per attribute, reused: three's addUpdateRange makes a new one every call.
const ranges = new WeakMap<THREE.BufferAttribute, { start: number; count: number }>();
function upload(a: THREE.BufferAttribute, count: number): void {
  let r = ranges.get(a);
  if (!r) ranges.set(a, (r = { start: 0, count: 0 }));
  r.count = count;
  a.updateRanges.length = 0;
  a.updateRanges.push(r);
  a.needsUpdate = true;
}

/** Writes quad `i`: the plane's x along u, its y along v, facing n, centred at p. */
function putQuad(m: Float32Array, i: number, px: number, py: number, pz: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number, nx: number, ny: number, nz: number): void {
  const o = i * 16;
  m[o] = ux; m[o + 1] = uy; m[o + 2] = uz; m[o + 3] = 0;
  m[o + 4] = vx; m[o + 5] = vy; m[o + 6] = vz; m[o + 7] = 0;
  m[o + 8] = nx; m[o + 9] = ny; m[o + 10] = nz; m[o + 11] = 0;
  m[o + 12] = px; m[o + 13] = py; m[o + 14] = pz; m[o + 15] = 1;
}

interface Ball { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; drawn: boolean }
interface Fog { geo: THREE.BufferGeometry; layers: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]; amt: number; target: number; w: number; d: number; drawn: boolean; hidden: boolean }

/** `dj` is rig.ts's material for the DJ a followspot aims at: it lights them from the spot's side. */
export function createSpecials(scene: THREE.Scene, dj: THREE.ShaderMaterial): Specials {
  const plane = new THREE.PlaneGeometry(2, 2), quad1 = new THREE.PlaneGeometry(1, 1);
  const sphere = new THREE.SphereGeometry(1, 48, 32);
  const soft = disc(true), hard = disc(false), noise = noiseTexture();
  const quads = (geo: THREE.PlaneGeometry, max: number, mp: THREE.MeshBasicMaterialParameters): Quads => {
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, ...mp }), max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, mat: mesh.instanceMatrix.array as Float32Array, col: mesh.instanceColor.array as Float32Array, max };
  };
  const glow: THREE.MeshBasicMaterialParameters = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false };
  // Front side only: a pool is light on a surface, seen from the room. From
  // behind the DJ, their halo drawn double-sided was a grey disc over the view.
  const softPools = quads(plane, MAX_POOLS, { ...glow, map: soft, side: THREE.FrontSide });
  const hardPools = quads(plane, MAX_POOLS, { ...glow, map: hard, side: THREE.FrontSide });
  const pixels = quads(quad1, MAX_PIXELS, glow);
  // Paper is opaque and lit by the show through the material's colour, set once a frame in `end`.
  const paper = quads(quad1, MAX_PAPER, {});
  const points = (max: number, size: number, map: THREE.Texture) => {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(max * 3), col = new Float32Array(max * 3);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    const obj = new THREE.Points(g, new THREE.PointsMaterial({ size, map, vertexColors: true, ...glow, sizeAttenuation: true }));
    obj.frustumCulled = false;
    obj.visible = false;
    scene.add(obj);
    return { obj, pos, col, max };
  };
  const shaftGeo = new THREE.CylinderGeometry(1, 0.05, 1, 24, 1, true).translate(0, 0.5, 0);
  const shaftCol = new Float32Array(MAX_SHAFTS * 3);
  shaftGeo.setAttribute('aCol', new THREE.InstancedBufferAttribute(shaftCol, 3).setUsage(THREE.DynamicDrawUsage));
  const shaftMesh = new THREE.InstancedMesh(shaftGeo, new THREE.ShaderMaterial({
    vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }), MAX_SHAFTS);
  shaftMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shaftMesh.frustumCulled = false;
  shaftMesh.count = 0;
  scene.add(shaftMesh);
  const shafts: BeamLayer = { mesh: shaftMesh, mat: shaftMesh.instanceMatrix.array as Float32Array, col: shaftCol, max: MAX_SHAFTS };
  const dots = points(MAX_DOTS, DOT_SIZE_M, hard);
  const pixGlow = points(MAX_PIXELS, 0.55, soft);
  const ballMat = new THREE.ShaderMaterial({
    vertexShader: BALL_VS, fragmentShader: BALL_FS,
    uniforms: {
      uRot: { value: 0 }, uBase: { value: new THREE.Vector3() },
      uDir: { value: Array.from({ length: MAX_PIN_SPOTS }, () => new THREE.Vector3(0, 1, 0)) },
      uCol: { value: Array.from({ length: MAX_PIN_SPOTS }, () => new THREE.Vector3()) },
    },
  });
  const fogMat = new THREE.ShaderMaterial({
    vertexShader: FOG_VS, fragmentShader: FOG_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uNoise: { value: noise }, uTime: { value: 0 }, uAmt: { value: 0 }, uCol: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector2(1, 1) }, uSeed: { value: 0 } },
  });

  // The ring tiles the ball's shader draws, as unit normals in the ball's own frame.
  const tl: number[] = [];
  for (let ring = 0; ring < BALL_RINGS; ring++) {
    const lat = ((ring + 0.5) / BALL_RINGS - 0.5) * Math.PI, per = Math.max(3, Math.floor(2 * BALL_RINGS * Math.cos(lat)));
    for (let c = 0; c < per; c++) {
      const lon = ((c + 0.5) / per - 0.5) * 2 * Math.PI;
      tl.push(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
    }
  }
  const TILES = new Float32Array(tl);

  const balls = new Map<string, Ball>(), fogs = new Map<string, Fog>();
  // The same, as arrays for the frame to walk: a Map's values() is a new iterator every call.
  const ballList: Ball[] = [], fogList: Fog[] = [];
  const pixBase = new Map<string, number>(), paperBase = new Map<string, number>();
  let pixDrawn = new Uint8Array(0), shots = new Float64Array(0), gens = new Float64Array(0), gen = 0;
  let room: Room = { w: 0, d: 0, h: 0, z0: 0 }, tS = 0, lastS = NaN, hidden: ReadonlySet<string> = new Set();
  let nDot = 0, nSoft = 0, nHard = 0, nGlow = 0, nPaper = 0, nPix = 0, nShaft = 0;
  const ray: BeamRay = { origin: [0, 0, 0], dir: [0, 0, 0] };
  const at: Vec3 = [0, 0, 0], nrm: Vec3 = [0, 0, 0];
  const still: BeamState = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };
  const light = [0, 0, 0], djLight = [0, 0, 0], djDir = [0, 0, 0];

  // ── Stage ─────────
  function sync(stage: Stage): void {
    for (const b of balls.values()) { scene.remove(b.mesh); b.mesh.material.dispose(); }
    balls.clear();
    const oldFog = new Map(fogs);
    for (const f of fogs.values()) { for (const m of f.layers) { scene.remove(m); m.material.dispose(); } f.geo.dispose(); }
    fogs.clear();
    const oldPaper = new Map(paperBase), oldShots = shots, oldGens = gens;
    pixBase.clear();
    paperBase.clear();
    let bars = 0, units = 0;
    const decks = stage.items.filter((i) => i.kind === 'deck'), r = stage.room;
    for (const it of stage.items) {
      if (it.kind === 'mirrorball') {
        const mesh = new THREE.Mesh(sphere, ballMat.clone());
        mesh.position.set(it.x, it.y, it.z);
        mesh.scale.setScalar(Math.max(0.05, (it.w ?? 0) / 2));
        mesh.visible = false;
        scene.add(mesh);
        balls.set(it.id, { mesh, drawn: false });
      } else if (it.kind === 'lowfog') {
        const was = oldFog.get(it.id), w = it.w ?? 0, d = it.d ?? 0;
        const geo = fogGeometry(it, decks, r), layers = FOG_LAYER_Y_M.map((y, k) => {
          const m = new THREE.Mesh(geo, fogMat.clone());
          m.position.y = y;
          m.material.uniforms.uSize.value.set(w, d);
          m.material.uniforms.uSeed.value = (hashStr(it.id) & 1023) / 97 + k * 0.37;
          m.visible = false;
          scene.add(m);
          return m;
        });
        fogs.set(it.id, { geo, layers, amt: was?.amt ?? 0, target: 0, w, d, drawn: false, hidden: false });
      } else if (it.kind === 'pixelbar' && (bars + 1) * PIXELS_PER_BAR <= MAX_PIXELS) {
        pixBase.set(it.id, bars * PIXELS_PER_BAR);
        // Where each pixel hangs never changes with the show, so it is written here, once.
        const w = it.w ?? 0, pitch = w / PIXELS_PER_BAR, side = Math.min(pitch * PIXEL_FILL, PIXEL_MAX_M);
        const yaw = it.yaw * DEG, rx = Math.cos(yaw), rz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
        for (let i = 0; i < PIXELS_PER_BAR; i++) {
          const o = (i - (PIXELS_PER_BAR - 1) / 2) * pitch;
          putQuad(pixels.mat, bars * PIXELS_PER_BAR + i, it.x + rx * o + fx * PIXEL_FRONT_M, it.y, it.z + rz * o + fz * PIXEL_FRONT_M, rx * side, 0, rz * side, 0, side, 0, fx, 0, fz);
        }
        bars++;
      } else if (it.kind === 'confetti') {
        paperBase.set(it.id, units);
        units += Math.max(1, (it.count ?? 0) | 0);
      }
    }
    ballList.length = fogList.length = 0;
    ballList.push(...balls.values());
    fogList.push(...fogs.values());
    pixDrawn = new Uint8Array(bars);
    nPix = bars * PIXELS_PER_BAR;
    pixels.col.fill(0);
    pixels.mesh.count = nPix;
    upload(pixels.mesh.instanceMatrix, Math.max(1, nPix) * 16);
    // Paper already in the air keeps flying through an edit to something else.
    shots = new Float64Array(units * 2).fill(-Infinity);
    gens = new Float64Array(units * 2);
    for (const it of stage.items) {
      const base = paperBase.get(it.id), ob = oldPaper.get(it.id);
      if (base === undefined || ob === undefined) continue;
      for (let k = 0; k < 2 * Math.max(1, (it.count ?? 0) | 0) && 2 * ob + k < oldShots.length; k++) {
        shots[2 * base + k] = oldShots[2 * ob + k];
        gens[2 * base + k] = oldGens[2 * ob + k];
      }
    }
  }

  /** A grid over the fog's area that lies on whatever is under it: a deck's top, or the floor past its edge. */
  function fogGeometry(it: StageItem, decks: StageItem[], r: Room): THREE.BufferGeometry {
    const w = it.w ?? 0, d = it.d ?? 0, sx = Math.max(2, Math.min(80, Math.ceil(w / FOG_CELL_M))), sz = Math.max(2, Math.min(40, Math.ceil(d / FOG_CELL_M)));
    const yaw = it.yaw * DEG, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const pos = new Float32Array((sx + 1) * (sz + 1) * 3), uv = new Float32Array((sx + 1) * (sz + 1) * 2), idx: number[] = [];
    for (let j = 0; j <= sz; j++) {
      for (let i = 0; i <= sx; i++) {
        const u = -w / 2 + (w * i) / sx, v = -d / 2 + (d * j) / sz, k = j * (sx + 1) + i;
        const x = Math.max(-r.w / 2, Math.min(r.w / 2, it.x + cy * u + sy * v)), z = Math.max(r.z0, Math.min(r.z0 + r.d, it.z - sy * u + cy * v));
        let y = 0;
        for (const dk of decks) if (Math.abs(x - dk.x) <= (dk.w ?? 0) / 2 && Math.abs(z - dk.z) <= (dk.d ?? 0) / 2) y = Math.max(y, dk.h ?? 0);
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
        uv[k * 2] = i / sx; uv[k * 2 + 1] = j / sz;
        if (i < sx && j < sz) idx.push(k, k + sx + 1, k + 1, k + 1, k + sx + 1, k + sx + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  // ── Frame ─────────
  function begin(r: Room, t: number, h: ReadonlySet<string>): void {
    room = r;
    hidden = h;
    lastS = Number.isNaN(lastS) ? t : tS;
    tS = t;
    nDot = nSoft = nHard = nGlow = nPaper = nShaft = 0;
    djLight[0] = djLight[1] = djLight[2] = djDir[0] = djDir[1] = djDir[2] = 0;
    for (let i = 0; i < ballList.length; i++) ballList[i].drawn = false;
    for (let i = 0; i < fogList.length; i++) fogList[i].drawn = fogList[i].hidden = false;
    pixDrawn.fill(0);
  }

  function dot(x: number, y: number, z: number, r: number, g: number, b: number): void {
    if (nDot >= MAX_DOTS) return;
    const k = nDot++ * 3;
    dots.pos[k] = x; dots.pos[k + 1] = y; dots.pos[k + 2] = z;
    dots.col[k] = r; dots.col[k + 1] = g; dots.col[k + 2] = b;
  }

  /** Which room surface a ray of length L from o along d ends on, into `nrm`. False if it ran out in the open. */
  function surface(o: Readonly<Vec3>, d: Readonly<Vec3>, L: number): boolean {
    const x = o[0] + d[0] * L, y = o[1] + d[1] * L, z = o[2] + d[2] * L, e = 0.06;
    nrm[0] = nrm[1] = nrm[2] = 0;
    if (y <= e) nrm[1] = 1;
    else if (y >= room.h - e) nrm[1] = -1;
    else if (x >= room.w / 2 - e) nrm[0] = -1;
    else if (x <= -room.w / 2 + e) nrm[0] = 1;
    else if (z <= room.z0 + e + 0.05) nrm[2] = 1;
    else if (z >= room.z0 + room.d - e) nrm[2] = -1;
    else return false;
    return true;
  }

  /** A pool of light where a beam along d lands at p on a surface facing n, R wide; a grazing beam stretches it and spreads its light thinner. */
  function pool(q: Quads, i: number, px: number, py: number, pz: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, R: number, c: Rgb, I: number): number {
    if (i >= q.max || I <= 0) return i;
    const dn = dx * nx + dy * ny + dz * nz;
    let ax = dx - nx * dn, ay = dy - ny * dn, az = dz - nz * dn, al = Math.hypot(ax, ay, az);
    if (al < 1e-3) {
      // Square on: any line in the surface will do.
      const up = Math.abs(ny) < 0.9 ? 1 : 0;
      ax = up ? -nx * ny : 1 - nx * nx; ay = up ? 1 - ny * ny : -ny * nx; az = up ? -nz * ny : -nz * nx;
      al = Math.hypot(ax, ay, az);
    }
    ax /= al; ay /= al; az /= al;
    const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
    const st = Math.min(POOL_MAX_STRETCH, 1 / Math.max(Math.abs(dn), 1 / POOL_MAX_STRETCH)), k = I / st;
    putQuad(q.mat, i, px + nx * POOL_LIFT_M, py + ny * POOL_LIFT_M, pz + nz * POOL_LIFT_M, ax * R * st, ay * R * st, az * R * st, bx * R, by * R, bz * R, nx, ny, nz);
    q.col[i * 3] = c.r * k; q.col[i * 3 + 1] = c.g * k; q.col[i * 3 + 2] = c.b * k;
    return i + 1;
  }

  // ── Mirror ball ─────────
  /**
   * Every tile that faces a lit pin spot throws its reflection to the first
   * surface past it, so the dots sweep the walls and floor as the frame's
   * `rotDeg` turns the tiles. Freeze holds `rotDeg`, and with it every dot.
   */
  function mirrorball(it: StageItem, s: MirrorState, E: Emit): void {
    const b = balls.get(it.id);
    if (!b) return;
    const u = b.mesh.material.uniforms, rot = (s.rotDeg + it.yaw) * DEG, cr = Math.cos(rot), sr = Math.sin(rot);
    const rad = Math.max(0.05, (it.w ?? 0) / 2), cx = it.x, cy = it.y, cz = it.z, n = Math.min(MAX_PIN_SPOTS, s.spots.length);
    u.uRot.value = rot;
    b.drawn = true;
    b.mesh.visible = true;
    // Hidden, the ball still hangs and turns, with no pin spot on it and no dots thrown.
    const off = hidden.has(it.id);
    for (let i = 0; i < MAX_PIN_SPOTS; i++) {
      const sp = i < n && !off ? s.spots[i] : null, I = sp ? sp.dimmer : 0;
      u.uCol.value[i].set(sp ? sp.color.r * I : 0, sp ? sp.color.g * I : 0, sp ? sp.color.b * I : 0);
      if (!sp || I <= 0) continue;
      mirrorSpotWorld(it, i, ray);
      const lx = -ray.dir[0], ly = -ray.dir[1], lz = -ray.dir[2], c = sp.color, o = ray.origin;
      u.uDir.value[i].set(lx, ly, lz);
      // The pin spot's own narrow beam onto the ball.
      const len = Math.hypot(cx - o[0], cy - o[1], cz - o[2]);
      E.cone(o[0], o[1], o[2], ray.dir[0], ray.dir[1], ray.dir[2], len, rad * 1.3, c.r, c.g, c.b, I * PIN_BEAM_GAIN);
      E.flare(o[0], o[1], o[2], c.r, c.g, c.b, I * 0.6);
      const dr = c.r * I * DOT_GAIN, dg = c.g * I * DOT_GAIN, db = c.b * I * DOT_GAIN;
      for (let t = 0, k = 0; t < TILES.length; t += 3, k++) {
        const tx = TILES[t], ty = TILES[t + 1], tz = TILES[t + 2];
        const nx = cr * tx + sr * tz, nz = -sr * tx + cr * tz, ndl = nx * lx + ty * ly + nz * lz;
        if (ndl < DOT_MIN_NDL) continue;
        at[0] = cx + nx * rad; at[1] = cy + ty * rad; at[2] = cz + nz * rad;
        nrm[0] = 2 * ndl * nx - lx; nrm[1] = 2 * ndl * ty - ly; nrm[2] = 2 * ndl * nz - lz;
        const L = rayLength(room, at, nrm);
        dot(at[0] + nrm[0] * L, at[1] + nrm[1] * L, at[2] + nrm[2] * L, dr, dg, db);
        if (k % SPOKE_EVERY === 0) E.ray(at[0], at[1], at[2], nrm[0], nrm[1], nrm[2], L, c.r, c.g, c.b, I * SPOKE_GAIN);
      }
      E.flare(cx, cy, cz, c.r, c.g, c.b, I * 0.08);
    }
  }

  // ── Pixel bars ─────────
  function pixelbar(it: StageItem, s: PixelBarState, E: Emit): void {
    const base = pixBase.get(it.id);
    // Hidden, the bar is not marked drawn, and `end` darkens its pixels.
    if (base === undefined || hidden.has(it.id)) return;
    pixDrawn[base / PIXELS_PER_BAR] = 1;
    const m = pixels.mat, col = pixels.col, n = Math.min(PIXELS_PER_BAR, s.pixels.length);
    for (let i = 0; i < n; i++) {
      const c = s.pixels[i], k = (base + i) * 3;
      col[k] = c.r * PIXEL_GAIN; col[k + 1] = c.g * PIXEL_GAIN; col[k + 2] = c.b * PIXEL_GAIN;
      if (c.r + c.g + c.b <= 0 || nGlow >= pixGlow.max) continue;
      const o = (base + i) * 16, g = nGlow++ * 3;
      pixGlow.pos[g] = m[o + 12]; pixGlow.pos[g + 1] = m[o + 13]; pixGlow.pos[g + 2] = m[o + 14];
      pixGlow.col[g] = c.r * PIXEL_GLOW; pixGlow.col[g + 1] = c.g * PIXEL_GLOW; pixGlow.col[g + 2] = c.b * PIXEL_GLOW;
      E.hz[0] += c.r * 0.15; E.hz[1] += c.g * 0.15; E.hz[2] += c.b * 0.15;
    }
  }

  // ── PAR wash ─────────
  /** Each can throws a wide cone at its item's tilt, and a soft pool where the cone lands. */
  function par(it: StageItem, s: ParState, E: Emit): void {
    const I = s.dimmer, c = s.color;
    if (I <= 0 || hidden.has(it.id)) return;
    const n = Math.max(1, (it.count ?? 0) | 0), half = ((it.spread ?? 0) * DEG) / 2;
    still.tilt = it.tilt ?? 0;
    for (let i = 0; i < n; i++) {
      beamWorld(it, i, still, ray);
      const o = ray.origin, d = ray.dir, L = rayLength(room, o, d), R = L * Math.tan(half);
      E.cone(o[0], o[1], o[2], d[0], d[1], d[2], L, R, c.r, c.g, c.b, I * PAR_BEAM_GAIN);
      E.flare(o[0], o[1], o[2], c.r, c.g, c.b, I);
      if (surface(o, d, L)) nSoft = pool(softPools, nSoft, o[0] + d[0] * L, o[1] + d[1] * L, o[2] + d[2] * L, d[0], d[1], d[2], nrm[0], nrm[1], nrm[2], R, c, I * PAR_POOL_GAIN);
    }
    still.tilt = 0;
  }

  // ── Followspot ─────────
  /** Its shaft from the frame's aim, the DJ it is aimed at lit from its side with a soft halo behind them, and its hard pool on whatever the beam ends on. */
  function followspot(it: StageItem, s: FollowState, stage: Stage, E: Emit): void {
    const bm = s.beam, I = bm.dimmer, c = bm.color;
    if (I <= 0 || hidden.has(it.id)) return;
    beamWorld(it, 0, bm, ray);
    const o = ray.origin, d = ray.dir, L = rayLength(room, o, d), half = (bm.iris * DEG) / 2;
    // How far along the beam the DJ stands. The frame aimed it there; this only measures the distance.
    followTarget(stage, at);
    const Lt = (at[0] - o[0]) * d[0] + (at[1] - o[1]) * d[1] + (at[2] - o[2]) * d[2] + FOLLOW_HALO_BEHIND_M, onDj = Lt > 0 && Lt < L;
    // The shaft ends on the DJ. Drawn on to the wall, it swallowed the view from
    // behind them, which always stands inside a spot aimed at the DJ.
    const Lb = onDj ? Lt : L, g = I * FOLLOW_BEAM_GAIN;
    if (nShaft < MAX_SHAFTS) putBeam(shafts, nShaft++, o[0], o[1], o[2], d[0], d[1], d[2], Lb, Lb * Math.tan(half), c.r * g, c.g * g, c.b * g);
    E.hz[0] += c.r * g * 2; E.hz[1] += c.g * g * 2; E.hz[2] += c.b * g * 2;
    E.flare(o[0], o[1], o[2], c.r, c.g, c.b, I * 1.4);
    if (onDj) {
      // The DJ is lit on the side facing the spot, and a faint halo in the haze behind them.
      nSoft = pool(softPools, nSoft, o[0] + d[0] * Lt, o[1] + d[1] * Lt, o[2] + d[2] * Lt, d[0], d[1], d[2], -d[0], -d[1], -d[2], Lt * Math.tan(half), c, I * FOLLOW_HALO_GAIN);
      djLight[0] += c.r * I * FOLLOW_DJ_GAIN; djLight[1] += c.g * I * FOLLOW_DJ_GAIN; djLight[2] += c.b * I * FOLLOW_DJ_GAIN;
      djDir[0] -= d[0] * I; djDir[1] -= d[1] * I; djDir[2] -= d[2] * I;
    }
    if (surface(o, d, L)) nHard = pool(hardPools, nHard, o[0] + d[0] * L, o[1] + d[1] * L, o[2] + d[2] * L, d[0], d[1], d[2], nrm[0], nrm[1], nrm[2], L * Math.tan(half), c, I * FOLLOW_WALL_GAIN);
  }

  // ── Confetti ─────────
  function confetti(it: StageItem, s: ConfettiState): void {
    const base = paperBase.get(it.id);
    if (base === undefined) return;
    const n = Math.min(s.units.length, shots.length / 2 - base), seed = hashStr(it.id), h = it.h ?? 0, yaw = it.yaw * DEG;
    const off = hidden.has(it.id);
    for (let u = 0; u < n; u++) {
      const k = (base + u) * 2, a = s.units[u].ageS;
      if (a !== null) {
        const st = tS - a;
        if (!(Math.abs(st - shots[k]) < SAME_SHOT_S)) {
          shots[k + 1] = shots[k];
          gens[k + 1] = gens[k];
          shots[k] = st;
          gens[k] = ++gen;
        }
      }
      // Shots are still kept while hidden, so paper fired then is in the air when it shows again.
      if (off) continue;
      beamWorld(it, u, still, ray);
      for (let c = 0; c < 2; c++) {
        const age = tS - shots[k + c];
        if (age > 0 && age < PAPER_LIFE_S + PAPER_EMIT_S) cloud(ray.origin[0], ray.origin[1], ray.origin[2], h, yaw, age, seed + gens[k + c] * 7919);
      }
    }
  }

  /** One shot's paper: thrown up to around the throw height, spread forward, then fluttering down; analytic from its age. */
  function cloud(x: number, y: number, z: number, h: number, yaw: number, age: number, sd: number): void {
    const m = paper.mat, col = paper.col;
    for (let j = 0; j < PAPER_PER_SHOT && nPaper < MAX_PAPER; j++) {
      const t = age - (j / PAPER_PER_SHOT) * PAPER_EMIT_S;
      if (t <= 0 || t > PAPER_LIFE_S) continue;
      const r1 = rand01(sd + j * 7), r2 = rand01(sd + j * 13), r3 = rand01(sd + j * 19), r4 = rand01(sd + j * 23), r5 = rand01(sd + j * 29);
      const H = h * (0.55 + 0.5 * r1), az = yaw + (r3 - 0.5) * PAPER_SPREAD_RAD, e = 1 - Math.exp(-t / PAPER_RISE_TAU_S);
      const out = h * (0.12 + 0.5 * r2) * e + PAPER_DRIFT_MPS * t, sw = Math.min(1, t) * (0.15 + 0.35 * r5), w = 1.4 + 2.2 * r5, ph = r1 * 6.283;
      const px = Math.max(-room.w / 2, Math.min(room.w / 2, x + Math.sin(az) * out + sw * Math.sin(w * t + ph)));
      const pz = Math.max(room.z0, Math.min(room.z0 + room.d, z + Math.cos(az) * out + sw * Math.cos(0.7 * w * t + ph)));
      let py = y + H * e - (H / (PAPER_FALL_S * (0.75 + 0.5 * r4))) * t, bright: number;
      const th = (2 + 5 * r2) * t + ph, ct = Math.cos(th), stt = Math.sin(th), i = nPaper++;
      if (py <= PAPER_FLOOR_M) {
        // Landed: lies flat, and only the light that reaches the floor shows it.
        py = PAPER_FLOOR_M;
        putQuad(m, i, px, py, pz, ct * PAPER_W_M, 0, -stt * PAPER_W_M, stt * PAPER_H_M, 0, ct * PAPER_H_M, 0, 1, 0);
        bright = 0.35;
      } else {
        // Tumbling: turned about z, then about x, so it flashes as it faces the stage.
        const fi = (3 + 6 * r3) * t + r1 * 6.283, cf = Math.cos(fi), sf = Math.sin(fi);
        putQuad(m, i, px, py, pz, ct * PAPER_W_M, stt * cf * PAPER_W_M, stt * sf * PAPER_W_M, -stt * PAPER_H_M, ct * cf * PAPER_H_M, ct * sf * PAPER_H_M, 0, -sf, cf);
        bright = 0.3 + 0.7 * Math.abs(0.9 * cf - 0.45 * sf);
      }
      const p = (j % 6) * 3;
      col[i * 3] = PAPER_COLORS[p] * bright; col[i * 3 + 1] = PAPER_COLORS[p + 1] * bright; col[i * 3 + 2] = PAPER_COLORS[p + 2] * bright;
    }
  }

  // ── Low fog ─────────
  /** Opacity is output × Thickness; the fog in the air follows it in `end`. */
  function lowfog(it: StageItem, s: FogState): void {
    const f = fogs.get(it.id);
    if (!f) return;
    f.drawn = true;
    // Hidden, the fog keeps following its machine and is only not drawn.
    f.hidden = hidden.has(it.id);
    f.target = s.output * (it.density ?? 0);
  }

  // ── Finishing ─────────
  function end(hz: readonly number[]): void {
    // The show's light in the haze lights everything here that is not a light itself.
    const sum = hz[0] + hz[1] + hz[2], lvl = Math.min(1, Math.sqrt(Math.max(0, sum)) * LIGHT_PER_SQRT_HZ);
    for (let c = 0; c < 3; c++) light[c] = sum > 0 ? lvl * (0.4 + 1.8 * (hz[c] / sum)) : 0;
    const dt = Math.max(0, Math.min(0.25, tS - lastS));
    for (let i = 0; i < ballList.length; i++) {
      const b = ballList[i];
      if (!b.drawn) b.mesh.visible = false;
      else b.mesh.material.uniforms.uBase.value.set(0.03 + light[0] * 0.25, 0.03 + light[1] * 0.25, 0.035 + light[2] * 0.25);
    }
    for (let i = 0; i < fogList.length; i++) {
      const f = fogList[i];
      if (!f.drawn) f.target = 0;
      f.amt += (f.target - f.amt) * (1 - Math.exp(-dt / (f.target > f.amt ? FOG_RISE_S : FOG_FALL_S)));
      const on = f.amt > 0.002 && !f.hidden;
      for (let k = 0; k < f.layers.length; k++) {
        const L = f.layers[k], u = L.material.uniforms;
        L.visible = on;
        if (!on) continue;
        u.uAmt.value = f.amt * FOG_LAYER_AMT[k];
        u.uTime.value = tS;
        u.uCol.value.set(FOG_BASE[0] + light[0] * FOG_LIT_GAIN, FOG_BASE[1] + light[1] * FOG_LIT_GAIN, FOG_BASE[2] + light[2] * FOG_LIT_GAIN);
      }
    }
    const dl = Math.hypot(djDir[0], djDir[1], djDir[2]) || 1;
    dj.uniforms.uLight.value.set(djLight[0], djLight[1], djLight[2]);
    dj.uniforms.uDir.value.set(djDir[0] / dl, djDir[1] / dl, djDir[2] / dl);
    // A bar that was not in this frame goes dark rather than holding its last colours.
    for (let b = 0; b < pixDrawn.length; b++) if (!pixDrawn[b]) pixels.col.fill(0, b * PIXELS_PER_BAR * 3, (b + 1) * PIXELS_PER_BAR * 3);
    paper.mesh.material.color.setRGB(PAPER_AMBIENT + light[0], PAPER_AMBIENT + light[1], PAPER_AMBIENT + light[2]);
    finishQuads(softPools, nSoft);
    finishQuads(hardPools, nHard);
    finishQuads(paper, nPaper);
    pixels.mesh.visible = nPix > 0;
    if (nPix > 0) upload(pixels.mesh.instanceColor!, nPix * 3);
    finishPoints(dots, nDot);
    finishPoints(pixGlow, nGlow);
    finish(shafts, nShaft);
  }

  function finishQuads(q: Quads, n: number): void {
    q.mesh.count = n;
    q.mesh.visible = n > 0;
    if (n === 0) return;
    upload(q.mesh.instanceMatrix, n * 16);
    upload(q.mesh.instanceColor!, n * 3);
  }
  function finishPoints(p: { obj: THREE.Points; pos: Float32Array; col: Float32Array }, n: number): void {
    const g = p.obj.geometry;
    g.setDrawRange(0, n);
    p.obj.visible = n > 0;
    if (n === 0) return;
    upload(g.attributes.position as THREE.BufferAttribute, n * 3);
    upload(g.attributes.color as THREE.BufferAttribute, n * 3);
  }

  return {
    sync, begin, mirrorball, pixelbar, par, followspot, confetti, lowfog, end,
    dispose() {
      sync({ v: 1, id: '', name: '', room, pal: 'neon', haze: 0, items: [] });
      for (const q of [softPools, hardPools, pixels, paper]) { scene.remove(q.mesh); q.mesh.material.dispose(); q.mesh.dispose(); }
      for (const p of [dots, pixGlow]) { scene.remove(p.obj); p.obj.geometry.dispose(); p.obj.material.dispose(); }
      scene.remove(shaftMesh);
      shaftMesh.material.dispose();
      shaftGeo.dispose();
      shaftMesh.dispose();
      for (const t of [soft, hard, noise]) t.dispose();
      for (const g of [plane, quad1, sphere]) g.dispose();
      ballMat.dispose();
      fogMat.dispose();
    },
  };
}

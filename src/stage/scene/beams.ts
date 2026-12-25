// The beam shader and the instanced layers every light is drawn into: the
// mockup's Renderer section (L815-L880), putBeam and pointAt (L962-L974) and
// finish (L1164). Every light in the show is an instance of one of five
// meshes or a point in one of six clouds, so a whole festival rig is eleven
// draw calls whatever it holds.
import * as THREE from 'three';

// ── Capacities ─────────
// The mockup's MAX* (L819). Past a cap a light is simply not drawn, so these
// are set well above the built-in stages, not at them.
const MAX_LASER_BEAMS = 1800;
/** The mockup's MAXT was 900 for tubes drawn as 3 segments. The frame gives a
 *  tube 16 pixels (PIXELS_PER_TUBE), each its own segment, so a user stage
 *  with 50 tubes would have run out at 900 and lost its last tubes. */
const MAX_TUBE_SEGMENTS = 2400;
const MAX_WASHES = 400;
const MAX_FLARES = 500;
const MAX_HITS = 1800;
const MAX_BIG_FLARES = 300;
const MAX_SPARKS = 2400;
const MAX_FLAME_POINTS = 1400;
const MAX_CO2_POINTS = 1400;

// ── Shader ─────────
// Verbatim from the mockup. Each instance is a unit cylinder whose matrix
// carries the beam: column 1 is the beam's axis times its length. The vertex
// shader keeps a beam at least uPix radians wide however far away it is, and
// divides its colour by the widening so a far beam does not brighten; vF
// lights the side of the cylinder facing the eye, which is how a beam seen
// end-on still reads as a beam rather than vanishing to a point.
const VS = `attribute vec3 aCol;
uniform float uPix;
varying vec3 vCol;varying float vF;varying float vD;varying float vNear;
void main(){
 vec4 ax=instanceMatrix*vec4(0.0,position.y,0.0,1.0);
 vec3 off=(instanceMatrix*vec4(position,1.0)).xyz-ax.xyz;
 float r=max(length(off),1e-5);
 float d=length((modelViewMatrix*ax).xyz);
 float s=max(1.0,uPix*d/r);
 vec4 mv=modelViewMatrix*vec4(ax.xyz+off*s,1.0);
 vec3 n=normalize(normalMatrix*(mat3(instanceMatrix)*vec3(normal.x,0.0,normal.z)));
 vec3 axis=normalize(mat3(modelViewMatrix)*instanceMatrix[1].xyz);
 vec3 v=normalize(-mv.xyz);
 vec3 vp=v-axis*dot(v,axis);
 float sl=length(vp);
 vF=abs(dot(n,vp/max(sl,1e-4)));
 vD=position.y*length(instanceMatrix[1].xyz);
 vNear=smoothstep(0.3,2.5,-mv.z);
 vCol=aCol/s*min(3.0,1.0/max(sl,0.33));
 gl_Position=projectionMatrix*mv;
}`;
const FS = `uniform float uPow;uniform float uFall;
varying vec3 vCol;varying float vF;varying float vD;varying float vNear;
void main(){
 float a=pow(vF,uPow)*mix(uFall,1.0,exp(-vD/26.0))*vNear;
 gl_FragColor=vec4(vCol*a,1.0);
}`;

// ── Layers ─────────
export interface BeamLayer {
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** instanceMatrix.array and the aCol array, held so the hot path writes them directly. */
  mat: Float32Array;
  col: Float32Array;
  max: number;
}

export interface PointLayer {
  obj: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  pos: Float32Array;
  col: Float32Array;
  max: number;
}

export interface Layers {
  coreL: BeamLayer;
  glowL: BeamLayer;
  coreT: BeamLayer;
  glowT: BeamLayer;
  wash: BeamLayer;
  flares: PointLayer;
  hits: PointLayer;
  bigF: PointLayer;
  fxS: PointLayer;
  fxM: PointLayer;
  fxB: PointLayer;
  dispose(): void;
}

function beamLayer(scene: THREE.Scene, base: THREE.BufferGeometry, max: number, pow: number, fall: number): BeamLayer {
  const g = base.clone();
  const col = new Float32Array(max * 3);
  g.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.ShaderMaterial({
    uniforms: { uPow: { value: pow }, uFall: { value: fall }, uPix: { value: 0 } },
    vertexShader: VS,
    fragmentShader: FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(g, m, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  return { mesh, mat: mesh.instanceMatrix.array as Float32Array, col, max };
}

function pointLayer(scene: THREE.Scene, max: number, size: number, sprite: THREE.Texture): PointLayer {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  g.setDrawRange(0, 0);
  const obj = new THREE.Points(g, new THREE.PointsMaterial({
    size, map: sprite, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
  }));
  obj.frustumCulled = false;
  scene.add(obj);
  return { obj, pos, col, max };
}

/** The soft round sprite every flare and particle is drawn with. */
function flareSprite(): THREE.CanvasTexture {
  const sc = document.createElement('canvas');
  sc.width = sc.height = 64;
  const sx = sc.getContext('2d')!;
  const gr = sx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.22, 'rgba(255,255,255,.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  sx.fillStyle = gr;
  sx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(sc);
}

export function createLayers(scene: THREE.Scene): Layers {
  // Open-ended unit cylinders standing on their base, so an instance's origin
  // is where its light leaves the fixture.
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0);
  const cone = new THREE.CylinderGeometry(1, 0.05, 1, 20, 1, true).translate(0, 0.5, 0);
  const sprite = flareSprite();
  const L: Layers = {
    coreL: beamLayer(scene, cyl, MAX_LASER_BEAMS, 2.2, 0.2),
    glowL: beamLayer(scene, cyl, MAX_LASER_BEAMS, 1.4, 0.2),
    coreT: beamLayer(scene, cyl, MAX_TUBE_SEGMENTS, 1.6, 1),
    glowT: beamLayer(scene, cyl, MAX_TUBE_SEGMENTS, 1.2, 1),
    wash: beamLayer(scene, cone, MAX_WASHES, 1.8, 0.25),
    flares: pointLayer(scene, MAX_FLARES, 1.1, sprite),
    hits: pointLayer(scene, MAX_HITS, 0.32, sprite),
    bigF: pointLayer(scene, MAX_BIG_FLARES, 2.6, sprite),
    fxS: pointLayer(scene, MAX_SPARKS, 0.24, sprite),
    fxM: pointLayer(scene, MAX_FLAME_POINTS, 0.85, sprite),
    fxB: pointLayer(scene, MAX_CO2_POINTS, 1.9, sprite),
    dispose() {
      for (const b of [L.coreL, L.glowL, L.coreT, L.glowT, L.wash]) {
        scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
        b.mesh.dispose();
      }
      for (const p of [L.flares, L.hits, L.bigF, L.fxS, L.fxM, L.fxB]) {
        scene.remove(p.obj);
        p.obj.geometry.dispose();
        p.obj.material.dispose();
      }
      sprite.dispose();
      cyl.dispose();
      cone.dispose();
    },
  };
  return L;
}

/** How wide a pixel is at unit distance, in radians: the beams' minimum width (mockup setPix, L1219). */
export function setPixelAngle(L: Layers, fovDeg: number, heightPx: number): void {
  const pa = (2 * Math.tan((fovDeg * Math.PI) / 360)) / heightPx;
  L.coreL.mesh.material.uniforms.uPix.value = 0.7 * pa;
  L.glowL.mesh.material.uniforms.uPix.value = 2.4 * pa;
  L.coreT.mesh.material.uniforms.uPix.value = 0.8 * pa;
  L.glowT.mesh.material.uniforms.uPix.value = 2.6 * pa;
}

// ── Writing instances ─────────
/** One beam from (ox,oy,oz) along the unit vector d for L metres, r wide.
 *  The two cross axes are any pair perpendicular to d; the shader only reads
 *  their length and the plane they span. */
export function putBeam(
  b: BeamLayer, idx: number,
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  L: number, r: number, cr: number, cg: number, cb: number,
): void {
  let ax: number, ay: number, az: number;
  if (Math.abs(dy) < 0.95) { ax = -dz; ay = 0; az = dx; } else { ax = 0; ay = dz; az = -dy; }
  const l = Math.hypot(ax, ay, az);
  ax /= l; ay /= l; az /= l;
  const bx = ay * dz - az * dy, by = az * dx - ax * dz, bz = ax * dy - ay * dx;
  const m = b.mat, o = idx * 16;
  m[o] = ax * r; m[o + 1] = ay * r; m[o + 2] = az * r; m[o + 3] = 0;
  m[o + 4] = dx * L; m[o + 5] = dy * L; m[o + 6] = dz * L; m[o + 7] = 0;
  m[o + 8] = bx * r; m[o + 9] = by * r; m[o + 10] = bz * r; m[o + 11] = 0;
  m[o + 12] = ox; m[o + 13] = oy; m[o + 14] = oz; m[o + 15] = 1;
  const c = b.col, k = idx * 3;
  c[k] = cr; c[k + 1] = cg; c[k + 2] = cb;
}

export function pointAt(p: PointLayer, idx: number, x: number, y: number, z: number, r: number, g: number, b: number): void {
  const k = idx * 3;
  p.pos[k] = x; p.pos[k + 1] = y; p.pos[k + 2] = z;
  p.col[k] = r; p.col[k + 1] = g; p.col[k + 2] = b;
}

// ── Finishing a frame ─────────
// Only the first n instances are uploaded. three r159 replaced the mockup's
// `updateRange` with addUpdateRange, and an empty range is not "nothing":
// WebGL2's bufferSubData reads a length of 0 as "to the end", so a layer with
// nothing in it would upload its whole buffer every frame. It is hidden instead.
function upload(a: THREE.BufferAttribute, count: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, count);
  a.needsUpdate = true;
}

export function finish(b: BeamLayer, n: number): void {
  b.mesh.count = n;
  b.mesh.visible = n > 0;
  if (n === 0) return;
  upload(b.mesh.instanceMatrix, n * 16);
  upload(b.mesh.geometry.attributes.aCol as THREE.BufferAttribute, n * 3);
}

export function finishPoints(p: PointLayer, n: number): void {
  const g = p.obj.geometry;
  g.setDrawRange(0, n);
  p.obj.visible = n > 0;
  if (n === 0) return;
  upload(g.attributes.position as THREE.BufferAttribute, n * 3);
  upload(g.attributes.color as THREE.BufferAttribute, n * 3);
}

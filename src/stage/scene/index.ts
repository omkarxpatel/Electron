// The Stage window's 3D preview: one consumer of the FixtureFrame, exactly as
// a DMX output would be another (spec D10). Ported from the mockup's
// Renderer, Frame and Camera sections (L815-L880, L1163-L1226).
//
// The frame decides every light. `render`'s second argument only feeds what
// is not a fixture: the screens' pictures, the deck lip, the room's haze tint
// and fog, the crowd, the Safety zone outline, and the Blinder and Blackout
// buttons where they reach past the rig (the screens' white wash, the deck lip).
//
// three.js is imported only by these scene modules, and they only from the
// stage entry, so the main window's bundle does not carry it.
import * as THREE from 'three';
import type { Features, FixtureFrame, Stage, Toggles, ViewId } from '../types';
import { audienceZones } from '../fixtures';
import { createLayers, setPixelAngle } from './beams';
import { createCrowd } from './crowd';
import { createPainter } from './draw';
import { createRig } from './rig';
import { createScreens, type ScreenInputs } from './screens';
import { createSpecials } from './specials';
import { VIEW_NAMES, VIEW_ORDER, viewsFor, type View } from './views';

export interface StageScene {
  setStage(s: Stage): void;
  setView(id: ViewId, instant?: boolean): void;
  views(): { id: ViewId; name: string }[];
  render(
    f: FixtureFrame,
    v: { features: Features; spectrum: number[]; palette: [string, string, string]; toggles: Toggles },
    dtS: number,
  ): void;
  resize(w: number, h: number, dpr: number): void;
  look(dxPx: number, dyPx: number): void;
  resetLook(): void;
  safety(): { inZone: number; total: number };
  setTrackText(title: string, artist: string): void;
  /**
   * The ids solo and mute hide: their light and effects are not drawn, and
   * their bodies stay. Preview only: the frame is drawn from, never written,
   * so no hidden id reaches an output.
   */
  setHidden(ids: ReadonlySet<string>): void;
  /** How many of the frame's fixture states the last `render` drew, lit or dark. Hidden ones never count. */
  drawnFixtures(): number;
  /**
   * Where the camera stands, on the plan, for the Sound tab's listener that
   * follows it. Dragging the view turns the camera and never moves it, so
   * this is the camera's own position: mid-glide while a view change runs.
   */
  listenerPos(): { x: number; z: number };
  dispose(): void;
}

// ── Constants ─────────
const DEG = Math.PI / 180;
/** The room's colour with nothing lit, linear RGB. */
const BG: readonly [number, number, number] = [0.01, 0.012, 0.018];
/** Retina is 2; past that the beams' fill rate costs more than anyone can see. */
const MAX_PIXEL_RATIO = 2;
const FOV_DEG = 58;
/** Below this aspect the view widens rather than cropping the rig's sides. */
const FOV_ASPECT = 1.6;
const MAX_FOV_DEG = 90;
const VIEW_MOVE_S = 0.9;
const LOOK_YAW_PER_PX = 0.005;
const LOOK_PITCH_PER_PX = 0.004;
const LOOK_PITCH_MAX = 0.9;
const VIEW_PITCH_MAX = 1.3;
/** The mockup eases its section energy at this rate (L1351); the live level is smoothed the same way. */
const ENERGY_RATE_PER_S = 2.5;
const SAFETY_COLOR: readonly [number, number, number] = [1, 0.18, 0.28];
const AUDIENCE_SAFE_HEIGHT_M = 3;
const BANDS = 32;
const WAVE_POINTS = 128;
const HEX_CACHE_MAX = 256;

export function createStageScene(canvas: HTMLCanvasElement): StageScene {
  // Spec D5: the mockup's look was made on three r128, which wrote its values
  // straight to the screen. Newer three encodes the output as sRGB, so the
  // raw values the look is tuned in (a room of 0.01, a beam's faint glow) come
  // out several times brighter: the room turns grey and the beams' falloff
  // washes out. Colour management and the encoding are both turned off.
  THREE.ColorManagement.enabled = false;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const scene = new THREE.Scene();
  const bgColor = new THREE.Color(BG[0], BG[1], BG[2]);
  scene.background = bgColor;
  const fog = new THREE.Fog(bgColor.clone(), 6, 60);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(FOV_DEG, 16 / 9, 0.1, 260);

  const layers = createLayers(scene);
  const rig = createRig(scene);
  const crowd = createCrowd(scene, rig.dark);
  const screens = createScreens(scene);
  const specials = createSpecials(scene, rig.dj);
  const paint = createPainter(layers, specials);

  // ── State ─────────
  const cam = {
    pos: new THREE.Vector3(0.6, 1.75, 5), look: new THREE.Vector3(0, 6.6, -20),
    fromP: new THREE.Vector3(), fromL: new THREE.Vector3(), toP: new THREE.Vector3(), toL: new THREE.Vector3(),
    t: 1, yaw: 0, pitch: 0,
  };
  let stage: Stage | null = null;
  let views: Record<ViewId, View> | null = null;
  let view: ViewId = 'floor';
  let zones: ReturnType<typeof audienceZones> = [];
  let hidden: ReadonlySet<string> = new Set();
  const bgc = [BG[0], BG[1], BG[2]];
  let energy = 0, energyFresh = true;
  const bands = new Float32Array(BANDS), wave = new Float32Array(WAVE_POINTS);
  const sx: ScreenInputs = { dtS: 0, tS: 0, beat: 0, kick: 0, bass: 0, energy: 0, bands, wave, title: '' };
  // Reduced motion: the crowd and the camera hold still, and views cut rather than glide.
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hexCache = new Map<string, readonly [number, number, number]>();
  const hex = (h: string): readonly [number, number, number] => {
    let c = hexCache.get(h);
    if (!c) {
      const n = parseInt(h.slice(1), 16) || 0;
      c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      if (hexCache.size >= HEX_CACHE_MAX) hexCache.clear();
      hexCache.set(h, c);
    }
    return c;
  };

  // ── Camera ─────────
  function setView(id: ViewId, instant?: boolean): void {
    view = id;
    if (!views) return;
    if (!views[view]) view = 'floor';
    const v = views[view];
    cam.fromP.copy(cam.pos);
    cam.fromL.copy(cam.look);
    cam.toP.set(v.pos[0], v.pos[1], v.pos[2]);
    cam.toL.set(v.look[0], v.look[1], v.look[2]);
    cam.yaw = cam.pitch = 0;
    if (instant || reduce) {
      cam.pos.copy(cam.toP);
      cam.look.copy(cam.toL);
      cam.t = 1;
    } else cam.t = 0;
  }

  function updateCamera(dt: number, beat: number): void {
    if (cam.t < 1) {
      cam.t = Math.min(1, cam.t + dt / VIEW_MOVE_S);
      const x = cam.t, e = x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
      cam.pos.lerpVectors(cam.fromP, cam.toP, e);
      cam.look.lerpVectors(cam.fromL, cam.toL, e);
    }
    const dx = cam.look.x - cam.pos.x, dy = cam.look.y - cam.pos.y, dz = cam.look.z - cam.pos.z;
    const yw = Math.atan2(dx, dz) + cam.yaw;
    const pt = Math.min(VIEW_PITCH_MAX, Math.max(-VIEW_PITCH_MAX, Math.atan2(dy, Math.hypot(dx, dz)) + cam.pitch));
    camera.position.copy(cam.pos);
    // Standing on the floor, you move with the music a little.
    if (!reduce && (view === 'floor' || view === 'back' || view === 'front')) {
      camera.position.y += 0.03 * energy * Math.sin(Math.max(0, beat) * Math.PI * 2);
    }
    camera.lookAt(
      camera.position.x + Math.sin(yw) * Math.cos(pt),
      camera.position.y + Math.sin(pt),
      camera.position.z + Math.cos(yw) * Math.cos(pt),
    );
  }

  function resize(w: number, h: number, dpr: number): void {
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(dpr || 1, MAX_PIXEL_RATIO));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < FOV_ASPECT
      ? Math.min(MAX_FOV_DEG, Math.max(FOV_DEG, (2 * Math.atan((Math.tan((FOV_DEG / 2) * DEG) * FOV_ASPECT) / camera.aspect)) / DEG))
      : FOV_DEG;
    camera.updateProjectionMatrix();
    // The beams' minimum width is in CSS pixels, as the mockup measured it.
    setPixelAngle(layers, camera.fov, h);
  }

  // ── Frame ─────────
  function render(
    f: FixtureFrame,
    v: { features: Features; spectrum: number[]; palette: [string, string, string]; toggles: Toggles },
    dtS: number,
  ): void {
    if (!stage) return;
    const F = v.features, T = v.toggles, haze = f.haze;
    // The live level jumps every frame; the crowd's hands and the camera's
    // bob want the mockup's slow section energy, so it is eased the same way.
    if (energyFresh) {
      energy = F.level;
      energyFresh = false;
    } else energy += (F.level - energy) * Math.min(1, dtS * ENERGY_RATE_PER_S);
    // Blinder whites out the flares and the room as the mockup's did; Blackout wins (spec).
    // The screens' wash is in the frame (`blast`), so an LED wall output gets it too.
    const BL = T.blinder && !T.blackout ? 1 : 0;

    // Screen pictures. The feed's spectrum is already 32 bands from 0 to 1;
    // it carries no waveform, so the trace is the mockup's own, played by the
    // live features (fillBands, L1281).
    const sp = v.spectrum, ns = sp.length;
    for (let i = 0; i < BANDS; i++) {
      const b = ns === BANDS ? sp[i] : ns ? sp[Math.floor((i * ns) / BANDS)] : 0;
      bands[i] = b > 1 ? 1 : b > 0 ? b : 0;
    }
    const t = f.tS;
    for (let i = 0; i < WAVE_POINTS; i++) {
      const x = i / (WAVE_POINTS - 1);
      wave[i] = Math.sin(x * Math.PI * 4 + t * 3) * (0.15 + 0.5 * F.bass) * Math.sin(x * Math.PI)
        + Math.sin(x * Math.PI * 22 + t * 9) * 0.18 * F.hats + Math.sin(x * Math.PI * 9 - t * 5) * 0.25 * F.kick;
    }
    sx.dtS = dtS;
    sx.tS = t;
    sx.beat = f.beat;
    sx.kick = F.kick;
    sx.bass = F.bass;
    sx.energy = energy;

    updateCamera(dtS, f.beat);
    paint.begin(stage.room, haze, BL);
    const sg = paint.fixtures(stage, f, screens, sx, hidden);
    // The lit lip along the deck's front edge, in the song's second colour, breathing with the bass.
    if (!T.blackout) {
      const c = hex(v.palette[1]), I = 0.3 + 0.7 * F.bass;
      for (const dk of stage.items) {
        if (dk.kind !== 'deck') continue;
        const w = dk.w ?? 0, h = dk.h ?? 0, d = dk.d ?? 0;
        paint.tube(dk.x - w / 2, h + 0.02, dk.z + d / 2 + 0.04, 1, 0, 0, w, 0.03, c[0], c[1], c[2], I);
      }
    }
    if (T.safety) {
      const r = SAFETY_COLOR[0], g = SAFETY_COLOR[1], b = SAFETY_COLOR[2], H = AUDIENCE_SAFE_HEIGHT_M;
      for (const Z of zones) {
        paint.tube(Z.x0, H, Z.z0, 1, 0, 0, Z.x1 - Z.x0, 0.03, r, g, b, 0.6);
        paint.tube(Z.x0, H, Z.z1, 1, 0, 0, Z.x1 - Z.x0, 0.03, r, g, b, 0.6);
        paint.tube(Z.x0, H, Z.z0, 0, 0, 1, Z.z1 - Z.z0, 0.03, r, g, b, 0.6);
        paint.tube(Z.x1, H, Z.z0, 0, 0, 1, Z.z1 - Z.z0, 0.03, r, g, b, 0.6);
      }
    }
    paint.end();
    rig.setSafety(T.safety);

    // The room takes the colour of the light in the haze, and flashes with
    // the strobes; it follows a flash fast and settles slowly. Blackout is
    // lights out now: at the slow rate the room's tint was still fading 0.7 s
    // later and read 0.0202 against the 0.02 bound.
    const k = 0.00055 * haze, pc = hex(v.palette[0]), fl = paint.flash + BL, hz = paint.hz;
    for (let j = 0; j < 3; j++) {
      const tg = BG[j] + Math.min(0.16, hz[j] * k) + Math.min(0.05, sg * pc[j] * 0.004 * haze) + fl * 0.5;
      bgc[j] += (tg - bgc[j]) * Math.min(1, dtS * (fl > 0.05 || T.blackout ? 30 : 6));
    }
    bgColor.setRGB(bgc[0], bgc[1], bgc[2]);
    fog.color.copy(bgColor);
    fog.far = 95 - 55 * haze;
    crowd.update(camera.position.x, camera.position.z, energy, F.kick, f.beat, reduce);
    renderer.render(scene, camera);
  }

  resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height, window.devicePixelRatio);

  return {
    setStage(s: Stage) {
      const fresh = !stage || stage.id !== s.id;
      stage = s;
      rig.sync(s);
      screens.sync(s);
      specials.sync(s);
      crowd.build(s);
      zones = audienceZones(s);
      views = viewsFor(s);
      // A new stage cuts to the same view of it; an edit leaves the camera where it is.
      if (fresh) setView(view, true);
    },
    setView,
    views: () => VIEW_ORDER.map((id) => ({ id, name: VIEW_NAMES[id] })),
    render,
    resize,
    look(dxPx: number, dyPx: number) {
      cam.yaw += dxPx * LOOK_YAW_PER_PX;
      cam.pitch = Math.min(LOOK_PITCH_MAX, Math.max(-LOOK_PITCH_MAX, cam.pitch + dyPx * LOOK_PITCH_PER_PX));
    },
    resetLook() {
      cam.yaw = cam.pitch = 0;
    },
    safety: () => ({ inZone: paint.zIn, total: paint.zAll }),
    // The mockup's Song title shows the title alone, so the artist is taken
    // and not drawn; a content mode that shows it would not change this call.
    setTrackText(title: string, _artist: string) {
      sx.title = title;
    },
    setHidden(ids: ReadonlySet<string>) {
      hidden = ids;
    },
    drawnFixtures: () => paint.drawn,
    // cam.pos, not camera.position: the camera is only placed by a render, and
    // before the first one it stands at the origin, which is no view at all.
    listenerPos: () => ({ x: cam.pos.x, z: cam.pos.z }),
    dispose() {
      layers.dispose();
      crowd.dispose();
      screens.dispose();
      specials.dispose();
      rig.dispose();
      renderer.dispose();
    },
  };
}

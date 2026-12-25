// The LED screens: one 2D canvas per screen, uploaded as a texture each frame
// it is lit (mockup syncScreens and doScreen, L1100-L1145). What a screen
// shows and how bright comes from the fixture frame; the pictures themselves
// (spectrum bars, the waveform, the song title) are content, not fixture
// state, and come from the inputs here.
//
// The canvas API wants colour strings, so each screen keeps its palette's
// strings and only rebuilds them when the frame's palette changes; a lit
// screen redrawn 60 times a second otherwise makes 40-odd strings a frame.
import * as THREE from 'three';
import type { FixtureState, Stage, StageItem } from '../types';

const DEG = Math.PI / 180;
const CANVAS_W_PX = 512;
const CANVAS_MIN_H_PX = 48;
const SPECTRUM_BARS = 32;
const WAVE_POINTS = 128;
const PARTICLES = 160;
/** Below this a screen is dark (doScreen, `br <= .01`). */
const SCREEN_MIN_LEVEL = 0.01;
// Text is laid out at one size and scaled, so a title that pulses with the
// kick neither builds a font string nor measures itself every frame.
const TEXT_REF_PX = 100;
const TEXT_FONT = `700 ${TEXT_REF_PX}px Unbounded, Inter, sans-serif`;
const LOGO_MAX_CHARS = 24;
const TITLE_MAX_CHARS = 28;
/** The radial blobs behind Album colors are drawn from a sprite this size. */
const BLOB_PX = 128;

type ScreenState = Extract<FixtureState, { kind: 'screen' }>;

/** Everything a screen draws that is not in the fixture frame. */
export interface ScreenInputs {
  dtS: number;
  tS: number;
  beat: number;
  kick: number;
  bass: number;
  energy: number;
  /** The Blinder button's white wash, 0 to 1. */
  blast: number;
  /** 32 bands, 0 to 1. */
  bands: Float32Array;
  /** 128 samples, -1 to 1. */
  wave: Float32Array;
  title: string;
}

export interface ScreenSet {
  /** Adds, resizes and removes screen canvases to match the stage. */
  sync(stage: Stage): void;
  /** Draws one screen. Returns how much light it throws, for the haze. */
  paint(it: StageItem, s: ScreenState, x: ScreenInputs): number;
  dispose(): void;
}

interface Screen {
  cv: HTMLCanvasElement;
  cx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  ar: number;
  /** Already black on the GPU, so a dark screen is not uploaded again. */
  dark: boolean;
  /** Particles: x, y, depth per particle, made on first use. */
  p: Float32Array | null;
  /** The palette the strings below were made from, and those strings. */
  pal: Float32Array;
  css: [string, string, string];
  bars: string[];
  /** Album colors sprites, rebuilt when the palette changes. */
  blobs: HTMLCanvasElement[] | null;
  blobsFresh: boolean;
  /** The text last laid out, what it came from and as which content, and its width at TEXT_REF_PX. */
  textFrom: string;
  textMax: number;
  text: string;
  textW: number;
}

const cssOf = (r: number, g: number, b: number): string =>
  `rgb(${(Math.min(1, Math.max(0, r)) * 255) | 0},${(Math.min(1, Math.max(0, g)) * 255) | 0},${(Math.min(1, Math.max(0, b)) * 255) | 0})`;

export function createScreens(scene: THREE.Scene): ScreenSet {
  const plane = new THREE.PlaneGeometry(1, 1);
  const screens = new Map<string, Screen>();

  function sync(stage: Stage): void {
    const ids = new Set<string>();
    for (const it of stage.items) {
      if (it.kind !== 'screen') continue;
      ids.add(it.id);
      let s = screens.get(it.id);
      if (!s) {
        const cv = document.createElement('canvas');
        const tex = new THREE.CanvasTexture(cv);
        const mesh = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: tex, fog: false }));
        scene.add(mesh);
        s = {
          cv, cx: cv.getContext('2d')!, tex, mesh, ar: 0, dark: false, p: null,
          pal: new Float32Array(9).fill(-1), css: ['', '', ''], bars: new Array<string>(SPECTRUM_BARS).fill(''),
          blobs: null, blobsFresh: false, textFrom: '\u0000', textMax: 0, text: '', textW: 0,
        };
        screens.set(it.id, s);
      }
      const ar = Math.round(((it.w ?? 1) / (it.h ?? 1)) * 20) / 20;
      if (ar !== s.ar) {
        // A new size needs a new texture: three allocates a texture's storage
        // once, so uploading a resized canvas into the old one fails.
        s.ar = ar;
        s.cv.width = CANVAS_W_PX;
        s.cv.height = Math.min(CANVAS_W_PX, Math.max(CANVAS_MIN_H_PX, Math.round(CANVAS_W_PX / ar)));
        s.tex.dispose();
        s.tex = new THREE.CanvasTexture(s.cv);
        s.mesh.material.map = s.tex;
        s.mesh.material.needsUpdate = true;
        s.dark = false;
        // Resizing a canvas resets its context, the font with it.
        s.textFrom = '\u0000';
      }
    }
    for (const [id, s] of screens) {
      if (ids.has(id)) continue;
      scene.remove(s.mesh);
      s.tex.dispose();
      s.mesh.material.dispose();
      screens.delete(id);
    }
  }

  function syncPalette(s: Screen, st: ScreenState): void {
    const P = st.palette, q = s.pal;
    if (q[0] === P[0].r && q[1] === P[0].g && q[2] === P[0].b && q[3] === P[1].r && q[4] === P[1].g
      && q[5] === P[1].b && q[6] === P[2].r && q[7] === P[2].g && q[8] === P[2].b) return;
    for (let k = 0; k < 3; k++) {
      q[k * 3] = P[k].r;
      q[k * 3 + 1] = P[k].g;
      q[k * 3 + 2] = P[k].b;
      s.css[k] = cssOf(P[k].r, P[k].g, P[k].b);
    }
    // The spectrum's bars run from the first colour to the second (mixHex).
    for (let i = 0; i < SPECTRUM_BARS; i++) {
      const t = i / (SPECTRUM_BARS - 1);
      s.bars[i] = cssOf(P[0].r + (P[1].r - P[0].r) * t, P[0].g + (P[1].g - P[0].g) * t, P[0].b + (P[1].b - P[0].b) * t);
    }
    s.blobsFresh = false;
  }

  /** A colour fading to clear from the centre: the mockup's radial gradient, drawn once and stamped. */
  function blobs(s: Screen): HTMLCanvasElement[] {
    if (!s.blobs) {
      s.blobs = [];
      for (let k = 0; k < 3; k++) {
        const c = document.createElement('canvas');
        c.width = c.height = BLOB_PX;
        s.blobs.push(c);
      }
    }
    if (!s.blobsFresh) {
      const r = BLOB_PX / 2;
      for (let k = 0; k < 3; k++) {
        const c = s.blobs[k].getContext('2d')!;
        c.clearRect(0, 0, BLOB_PX, BLOB_PX);
        const g = c.createRadialGradient(r, r, 0, r, r, r);
        g.addColorStop(0, s.css[k]);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, BLOB_PX, BLOB_PX);
      }
      s.blobsFresh = true;
    }
    return s.blobs;
  }

  function layoutText(s: Screen, from: string, max: number, upper: boolean): void {
    if (from === s.textFrom && max === s.textMax) return;
    s.textFrom = from;
    s.textMax = max;
    s.text = (upper ? from.toUpperCase() : from).slice(0, max);
    s.cx.font = TEXT_FONT;
    s.textW = s.cx.measureText(s.text).width;
  }

  /** textFit (L1112): as big as 42% of the screen's height, shrunk to 90% of its width, an offset ghost in the second colour. */
  function textFit(s: Screen, W: number, H: number, A: number, kick: number): void {
    const cx = s.cx;
    let fs = H * 0.42 * (1 + 0.06 * kick);
    const mw = (s.textW * fs) / TEXT_REF_PX;
    if (mw > W * 0.9) fs *= (W * 0.9) / mw;
    const k = fs / TEXT_REF_PX;
    cx.font = TEXT_FONT;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.fillStyle = s.css[1];
    cx.globalAlpha = A * 0.5;
    cx.setTransform(k, 0, 0, k, W / 2 + kick * 6, H / 2);
    cx.fillText(s.text, 0, 0);
    cx.fillStyle = s.css[0];
    cx.globalAlpha = A;
    cx.setTransform(k, 0, 0, k, W / 2, H / 2);
    cx.fillText(s.text, 0, 0);
    cx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function paint(it: StageItem, st: ScreenState, x: ScreenInputs): number {
    const s = screens.get(it.id);
    if (!s) return 0;
    s.mesh.position.set(it.x, it.y, it.z);
    s.mesh.rotation.set(0, it.yaw * DEG, 0);
    s.mesh.scale.set(it.w ?? 1, it.h ?? 1, 1);
    const content = st.content, br = st.dimmer, BL = x.blast;
    const cx = s.cx, W = s.cv.width, H = s.cv.height, A = Math.min(1, br);
    if ((br <= SCREEN_MIN_LEVEL || content === 'off') && BL <= 0) {
      if (!s.dark) {
        s.dark = true;
        cx.globalCompositeOperation = 'source-over';
        cx.globalAlpha = 1;
        cx.fillStyle = '#000';
        cx.fillRect(0, 0, W, H);
        s.tex.needsUpdate = true;
      }
      return 0;
    }
    s.dark = false;
    syncPalette(s, st);
    cx.globalCompositeOperation = 'source-over';
    cx.globalAlpha = 1;
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, W, H);
    if (br > SCREEN_MIN_LEVEL && content !== 'off') {
      cx.globalAlpha = A;
      switch (content) {
        case 'spectrum': {
          const bw = W / SPECTRUM_BARS;
          for (let i = 0; i < SPECTRUM_BARS; i++) {
            const h = Math.max(2, x.bands[i] * H * 0.9);
            cx.fillStyle = s.bars[i];
            cx.fillRect(i * bw + 1.5, H - h, bw - 3, h);
          }
          break;
        }
        case 'wave':
          // A wide faint stroke under a thin bright one, for each of two traces.
          for (let k = 0; k < 2; k++) {
            const amp = k ? 0.6 : 1, lw = k ? 2 : 3;
            cx.strokeStyle = s.css[k];
            cx.beginPath();
            for (let i = 0; i < WAVE_POINTS; i++) {
              const px = (i / (WAVE_POINTS - 1)) * W, py = H / 2 + x.wave[(i + k * 17) % WAVE_POINTS] * H * 0.46 * amp;
              if (i) cx.lineTo(px, py);
              else cx.moveTo(px, py);
            }
            cx.lineWidth = lw * 6;
            cx.globalAlpha = A * 0.3;
            cx.stroke();
            cx.lineWidth = lw * 1.6;
            cx.globalAlpha = A;
            cx.stroke();
          }
          break;
        case 'tunnel':
          for (let k = 0; k < 10; k++) {
            const z = (k / 10 + x.beat * 0.25) % 1, sc = z * z * 1.1;
            cx.strokeStyle = s.css[k % 2];
            cx.globalAlpha = A * z;
            cx.lineWidth = 1.5 + 6 * z * x.kick;
            cx.strokeRect(W / 2 - (W * sc) / 2, H / 2 - (H * sc) / 2, W * sc, H * sc);
          }
          break;
        case 'particles': {
          // A starfield flying at the viewer, faster with the energy and the kick.
          if (!s.p) {
            s.p = new Float32Array(PARTICLES * 3);
            for (let i = 0; i < PARTICLES; i++) {
              s.p[i * 3] = Math.random() * 2 - 1;
              s.p[i * 3 + 1] = Math.random() * 2 - 1;
              s.p[i * 3 + 2] = Math.random();
            }
          }
          const q = s.p, sp = (0.15 + 0.9 * x.energy + 0.8 * x.kick) * x.dtS;
          for (let i = 0; i < PARTICLES; i++) {
            const o = i * 3;
            q[o + 2] -= sp;
            if (q[o + 2] < 0.04) {
              q[o] = Math.random() * 2 - 1;
              q[o + 1] = Math.random() * 2 - 1;
              q[o + 2] = 1;
            }
            const px = W / 2 + (q[o] / q[o + 2]) * W * 0.18, py = H / 2 + (q[o + 1] / q[o + 2]) * H * 0.18, r = (1 - q[o + 2]) * 5.5 + 1;
            if (px < -5 || px > W + 5 || py < -5 || py > H + 5) continue;
            cx.fillStyle = s.css[i % 3];
            cx.fillRect(px - r, py - r, r * 2, r * 2);
          }
          break;
        }
        case 'logo':
          layoutText(s, it.text ?? '', LOGO_MAX_CHARS, false);
          textFit(s, W, H, A, x.kick);
          break;
        case 'title':
          // The playing song's title; the screen's own text until there is one.
          layoutText(s, x.title || (it.text ?? ''), TITLE_MAX_CHARS, true);
          textFit(s, W, H, A, x.kick);
          break;
        case 'album': {
          const b = blobs(s);
          cx.globalCompositeOperation = 'lighter';
          for (let k = 0; k < 3; k++) {
            const a = x.tS * 0.25 + k * 2.1, px = W * (0.5 + 0.32 * Math.cos(a)), py = H * (0.5 + 0.3 * Math.sin(a * 1.3));
            const r = Math.max(W, H) * (0.45 + 0.12 * x.bass);
            cx.drawImage(b[k], px - r, py - r, r * 2, r * 2);
          }
          cx.globalCompositeOperation = 'source-over';
          break;
        }
      }
    }
    if (BL > 0) {
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = BL * 0.8;
      cx.fillStyle = '#fff';
      cx.fillRect(0, 0, W, H);
    }
    s.tex.needsUpdate = true;
    return (br * (it.w ?? 0) * (it.h ?? 0)) / 100;
  }

  return {
    sync,
    paint,
    dispose() {
      for (const s of screens.values()) {
        scene.remove(s.mesh);
        s.tex.dispose();
        s.mesh.material.dispose();
      }
      screens.clear();
      plane.dispose();
    },
  };
}

import type { PaletteId } from './types';

// ── Stage palettes ─────────
export const PALS: Record<PaletteId, { name: string; c: [string, string, string] }> = {
  neon: { name: 'Neon', c: ['#ff3d6e', '#35c8ff', '#7dff5a'] },
  ice: { name: 'Ice', c: ['#3fb8ff', '#bdf3ff', '#1d5cff'] },
  gold: { name: 'Gold', c: ['#ffb52e', '#ff7a1a', '#fff1c2'] },
  blue: { name: 'Deep blue', c: ['#2f6bff', '#9fd0ff', '#1a2f8f'] },
  red: { name: 'Red and pink', c: ['#ff2a3d', '#ff4fd8', '#ff8a3d'] },
  white: { name: 'White and violet', c: ['#ffffff', '#7a6bff', '#c9d2ff'] },
  cyanpink: { name: 'Cyan and pink', c: ['#3ff0ff', '#ff3fb0', '#ffffff'] },
  acid: { name: 'Acid', c: ['#ff2bd6', '#3dff8a', '#ffe23d'] },
};

// ── Colour maths ─────────
// Ported from the mockup's hsl/hex2. The hue wraps: the 0.42 offsets below
// land past 1 for the later keys, and an unwrapped hue reads as a wrong colour.
function hslHex(h: number, s: number, l: number): string {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return '#' + [f(0), f(8), f(4)]
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0'))
    .join('');
}

// ── Key palette ─────────
/** A song's Camelot key (1A..12B) as three colours: the wheel position is the
 *  hue, so neighbouring keys look related, and major keys are brighter. Null
 *  for anything that is not a Camelot key (mockup keyInfo, L518). */
export function keyPalette(camelot: string): [string, string, string] | null {
  const m = /^(\d{1,2})([AB])$/.exec(camelot || '');
  if (!m) return null;
  const n = +m[1];
  if (n < 1 || n > 12) return null;
  const h = (n - 1) / 12;
  return m[2] === 'B'
    ? [hslHex(h, 1, 0.6), hslHex(h + 0.42, 1, 0.62), hslHex(h + 0.08, 0.85, 0.82)]
    : [hslHex(h, 1, 0.55), hslHex(h + 0.42, 1, 0.56), hslHex(h + 0.08, 0.9, 0.74)];
}

// ── Picking ─────────
/** The key wins, then the album art, then the stage's own palette. An album
 *  with fewer than three colours repeats from the start rather than leaving a
 *  hole that renders black. */
export function pickPalette(i: {
  key: string | null;
  album: string[] | null;
  stagePal: PaletteId;
}): [string, string, string] {
  const fromKey = i.key ? keyPalette(i.key) : null;
  if (fromKey) return fromKey;
  if (i.album && i.album.length > 0) {
    const a = i.album;
    return [a[0], a[1 % a.length], a[2 % a.length]];
  }
  return PALS[i.stagePal].c;
}

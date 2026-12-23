/*
 * Mixes the demo preset's Apple Loops arrangement into one AAC file, and
 * caches it, so captures run on real music instead of a synthesised tone.
 *
 * Why real music: the generated loop in shim.js photographs badly. Its
 * spectrum has a hard step at ~250 Hz where no record has one, the bars
 * visualiser draws a uniform wall, and with no musical key the enhancer and
 * the DJ have nothing to show. Apple Loops are played on real instruments,
 * ship on every Mac, and carry their own key and tempo.
 *
 * Output is cached under node_modules/.cache (gitignored, per checkout) and
 * keyed by the preset's AUDIO block, so a run only re-mixes when the
 * arrangement changes.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Interleaved float32 samples from a WAVE file afconvert wrote. */
function readWavF32(file) {
  const b = readFileSync(file);
  let o = 12;
  let channels = 2;
  while (o + 8 <= b.length) {
    const id = b.toString('latin1', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'fmt ') channels = b.readUInt16LE(o + 10);
    if (id === 'data') {
      const data = new Float32Array(b.buffer.slice(b.byteOffset + o + 8, b.byteOffset + o + 8 + size));
      return { channels, data };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no data chunk`);
}

function writeWavF32(file, sampleRate, L, R) {
  const n = L.length;
  const b = Buffer.alloc(44 + n * 8);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 8, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20); // IEEE float
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 8, 28);
  b.writeUInt16LE(8, 32);
  b.writeUInt16LE(32, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 8, 40);
  for (let i = 0; i < n; i++) {
    b.writeFloatLE(L[i], 44 + i * 8);
    b.writeFloatLE(R[i], 48 + i * 8);
  }
  writeFileSync(file, b);
}

/** Beats in a loop, from the CAF 'uuid' chunk Apple's tools write. */
function beatCount(file) {
  const b = readFileSync(file);
  let o = 8;
  while (o + 12 <= b.length) {
    const type = b.toString('latin1', o, o + 4);
    const size = Number(b.readBigInt64BE(o + 4));
    if (type === 'uuid') {
      const parts = b.toString('latin1', o + 28, o + 12 + size).split('\0');
      const i = parts.indexOf('beat count');
      if (i >= 0) return Number(parts[i + 1]);
    }
    if (size < 0) break;
    o += 12 + size;
  }
  return null;
}

/**
 * A shelving filter from the RBJ cookbook (slope 1), run in place over one
 * channel. Used to tilt the whole mix: see `tone` in preset.mjs.
 */
function shelve(x, sampleRate, kind, hz, db) {
  const A = 10 ** (db / 40);
  const w0 = (2 * Math.PI * hz) / sampleRate;
  const cos = Math.cos(w0);
  const k = 2 * Math.sqrt(A) * (Math.sin(w0) / 2) * Math.SQRT2;
  const s = kind === 'low' ? 1 : -1;
  const b0 = A * ((A + 1) - s * (A - 1) * cos + k);
  const b1 = s * 2 * A * ((A - 1) - s * (A + 1) * cos);
  const b2 = A * ((A + 1) - s * (A - 1) * cos - k);
  const a0 = (A + 1) + s * (A - 1) * cos + k;
  const a1 = -s * 2 * ((A - 1) + s * (A + 1) * cos);
  const a2 = (A + 1) + s * (A - 1) * cos - k;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
}

/**
 * A look-ahead peak limiter, in place, holding both channels under `ceiling`.
 * The gain reaches its floor before a peak arrives (forward-looking min over
 * LOOKAHEAD), is box-smoothed over the same span, which provably keeps it at
 * or under what every peak needs, then recovers over RELEASE.
 */
function limit(L, R, sampleRate, ceiling) {
  const LOOKAHEAD_S = 0.005;
  const RELEASE_S = 0.08;
  const n = L.length;
  const la = Math.round(LOOKAHEAD_S * sampleRate);
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const peak = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    need[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // need[i..i+la] minimum, by a monotonic deque walked from the end.
  const held = new Float32Array(n);
  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && need[dq[tail - 1]] >= need[i]) tail--;
    dq[tail++] = i;
    while (dq[head] > i + la) head++;
    held[i] = need[dq[head]];
  }
  const rel = 1 - Math.exp(-1 / (RELEASE_S * sampleRate));
  let sum = 0;
  let g = 1;
  for (let i = 0; i < n; i++) {
    sum += held[i];
    if (i > la) sum -= held[i - la - 1];
    const box = sum / Math.min(i + 1, la + 1);
    g = Math.min(box, g + (1 - g) * rel);
    L[i] *= g;
    R[i] *= g;
  }
}

/**
 * Returns the path of the mixed .m4a, building it if the cache has none.
 * Throws, naming the file, if a loop is missing: a silent fallback to the
 * synthesised tone would quietly bring back every flaw this exists to fix.
 */
export function buildDemoAudio(root, audio) {
  const key = createHash('sha1').update(JSON.stringify(audio)).digest('hex').slice(0, 12);
  const cacheDir = join(root, 'node_modules/.cache/av-demos');
  const out = join(cacheDir, `mix-${key}.m4a`);
  if (existsSync(out)) return out;
  mkdirSync(cacheDir, { recursive: true });

  const { sampleRate: SR, bpm, beatsPerBar } = audio;
  const samplesPerBeat = (60 / bpm) * SR;
  const barLen = Math.round(samplesPerBeat * beatsPerBar);
  const totalBars = audio.sections.reduce((n, s) => n + s.bars, 0);
  const total = barLen * totalBars;

  const tmp = join(cacheDir, `work-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  const decoded = {};
  try {
    for (const [name, part] of Object.entries(audio.parts)) {
      if (!existsSync(part.file)) throw new Error(`Apple Loop missing: ${part.file}`);
      const wav = join(tmp, `${name}.wav`);
      execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEF32@${SR}`, '-c', '2', part.file, wav]);
      const { channels, data } = readWavF32(wav);
      // Tile on the loop's musical length, not its file length: a loop's
      // file can carry a release tail past the last beat, and tiling on that
      // drifts the parts off the grid by a little more every repeat.
      const beats = beatCount(part.file);
      const frames = data.length / channels;
      const len = beats ? Math.min(frames, Math.round(beats * samplesPerBeat)) : frames;
      decoded[name] = { channels, data, len, gain: part.gain ?? 1 };
    }

    const L = new Float32Array(total);
    const R = new Float32Array(total);
    let bar = 0;
    for (const section of audio.sections) {
      const start = bar * barLen;
      const end = start + section.bars * barLen;
      for (const name of section.parts) {
        const p = decoded[name];
        if (!p) throw new Error(`section uses unknown part "${name}"`);
        for (let i = start; i < end; i++) {
          // Phase from the song's start, so a part that drops out and comes
          // back re-enters on the beat it would have been on.
          const j = (i % p.len) * p.channels;
          L[i] += p.data[j] * p.gain;
          R[i] += p.data[j + (p.channels > 1 ? 1 : 0)] * p.gain;
        }
      }
      bar += section.bars;
    }

    for (const [kind, shelf] of [['low', audio.tone?.lowShelf], ['high', audio.tone?.highShelf]]) {
      if (!shelf) continue;
      shelve(L, SR, kind, shelf.hz, shelf.db);
      shelve(R, SR, kind, shelf.hz, shelf.db);
    }

    // Peak-normalise to -1 dBFS. The app measures loudness itself, so the
    // level only has to be sane, not matched to anything.
    let peak = 0;
    for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const g = peak > 0 ? 10 ** (-1 / 20) / peak : 1;
    for (let i = 0; i < total; i++) { L[i] *= g; R[i] *= g; }

    // Then master it loud, the way a release is: drive into a limiter that
    // holds the same -1 dBFS peak.
    const drive = 10 ** ((audio.master?.driveDb ?? 0) / 20);
    if (drive !== 1) {
      for (let i = 0; i < total; i++) { L[i] *= drive; R[i] *= drive; }
      limit(L, R, SR, 10 ** (-1 / 20));
    }

    const mix = join(tmp, 'mix.wav');
    writeWavF32(mix, SR, L, R);
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '192000', mix, out]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return out;
}

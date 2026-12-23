# Stems Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A full-window Stems screen. It separates whatever is playing into vocals, drums, bass and other with a native Core ML helper. It plays the stem mix about 3.5 s behind live, and shifts everything timed to the song by the same delay.

**Architecture:** A new Swift helper, `avstems`, runs HT-Demucs on 7.8 s windows every 2 s. It returns stems indexed by the capture's own frame clock. One AudioWorklet (`stems-player`) sends capture blocks through main to the helper. It plays the returned stems exactly D frames late, alongside a D-delayed copy of the raw input that feeds the measurement taps. "Heard playback" is a pure delay line over Spotify snapshots. It replaces live playback for every consumer timed to the song.

**Tech Stack:** Electron 33, React 19, TypeScript, Web Audio AudioWorklet, Swift with Core ML and AVFoundation (macOS 15+), check scripts driven by tsc, esbuild and hidden Electron windows.

**Spec:** `docs/superpowers/specs/2026-12-23-stems-screen-design.md`, approved 2026-12-23. Spike baseline: `CLAUDE_CHANGES/stems-spike/`, gitignored and present in this worktree. Its `bench.swift` is the reference for the Core ML calls and MLMultiArray strides. Its `README.md` holds the full benchmark tables.

## Global Constraints

- **Platform:** Apple Silicon with macOS 15 or later only. The Stems button is hidden elsewhere. `avstems` reports `unsupported-arch` on x86_64 and `unsupported-os` before macOS 15.
- **Model file:** `htdemucs.mlpackage.zip` from `slaughters85j/htdemucs-coreml`, commit `a914c0702e346a969b1099991f93b3fceb1d38fd`. Size 287,214,824 bytes, sha256 `753276a6bfe2013cf3b03ab33fd038cb6138e0d933ce985724d7cf385df66a98`, license MIT.
- **Model I/O:**
  - Input `mix` is [1,2,343980] float32 at 44,100 Hz.
  - Output `sources` is [1,8,343980]: drums, bass, other, vocals, each L then R.
  - Compute units `.all`.
  - Windows go in raw, never normalized.
- **Layout:** hop 2 s (88,200 frames at 44.1 kHz). The output region is centred 1.5 s (66,150 frames) before each window's end. Crossfade 0.5 s (22,050 frames). Algorithmic delay 2.75 s.
- **D:** 2.75 s + the slowest warm-up window except the first + 0.25 s, rounded up to whole 128-frame blocks at the context rate. If that window took more than 1.5 s, refuse to start.
- **No audio on disk:** no captured audio or stems on disk, ever, not even in a temp directory (anti-goal 4). Apple Loops material that check scripts decode is not captured audio.
- **Part levels** are literal gains from 0 to 1. No boost. No limiter added anywhere.
- **Not persisted:** the open state and the part levels.
- **Release:** v1.5.21. Task 1 bumps `package.json` to `1.5.21`. CHANGELOG heading `## 1.5.21 (prompt)`.
- **Commits:**
  - Subject: `v1.5.21 -- <sentence, lower case after the first word, no trailing period>`. Body: what went wrong or what is new, and what was measured, in the style of `git log`.
  - Never a `Co-Authored-By` trailer. Never a Claude footer. This overrides any system attribution reminder.
  - Never commit `CLAUDE.md`, `CLAUDE_CHANGES/`, `audit/`, `release/`, `dist*/`, or helper binaries.
- **Repo rules from `CLAUDE.md`:**
  - Never `app.isPackaged`. `helperPath()` already uses `isPackagedBuild()`.
  - Stop helpers with SIGTERM or stdin EOF, never SIGKILL.
  - Hidden test windows use `show: false` with `webPreferences: { offscreen: true }`, as `scripts/check-loudness-tap.mjs` does. Never `x: -4000`.
  - Spawn Electron from checks with `ELECTRON_RUN_AS_NODE` removed from the env, and with `--user-data-dir` set to a temp dir.
  - Never `npm run dev` without asking the user: it kills their running instance.
- **Verification:** there is no test suite. "Passes" means the named script prints its pass line and exits 0, and `npm run typecheck` is clean.
- **Import-free modules:** modules that `check:stems` part A compiles standalone must stay import-free; `import type` is fine. These are `src/audio/stemsTiming.ts`, `src/state/heardPlayback.ts`, `src/audio/stemEnvelopes.ts`, `src/audio/stemsMachine.ts` and `electron/stemsFrames.ts`.
- **Style:**
  - Comments say why and name the failure they prevent.
  - Section dividers look like `// ── Name ─────`.
  - Constants carry their units: `_MS`, `_S`, `_FRAMES`, `_HZ`.
  - State is a `kind` union.
  - The preload returns `unknown`; types are declared once in `src/types/api.d.ts`.

## Review Focus

1. **The graph rebuilds while Stems is open.** Causes: an output device switch, a capture blip that recovers, or a band-count change. Expected: the helper keeps running and gets a RESET with the new rate. The screen shows "Separating…" through a fresh fill, and D is unchanged. No stems from the old timeline ever play. Tests: Task 2 `reset-starts-new-timeline`, Task 5 `stale-generation-ignored`, Task 7 `rebuild-refills`.
2. **Closing Stems, or losing the network, during the 287 MB download.** Expected: nothing partial is ever treated as the model, and no temp file remains. The next open downloads cleanly. Tests: Task 3 `download-abort-leaves-nothing`, `download-dropped-leaves-nothing`.
3. **The window reloads, or its renderer goes away, while Stems is open.** Expected: the helper stops within 2 s, so nothing keeps the GPU busy. Tests: Task 3 `reload-stops-helper`, `destroy-stops-helper`.
4. **Opening Stems a second time in the same session.** Expected:
   - levels are back at unity, and D is measured again;
   - the routing is not doubled, and no live copy leaks into the delayed sound.

   Tests: Task 6 `rewire-not-doubled`, Task 7 `reopen-resets`.
5. **Clicking Stems with no audio source, or with Live off.** Expected: the button is disabled with a reason, because the stem mix would not be heard and the shifted lyrics would lag what is heard. Test: Task 7 `button-state`.

---

## How `check:stems` is organised

One script, `scripts/check-stems.mjs`, run as `npm run check:stems -- [--only A,C] [--model-dir <dir>] [--fetch-model]`. By default it runs every part in order. Each part prints `part <X> ok`. A failed assertion prints `part <X> FAILED: <test name>: <detail>` and exits 1. A part whose prerequisite is missing fails, naming the fix; it never skips. The whole check is silent: no part opens an audio device.

| Part | Covers | Added in |
|---|---|---|
| A | Import-free modules, compiled standalone with `tsc` and run under node | Tasks 1, 3, 7 |
| B | `avstems --passthrough` over stdin and stdout | Task 2 |
| C | `avstems` with the real model on Apple Loops mixes | Task 4 |
| D | Player worklet and wiring, in an `OfflineAudioContext` in a hidden Electron window | Tasks 5, 6 |
| E | Model download under node, and the helper supervisor in real Electron main | Task 3 |

---

### Task 1: Timing, mix, heard-playback and envelope maths, with `check:stems` part A

**Files:**
- Create: `src/audio/stemsTiming.ts`, `src/state/heardPlayback.ts`, `src/audio/stemEnvelopes.ts`, `scripts/check-stems.mjs`
- Modify: `package.json`: `"version": "1.5.21"`, and the script `"check:stems": "node scripts/check-stems.mjs"` after `check:tap`

**Interfaces:**
- Produces, `src/audio/stemsTiming.ts`:
  - Constants: `SEPARATION_RATE_HZ = 44100`, `WINDOW_FRAMES = 343980`, `ALGORITHMIC_DELAY_S = 2.75`, `SAFETY_S = 0.25`, `MAX_WINDOW_MS = 1500`, `RENDER_QUANTUM_FRAMES = 128`, `INPUT_BATCH_FRAMES = 2048`, `ENVELOPE_INTERVAL_MS = 10`, `ENVELOPE_POINTS_PER_POST = 5`, `GAIN_RAMP_S = 0.02`, `WARMUP_WINDOWS = 4`.
  - `STEM_ORDER = ['drums', 'bass', 'other', 'vocals'] as const` is the wire and model order. `STEM_DISPLAY_ORDER = ['vocals', 'drums', 'bass', 'other'] as const` is the screen order. `type StemName = (typeof STEM_ORDER)[number]`.
  - `type StemsDelay = { kind: 'ok'; delayS: number; slowestMs: number } | { kind: 'too-slow'; slowestMs: number }`
  - `computeStemsDelay(warmupMs: readonly number[]): StemsDelay`
  - `delayFrames(delayS: number, sampleRate: number): number`
  - `interface StemPart { level: number; solo: boolean; mute: boolean }`, `type StemMix = Record<StemName, StemPart>`, `UNITY_MIX: StemMix`
  - `effectiveGains(mix: StemMix): { gains: [number, number, number, number]; unity: boolean }`, with gains in STEM_ORDER
- Produces, `src/state/heardPlayback.ts`:
  - `interface Timed<T> { value: T; receivedAtMs: number }`
  - `HEARD_HISTORY_MS = 15000`, `SEEK_LOCKOUT_MS = 1100`
  - `entryAt<T>(history: readonly Timed<T>[], atMs: number): Timed<T> | null`
  - `pruneBefore<T>(history: readonly Timed<T>[], cutoffMs: number): Timed<T>[]`
  - `progressAt(s: { progress_ms: number; is_playing: boolean; item: { duration_ms: number } | null }, receivedAtMs: number, atMs: number): number`
  - `nextChangeMs<T>(history: readonly Timed<T>[], delayMs: number, nowMs: number): number | null`
  - `seekPending(seekSentAtMs: number, heardReceivedAtMs: number): boolean`
- Produces, `src/audio/stemEnvelopes.ts`:
  - `interface EnvelopeRing { lanes: Float32Array[]; head: number; count: number; capacity: number }`
  - `createEnvelopeRing(seconds: number, intervalMs: number): EnvelopeRing`, with four lanes in STEM_ORDER
  - `pushEnvelope(ring: EnvelopeRing, pointMajor: Float32Array): void`. Point p of stem s is at index `p * 4 + s`.
  - `laneValue(ring: EnvelopeRing, stem: number, age: number): number`. Age 0 is the newest point. Returns 0 beyond `count`.

- [ ] **Step 1: Write part A of `scripts/check-stems.mjs`**

Set up the argument parsing and part runner described above. For compiling, copy the mechanics of `scripts/check-enhancer.mjs:86-121`:
- `npx tsc <files> --outDir <tmp>/out --rootDir . --module esnext --target es2022 --moduleResolution bundler`
- an ESM `package.json` in the out dir
- dynamic `import()`

Use `--rootDir .`, not `src`, because `electron/stemsFrames.ts` joins part A in Task 3. `withPart(mix, name, patch)` is a test helper that spreads `patch` into one part.

```js
// stemsTiming
eq(computeStemsDelay([1670, 520, 510, 530]), { kind: 'ok', delayS: 3.53, slowestMs: 530 }, 1e-9);
eq(computeStemsDelay([1700, 1500, 500, 500]), { kind: 'ok', delayS: 4.5, slowestMs: 1500 }, 1e-9);
eq(computeStemsDelay([12900, 1600, 500, 500]), { kind: 'too-slow', slowestMs: 1600 });
eq(computeStemsDelay([900]), { kind: 'too-slow', slowestMs: Infinity }); // nothing measured: never guess D
eq(delayFrames(3.53, 48000), 169472);
eq(delayFrames(3.53, 44100), 155776);
eq(delayFrames(2.5, 51200), 128000); // an exact multiple stays put
eq(effectiveGains(UNITY_MIX), { gains: [1, 1, 1, 1], unity: true });
eq(effectiveGains(withPart(UNITY_MIX, 'vocals', { solo: true })), { gains: [0, 0, 0, 1], unity: false });
eq(effectiveGains(withPart(withPart(UNITY_MIX, 'vocals', { solo: true }), 'drums', { solo: true })), { gains: [1, 0, 0, 1], unity: false });
eq(effectiveGains(withPart(UNITY_MIX, 'drums', { mute: true })), { gains: [0, 1, 1, 1], unity: false });
eq(effectiveGains(withPart(UNITY_MIX, 'vocals', { solo: true, mute: true })), { gains: [0, 0, 0, 0], unity: false });
eq(effectiveGains(withPart(UNITY_MIX, 'other', { level: 0.5 })), { gains: [1, 1, 0.5, 1], unity: false });
eq(effectiveGains(withPart(withPart(UNITY_MIX, 'bass', { level: 0.25 }), 'bass', { solo: true })), { gains: [0, 0.25, 0, 0], unity: false });

// heardPlayback: the snapshot at now − D, and a track change landing D later
const A = { id: 'A' }, B = { id: 'B' };
const h = [{ value: A, receivedAtMs: 0 }, { value: B, receivedAtMs: 10000 }];
eq(entryAt(h, 12000 - 3500).value, A);
eq(entryAt(h, 13500 - 3500).value, B);
eq(nextChangeMs(h, 3500, 12000), 13500);
eq(nextChangeMs(h, 3500, 13500), null);
eq(nextChangeMs(h, 0, 5000), 10000);
eq(entryAt(h, -1).value, A);  // nothing old enough: the oldest stands in
eq(entryAt([], 0), null);
eq(pruneBefore(h, 9000).map((e) => e.value), [A, B]);  // keeps the entry in effect at the cutoff
eq(pruneBefore(h, 10000).map((e) => e.value), [B]);
eq(pruneBefore([...h, { value: A, receivedAtMs: 20000 }], 15000).map((e) => e.value), [B, A]);
const snap = { progress_ms: 60000, is_playing: true, item: { duration_ms: 200000 } };
eq(progressAt(snap, 1000, 4500), 63500);
eq(progressAt({ ...snap, is_playing: false }, 1000, 4500), 60000);
eq(progressAt({ ...snap, progress_ms: 199000 }, 1000, 4500), 200000);  // clamped to the duration
eq(progressAt({ ...snap, item: null }, 1000, 4500), 63500);
eq(seekPending(5000, 4000), true);
eq(seekPending(5000, 6000), true);   // a poll in flight at the seek can still carry the old position
eq(seekPending(5000, 6100), false);

// stemEnvelopes
const ring = createEnvelopeRing(30, 10);
eq(ring.capacity, 3000);
pushEnvelope(ring, new Float32Array(3005 * 4).map((_, i) => Math.floor(i / 4) + (i % 4) / 10));
eq(ring.count, 3000);
near(laneValue(ring, 0, 0), 3004, 1e-3);
near(laneValue(ring, 3, 0), 3004.3, 1e-3);
near(laneValue(ring, 0, 2999), 5, 1e-3);
eq(laneValue(ring, 0, 3000), 0);
```

- [ ] **Step 2: Run part A and watch it fail**

Run: `npm run check:stems -- --only A`
Expected: it exits 1, and tsc reports `src/audio/stemsTiming.ts` not found.

- [ ] **Step 3: Implement the three modules**

- `computeStemsDelay`: drop index 0. `slowest` is the max of the rest, or `Infinity` when none remain. Return `too-slow` when `slowest > MAX_WINDOW_MS`. Otherwise `delayS = ALGORITHMIC_DELAY_S + slowest / 1000 + SAFETY_S`.
- `delayFrames`: `Math.ceil((delayS * sampleRate) / RENDER_QUANTUM_FRAMES) * RENDER_QUANTUM_FRAMES`.
- `effectiveGains`: a part is audible when it is not muted and either no part is soloed or it is soloed. Its gain is `level` when audible, else 0. `unity` holds when all four gains are exactly 1.
- `seekPending`: true while `heardReceivedAtMs < seekSentAtMs + SEEK_LOCKOUT_MS`.

- [ ] **Step 4: Run part A and watch it pass**

Run: `npm run check:stems -- --only A && npm run typecheck`
Expected: `part A ok`, then a clean typecheck.

- [ ] **Step 5: Commit, with the spec and this plan**

Run `git tag | sort -V | tail -3` first. If `v1.5.21` is listed, stop and tell the user: the version has already shipped.

```bash
git add src/audio/stemsTiming.ts src/state/heardPlayback.ts src/audio/stemEnvelopes.ts scripts/check-stems.mjs package.json \
  docs/superpowers/specs/2026-12-23-stems-screen-design.md docs/superpowers/plans/2026-12-23-stems-screen.md
git commit -m "v1.5.21 -- Add the delay, mix and heard-playback maths for the Stems screen"
```

---

### Task 2: The `avstems` helper in passthrough mode, with part B

Passthrough replaces Core ML with fixed gains. The protocol, windowing, crossfade assembly, resampling and lifecycle are then all testable exactly, without the model.

**Files:**
- Create: `build/helpers/avstems.swift`
- Modify:
  - `scripts/build-helper.sh`: add `avstems` to `for name in avvolume avwindow avtap`.
  - `.gitignore`: add `/build/helpers/avstems` beside the other helper binaries (lines 53-56).
  - `package.json`: add `"avstems"` to the `build/helpers` extraResources filter.
  - `electron/deviceVolume.ts:141`: widen `helperPath`'s name union with `'avstems'`.
  - `scripts/check-stems.mjs`: add part B.

**Interfaces:**
- Produces, the command line: `avstems run (--model <dir> | --passthrough) [--warmup <n>]`. `--warmup` defaults to 4.
- Produces, the frame protocol. Task 3 mirrors it in TypeScript. Every frame is `[u8 type][u32 LE payload length][payload]`, and all numbers are little-endian.

  | Type | Direction | Payload |
  |---|---|---|
  | `0x02` RESET | in | `[f64 sampleRate][u32 generation]`. Must precede any AUDIO. Starts a new timeline: drop buffered input, queued windows and converter state. The next AUDIO's start frame is the origin. |
  | `0x01` AUDIO | in | `[f64 startFrame][f32 interleaved L,R …]` at the context rate. Each start frame must equal the previous one plus its frame count. |
  | `0x81` STEMS | out | `[u32 generation][f64 startFrame][u32 frames][f32 planar: 8 planes × frames]`. Planes run in STEM_ORDER, each L then R, at the context rate, on the same frame indices. |
  | `0x82` STATUS | out | UTF-8 JSON: `{"ready":true,"warmupMs":[…]}`, `{"window":<n>,"ms":<x>}` or `{"error":"<code>","message":"…"}`. Codes: `unsupported-arch`, `unsupported-os`, `model`, `protocol`. |

- Produces, behaviour:
  - On x86_64 (`#if arch(x86_64)`), or before macOS 15, it writes the matching error STATUS and exits 1, in both modes.
  - In passthrough, source i is `k[i] × mix`, with `k = [0.1, 0.2, 0.3, 0.4]` in STEM_ORDER.
  - Warm-up runs `--warmup` windows of silence through the compute path, then reports `ready`.
  - Every window reports its `window` timing.
  - It exits 0 on stdin EOF. SIGTERM's default action is enough, because the helper holds no OS-level state.
  - An error STATUS is followed by exit 1.

The windowing and assembly algorithm is not determined by the tests. All values are 44.1 kHz frames counted from the timeline's origin:

```
H = 88200, d = 66150, X = 22050, a = H/2 − X/2 = 33075, b = H/2 + X/2 = 55125
window w (w = 1, 2, …) covers [w·H − 343980, w·H), zero before frame 0; it runs once input reaches w·H
its weight: 0 below w·H−d−b, rising linearly to 1 at w·H−d−a, 1 until w·H−d+a, falling linearly to 0 at w·H−d+b
after window w, frames [w·H−d−b, w·H−d+a) are final, because the weights of w−1 and w sum to 1 there: emit those ≥ 0
```

- Input path: one stereo `AVAudioConverter` resamples from the context rate to 44.1 kHz.
- Output path: four stereo converters resample back. Above 2 channels, `AVAudioFormat` needs a channel layout, so use four stereo converters rather than one 8-channel one. Skip conversion entirely when the rate is 44100.
- Feed the converters through the input-block API, returning `.noDataNow` when buffered input runs out, so each keeps its filter state between calls.
- Choose the prime method that makes `passthrough-exact` pass at 48 kHz. Record which method in a comment, with the measured error.
- A STEMS frame's start is the origin plus the context frames already emitted in this generation.
- Run compute on one serial queue, so stdin keeps being read.
- Write every frame through one serial writer, so frames never interleave.
- Keep only the last `WINDOW_FRAMES + H` frames of 44.1 kHz input.

- [ ] **Step 1: Write part B**

Part B needs `build/helpers/avstems`. If the binary is missing, fail with `run: bash scripts/build-helper.sh`.

The signal: `L = Σ a_j sin(2π f_j t + φ_j)` with `f = [110, 440, 1234.5, 5000, 15000]` Hz, `a = [0.2, 0.15, 0.1, 0.05, 0.02]` and `φ_j = j`. R uses the same terms with `φ_j + π/3`. Send it in 2048-frame AUDIO frames, 0.5 s at a time. After each 0.5 s step, wait until the helper has written nothing for 100 ms, then record F, the frames sent so far, and E, the end of the stems received.

For each rate R in `[44100, 48000, 96000]`, use generation 1, origin 1,234,567 and 20 s of signal:
- `ready-reported`: the first STATUS is `ready` with 4 `warmupMs` entries.
- `contiguous`: the generation-1 STEMS frames tile `[1234567, …)` with no gap and no overlap.
- `passthrough-exact`: stem i equals `k[i] × input` at the same frame index.
  - At 44.1 kHz the max abs error is ≤ 1e-5 everywhere.
  - At 48 and 96 kHz the error power is ≤ −40 dB relative to the stem's power, excluding the first and last 0.1 s.
- `lag-bounded`: at every step, `E ≤ F`, because stems never come back for frames not yet sent. Also `F − E ≤ ceil(2.75 × R) + 512`.

Once each:
- `reset-starts-new-timeline` (Review Focus 1):
  1. At 48 kHz, send 5 s (generation 1, origin 1,234,567).
  2. Send RESET(44100, generation 2), then 6 s of a second signal (`φ_j = 2j`) from origin 0.
  3. Assert: the generation-2 frames tile `[0, …)`, and stem i equals `k[i] ×` the second signal within 1e-5.
  4. Assert: no generation-1 frame arrives after the first generation-2 frame.
- `audio-before-reset-is-refused`: STATUS error `protocol`, exit code 1.
- `gap-is-refused`: an AUDIO frame whose start skips 128 frames gets STATUS error `protocol`, exit code 1.
- `exits-on-eof`: the process exits within 2000 ms of stdin closing.
- `exits-on-sigterm`: the process exits within 2000 ms of SIGTERM.

- [ ] **Step 2: Run part B and watch it fail**

Run: `npm run check:stems -- --only B`
Expected: `part B FAILED`, with the missing-binary message.

- [ ] **Step 3: Implement `avstems.swift` and the packaging changes**

Follow the Interfaces block. Model loading is Task 4: for now, `--model` reports `{"error":"model","message":"not implemented"}`.

- [ ] **Step 4: Build, then run parts A and B**

Run: `bash scripts/build-helper.sh && lipo -archs build/helpers/avstems && npm run check:stems -- --only A,B`
Expected: `x86_64 arm64`, then `part A ok` and `part B ok`.

- [ ] **Step 5: Commit**

```bash
git add build/helpers/avstems.swift scripts/build-helper.sh .gitignore package.json electron/deviceVolume.ts scripts/check-stems.mjs
git commit -m "v1.5.21 -- Add the avstems helper's protocol, windowing and resampling, checked in passthrough"
```

---

### Task 3: Main process: frame codec, model download, helper supervisor and IPC, with parts A and E

**Files:**
- Create:
  - `electron/stemsFrames.ts`: import-free.
  - `electron/stemsModel.ts`: node built-ins only, no `electron` import, so the check can run it under node.
  - `electron/stemsHelper.ts`
- Modify:
  - `electron/main.ts`: IPC handlers beside the `captureTap` ones (around line 911), and a stop on quit.
  - `electron/preload.ts`: a `stems` namespace beside `captureTap` (around line 92).
  - `src/types/api.d.ts`: `StemsHelperState`, and `stems` on the API.
  - `scripts/check-stems.mjs`: frame tests in part A, and part E.

**Interfaces:**
- Produces, `electron/stemsFrames.ts`:
  - `FRAME_AUDIO = 0x01`, `FRAME_RESET = 0x02`, `FRAME_STEMS = 0x81`, `FRAME_STATUS = 0x82`, `FRAME_HEADER_BYTES = 5`
  - `encodeReset(sampleRate: number, generation: number): Uint8Array`, `encodeAudio(startFrame: number, interleaved: Float32Array): Uint8Array`
  - `type StemsStatus = { ready: true; warmupMs: number[] } | { window: number; ms: number } | { error: string; message: string }`
  - `type StemsFrame = { kind: 'stems'; generation: number; startFrame: number; frames: number; planar: Float32Array } | { kind: 'status'; status: StemsStatus }`
  - `class FrameReader { push(chunk: Uint8Array): StemsFrame[] }`. It handles frames split across chunks and several frames in one chunk. It copies floats into a fresh `Float32Array`, because a chunk's byteOffset need not be 4-aligned.
- Produces, `electron/stemsModel.ts`:
  - `MODEL_URL = 'https://github.com/omkarxpatel/Electron/releases/download/models-htdemucs-1/htdemucs.mlpackage.zip'`
  - `MODEL_SOURCE_URL = 'https://huggingface.co/slaughters85j/htdemucs-coreml/resolve/a914c0702e346a969b1099991f93b3fceb1d38fd/htdemucs.mlpackage.zip'`
  - `MODEL_SHA256 = '753276a6bfe2013cf3b03ab33fd038cb6138e0d933ce985724d7cf385df66a98'`, `MODEL_BYTES = 287214824`
  - `ensureStemsModel(o: { dir: string; url: string; sha256: string; bytes: number; fetchImpl: typeof fetch; signal: AbortSignal; onProgress: (receivedBytes: number, totalBytes: number) => void }): Promise<void>`
    1. It returns at once when `<dir>/htdemucs.sha256` holds `o.sha256`, and `<dir>/htdemucs.mlmodelc` or `<dir>/htdemucs.mlpackage` exists.
    2. Otherwise it streams to `<dir>.zip.part`, hashing as it writes, with progress at most every 250 ms.
    3. On abort, a network error, a byte-count mismatch or a sha mismatch, it deletes the part file and rejects. A mismatch is never unpacked; this is the `updateInstaller.ts` rule.
    4. On success: `ditto -x -k <part> <dir>.partial`, `rm -rf <dir>`, rename `<dir>.partial` to `<dir>`, write the marker, delete the part file.
- Produces, `electron/stemsHelper.ts`:
  - `type StemsHelperState = { kind: 'idle' } | { kind: 'downloading'; receivedBytes: number; totalBytes: number } | { kind: 'starting' } | { kind: 'ready'; warmupMs: number[] } | { kind: 'unsupported'; reason: string } | { kind: 'failed'; message: string }`. It is mirrored in `src/types/api.d.ts`.
  - `interface StemsSupervisorDeps { helperPath: string; helperArgs: string[]; ensureModel(signal: AbortSignal, onProgress: (receivedBytes: number, totalBytes: number) => void): Promise<void> }`
  - `createStemsSupervisor(deps): StemsSupervisor` with `open(owner: WebContents)`, `close(owner: WebContents)`, `reset(owner, sampleRate, generation)`, `pushAudio(owner, startFrame, interleaved: Float32Array)`, `getState(): StemsHelperState`, `helperPid(): number | null` and `stopAll(): void`.
  - Spawn, read and stop exactly as `electron/captureTap.ts` does:
    - stdio `['pipe', 'pipe', 'ignore']`; listen on `'close'`, not `'exit'`;
    - SIGTERM, never SIGKILL; no restart.
  - The owner hold copies `main.ts:911-965`. The supervisor closes on the owner's `destroyed`, on `render-process-gone`, and on main-frame `did-start-navigation`.
  - `open` while already open is a no-op that re-sends the current state.
  - STATUS mapping:
    - `unsupported-arch` → unsupported "Stems needs a Mac with Apple silicon".
    - `unsupported-os` → unsupported "Stems needs macOS 15 or later".
    - `model` → failed "The separation model could not be loaded".
    - `protocol` → failed with "Separation stopped: " plus the helper's message.
    - Window timings are dropped.
  - Other failures:
    - An exit nobody asked for → failed "Separation stopped unexpectedly".
    - A download failure → failed "Could not download the separation model".
    - An abort caused by `close` → idle.
  - State goes to the owner as `stems:state`. Stems go as `stems:stems` with `(generation, startFrame, frames, planar)`.
- Produces, IPC and preload: `window.api.stems`:
  - `supported: boolean`. The preload computes it as `process.arch === 'arm64' && Number(process.getSystemVersion().split('.')[0]) >= 15`.
  - `open(): Promise<unknown>` (invoke `stems:open`) and `close(): Promise<unknown>` (invoke `stems:close`).
  - `reset(sampleRate: number, generation: number): void` (send `stems:reset`) and `audio(startFrame: number, data: Float32Array): void` (send `stems:audio`).
  - `onState(cb: (s: unknown) => void): () => void` and `onStems(cb: (generation: number, startFrame: number, frames: number, planar: Float32Array) => void): () => void`. Both use the `ipcRenderer.on`/`off` wrapper pattern from `captureTap.onState`.
- Produces, main's wiring: `createStemsSupervisor({ helperPath: helperPath('avstems'), helperArgs: ['run', '--model', dir], ensureModel: (signal, onProgress) => ensureStemsModel({ dir, url: MODEL_URL, sha256: MODEL_SHA256, bytes: MODEL_BYTES, fetchImpl: net.fetch, signal, onProgress }) })`, with `dir = path.join(app.getPath('userData'), 'models', 'htdemucs')`. Call `stopAll()` on quit, beside the existing helper stops.

- [ ] **Step 1: Write the new part A and part E tests**

Part A, frames:
- `encodeAudio(1234567, new Float32Array([0.5, -0.5]))` is 21 bytes: type `0x01`, length 16, f64 1234567, then f32 0.5 and −0.5.
- `encodeReset(48000, 7)` is 17 bytes.
- A hand-built STEMS frame (generation 7, start 96000, 2 frames, 16 known floats) followed by a STATUS `{"ready":true,"warmupMs":[1,2]}`, pushed into `FrameReader` in 3-byte chunks, yields exactly those two frames.
- `unaligned-floats`: the same bytes pushed as a `Uint8Array` view at byteOffset 1 decode the same floats.

Part E runs under node. Bundle `electron/stemsModel.ts` with `node_modules/.bin/esbuild --bundle --platform=node --format=esm`. A local `http.createServer` serves a zip made with `ditto -c -k --keepParent` from a directory holding `htdemucs.mlpackage/Manifest.json`. The server counts requests. Pass global `fetch` as `fetchImpl`.
- `download-installs`: `<dir>/htdemucs.mlpackage/Manifest.json` and the marker exist, no `.zip.part` remains, and the last progress call is `(bytes, bytes)`.
- `download-is-cached`: a second call makes no request.
- `download-mismatch-discarded`: with a wrong sha256 it rejects. Neither `<dir>` nor the part file exists.
- `download-abort-leaves-nothing` (Review Focus 2): the server writes 64 KB and then stalls. Abort after the first progress call. It rejects with an `AbortError`, and no dir, part file or marker exists. A following call against a normal server succeeds.
- `download-dropped-leaves-nothing` (Review Focus 2): the server destroys the socket halfway. It rejects, and nothing is left.

Part E also boots real Electron. Copy the pattern of `scripts/check-presence.mjs:39-71,201-203`: bundle `electron/stemsHelper.ts` with `--bundle --platform=node --format=cjs --external:electron`, and require it from a generated main script that prints `__RESULTS__`. Use `deps = { helperPath: 'build/helpers/avstems', helperArgs: ['run', '--passthrough'], ensureModel: async () => {} }`. The owner is a hidden `BrowserWindow({ show: false, webPreferences: { offscreen: true } })` on `about:blank`. "Exits" means `process.kill(pid, 0)` throws `ESRCH`.
- `close-stops-helper`: open, wait for `ready`, close. The pid exits within 2000 ms, and the state is `idle`.
- `open-twice-one-helper`: open, then open again. `helperPid()` is unchanged, and `pgrep -f 'avstems run --passthrough'` finds exactly one process.
- `reload-stops-helper` (Review Focus 3): open, wait for `ready`, then `win.webContents.reload()`. The pid exits within 2000 ms.
- `destroy-stops-helper` (Review Focus 3): open, wait for `ready`, then `win.destroy()`. The pid exits within 2000 ms.
- `unexpected-exit-reports-failed`: open, wait for `ready`, then the test sends the pid SIGTERM. The state becomes failed "Separation stopped unexpectedly", `helperPid()` returns null, and no new process appears within 1000 ms.

- [ ] **Step 2: Run them and watch them fail**

Run: `npm run check:stems -- --only A,E`
Expected: part A fails, because tsc cannot find `electron/stemsFrames.ts`.

- [ ] **Step 3: Implement the three modules, the IPC handlers, the preload namespace and the types**

Follow the Interfaces block.

- [ ] **Step 4: Run them and watch them pass**

Run: `npm run check:stems -- --only A,B,E && npm run typecheck`
Expected: `part A ok`, `part B ok`, `part E ok`, then a clean typecheck.

- [ ] **Step 5: Commit**

```bash
git add electron/stemsFrames.ts electron/stemsModel.ts electron/stemsHelper.ts electron/main.ts electron/preload.ts src/types/api.d.ts scripts/check-stems.mjs
git commit -m "v1.5.21 -- Download the separation model and supervise avstems from main"
```

---

### Task 4: Core ML separation and warm-up in `avstems`, with part C

**Files:**
- Modify: `build/helpers/avstems.swift`, `scripts/check-stems.mjs` (part C, and the `--fetch-model` flag)

**Interfaces:**
- Consumes: `ensureStemsModel`, `MODEL_SOURCE_URL`, `MODEL_SHA256` and `MODEL_BYTES` (Task 3); `computeStemsDelay` (Task 1).
- Produces, the behaviour of `avstems run --model <dir>`:
  - **Load:** if `<dir>/htdemucs.mlmodelc` exists, load it. Otherwise compile `<dir>/htdemucs.mlpackage` with `MLModel.compileModel(at:)`, move the result to `<dir>/htdemucs.mlmodelc`, and delete the `.mlpackage`, so 405 MB stays on disk rather than 810 MB.
  - **Configuration:** `MLModelConfiguration().computeUnits = .all`.
  - **Load failure:** STATUS `model` with the error text, then exit 1.
  - **Each window:** `mix` [1,2,343980] goes in raw. Read `sources` [1,8,343980] through its strides, as `CLAUDE_CHANGES/stems-spike/bench.swift` does.

- [ ] **Step 1: Write part C**

**Finding the model.** Look in this order:
1. `--model-dir`;
2. `$STEMS_MODEL_DIR`;
3. `~/Library/Caches/av-stems-check/htdemucs`;
4. the app's `~/Library/Application Support/Electron/models/htdemucs`.

A directory counts if it holds `htdemucs.mlmodelc` or `htdemucs.mlpackage`. If none does, fail with: `part C needs the model: rerun with --fetch-model (downloads 287 MB) or --model-dir <dir>`.

`--fetch-model` runs `ensureStemsModel` with `MODEL_SOURCE_URL` into `~/Library/Caches/av-stems-check/htdemucs`, using the part E esbuild bundle and global `fetch`.

**Building the mixes.** The check builds them itself:
- Decode with `afconvert -f WAVE -d LEF32@<rate> -c 2 <loop> <tmp>/<name>.wav`, using the loops in the spec's benchmark table.
- Tile each part to 40 s and apply its gain.
- Scale every part by one common factor so the mix peaks at 0.9.
- "Other" is the guitar plus the clav.
- Delete the temp dir at the end.

**Scoring.** SDR is `10·log10(Σs² / Σ(s − ŝ)²)` over frames [7.8 s, 32.2 s], with stereo summed. Stems are compared with the truth at the same frame index.

**The run.** Use one helper process with `--warmup 4`, and three timelines separated by RESET:
1. the gospel mix at 44.1 kHz, sent as fast as the helper reads;
2. the talkbox mix at 44.1 kHz, sent as fast as the helper reads;
3. the gospel mix at 48 kHz, paced against the wall clock in 2048-frame frames.

Before each RESET, wait until every stem for that timeline has arrived. Print D, the mean and p95 of the window timings, and every score.

**Assertions.** Scores are in dB.
- `ready-reported`: 4 warm-up timings, and `computeStemsDelay` returns `ok`.
- `sdr-gospel-44k`: drums, bass, other and vocals are each within ±1.0 of `11.64, 9.87, 4.99, 13.16`.
- `sdr-talkbox-44k`: each within ±1.0 of `11.88, 9.70, 0.78, 0.08`.
- `sdr-gospel-48k`: each within ±1.0 of `11.64, 9.87, 4.99, 13.16`.
- `seam-free`, on gospel at 44.1 kHz, for each part:
  - Measure SDR in 0.5 s windows centred on the crossfade centres, at `w·88200 − 22050` frames from the origin, and in 0.5 s windows centred midway between them.
  - The boundary mean must be ≥ the midway mean − 1.0.
  - If this fails while the SDR rows pass, report both means to the user; do not loosen the threshold.
- `reconstructs`, on gospel at 44.1 kHz: the SNR of the four stems' sum against the input mix is ≥ 10. Print the value.
- `keeps-up`, on the paced 48 kHz run: every STEMS frame arrives no later than the send time of its `startFrame` plus D.
- `contiguous`: as in part B, for all three timelines.

- [ ] **Step 2: Run part C and watch it fail**

Run: `npm run check:stems -- --only C --fetch-model`
Expected: the model downloads and verifies, then `part C FAILED: ready-reported`, because the helper still answers `model` / `not implemented`.

- [ ] **Step 3: Implement model load, compile, warm-up and the Core ML window**

Follow the Interfaces block.

- [ ] **Step 4: Run parts B and C and watch them pass**

Run: `bash scripts/build-helper.sh && npm run check:stems -- --only B,C`
Expected: `part B ok`, then `part C ok`, with D printed between 3.3 and 4.5 s.

- [ ] **Step 5: Commit**

```bash
git add build/helpers/avstems.swift scripts/check-stems.mjs
git commit -m "v1.5.21 -- Separate with HT-Demucs through Core ML, and check it against Apple Loops mixes"
```

---

### Task 5: The `stems-player` worklet, with part D

**Files:**
- Create: `src/audio/stemsPlayer.ts`
- Modify: `scripts/check-stems.mjs` (part D)

**Interfaces:**
- Consumes: the constants and `delayFrames` from `stemsTiming` (Task 1).
- Produces:
  - `type StemsPlayerEvent = { kind: 'stems-started' } | { kind: 'late'; late: boolean } | { kind: 'envelope'; points: Float32Array }`
  - `interface StemsPlayer { node: AudioWorkletNode; sampleRate: number; delayFrames: number; generation: number; pushStems(generation: number, startFrame: number, frames: number, planar: Float32Array): void; setGains(gains: readonly number[], unity: boolean): void; onInput(cb: (startFrame: number, interleaved: Float32Array) => void): void; onEvent(cb: (e: StemsPlayerEvent) => void): void; dispose(): void }`
  - `createStemsPlayer(ctx: BaseAudioContext, opts: { delayFrames: number; generation: number }): Promise<StemsPlayer>`
- Behaviour:
  - **Node:** one input; six stereo outputs. Register the processor source from a `blob:` URL exactly as `src/audio/loudnessTap.ts` does: a `PROCESSOR_SOURCE` string, `ensureRegistered(ctx)` and a WeakSet.
  - **Options:** pass every constant the processor needs through `processorOptions`, so the string holds no magic numbers. That is the delay, the ring size `nextPow2(delayFrames + sampleRate)`, the batch size, the ramp frames (`round(GAIN_RAMP_S × rate)`) and the envelope interval frames.
  - **Input:**
    - The first quantum's `currentFrame` is f0.
    - The input is written into a raw ring keyed by source frame.
    - Posted as `INPUT_BATCH_FRAMES`-frame interleaved batches, starting at f0, with the buffer transferred.
    - A disconnected input counts as silence.
  - **Output frame n plays source frame s = n − D:**
    - `s < f0` is the fill: all six outputs are silent.
    - Stems present for s:
      - output 0 = `Σ gᵢ·stemᵢ[s]`
      - output 1 = `raw[s]`
      - outputs 2 to 5 = `stemᵢ[s]`, pre-gain
    - No stems for s, which means late:
      - output 0 = `raw[s]` when `unity`, else 0
      - output 1 = `raw[s]`
      - outputs 2 to 5 = 0
  - **Stems validity:** one contiguous `[start, end)` range. A chunk that does not start at `end` restarts the range at its own start. Chunks for frames already played are dropped.
  - **Generations:** `pushStems` drops any generation other than `player.generation` on the main thread, before posting.
  - **Gains:** `setGains` ramps each gain linearly over the ramp frames.
  - **Events:**
    - `stems-started` once, the first time a frame plays from stems.
    - `late` on each transition, judged only for `s ≥ f0`.
    - `envelope` every `ENVELOPE_POINTS_PER_POST` intervals: 20 floats, point-major. Each point is the peak `|stemᵢ|` over L and R for one 10 ms interval of output, pre-gain, and 0 while filling or late.

- [ ] **Step 1: Write part D, for the player**

Copy `scripts/check-loudness-tap.mjs`:
- bundle a probe entry with `esbuild --bundle --format=esm --platform=browser`;
- copy the CSP from `index.html` into `probe.html`;
- use a hidden offscreen window, `window.__run()` and `__RESULTS__`.

The probe:
- **Context:** `OfflineAudioContext({ numberOfChannels: 12, length: 8 s, sampleRate: 48000 })`, with a discrete 12-channel destination. Route each output k through a splitter into merger inputs 2k and 2k+1.
- **Delay:** `D = delayFrames(3.53, 48000) = 169472`. Generation 1.
- **Signals:** four stems, each a different sine pair or seeded noise. The input is their exact sum, played from an `AudioBuffer`.
- **Pushing stems:** at each 1 s boundary, `ctx.suspend(t)` and push the stems for source frames `[t, t + 1 s)`. The ring then never holds more than D + 1 s ahead.

Tolerance is 1e-6 unless stated.
- `fill-is-silent`: all 12 channels are exactly 0 for `n < D`.
- `delay-exact`: for `n ≥ D`, output 0 = `Σ stemᵢ[n−D]`, output 1 = `input[n−D]`, and output 2+i = `stemᵢ[n−D]`.
- `unity-reconstructs`: output 0 = `input[n−D]`.
- `solo-exact`: `setGains([0,0,0,1], false)` at 4 s. From 4.02 s, output 0 = `stem_vocals[n−D]`. Between 4.00 and 4.02 s it is the linear ramp.
- `mute-exact`: `setGains([0,1,1,1], false)` gives output 0 = the sum of the other three.
- `late-unity-plays-raw`: stop pushing at source 5 s, with unity gains. For `s ≥ 5 s`, output 0 = `input[n−D]`, with no zero run where the input is non-zero. Exactly one `late: true` arrives.
- `late-not-unity-silent`: the same, with gains `[1,1,0.5,1]`. Output 0 is 0 and output 1 = `input[n−D]` for late frames.
- `late-recovers`: resume pushing at 6 s. `late: false` arrives, and output 0 follows the stems again.
- `stems-started-once`: exactly one `stems-started`.
- `input-batches`: `onInput` delivers contiguous 2048-frame batches from f0, equal to the input.
- `stale-generation-ignored` (Review Focus 1): stems pushed with generation 2 are never played. Those frames take the late path.
- `envelope`: 20 floats per event. Points match the peak `|stemᵢ|` per 480 frames of output within 1e-6, and are 0 during the fill.

- [ ] **Step 2: Run part D and watch it fail**

Run: `npm run check:stems -- --only D`
Expected: `part D FAILED`, because the bundle cannot resolve `src/audio/stemsPlayer.ts`.

- [ ] **Step 3: Implement `src/audio/stemsPlayer.ts`**

Follow the Interfaces block.

- [ ] **Step 4: Run part D and watch it pass**

Run: `npm run check:stems -- --only D && npm run typecheck`
Expected: `part D ok`, then a clean typecheck.

- [ ] **Step 5: Commit**

```bash
git add src/audio/stemsPlayer.ts scripts/check-stems.mjs
git commit -m "v1.5.21 -- Play the stem mix exactly D behind live, with the raw mix beside it for measuring"
```

---

### Task 6: Wire the player into the audio engine, with part D

**Files:**
- Create: `src/audio/stemsWiring.ts`
- Modify:
  - `src/audio/useAudioEngine.ts`: the params (around lines 105-136), `AudioEngineState` (lines 15-60), the autoLevel effect (around line 818), the compensation effect (lines 776-784), the preEq attach effect (lines 874-893), the AI tick's preamp write (around line 951) and `applyEqState` (around lines 1194-1230).
  - `scripts/check-stems.mjs` (part D).

**Interfaces:**
- Consumes: `StemsPlayer` and `createStemsPlayer` (Task 5), `delayFrames` (Task 1).
- Produces, `src/audio/stemsWiring.ts`:
  - `interface StemsWiringNodes { ctx: BaseAudioContext; inputGain: GainNode; autoLevel: GainNode; abRaw: GainNode; measureTap: GainNode; preEqTap: GainNode; preamp: GainNode; preEqAttached: boolean }`
  - `interface StemsWiring { autoLevelCopy: GainNode; preampCopy: GainNode; setPreEqAttached(on: boolean): void; unwire(): void }`
  - `wireStems(nodes: StemsWiringNodes, player: StemsPlayer): StemsWiring`
    - It disconnects `inputGain` from `autoLevel`, `abRaw` and `measureTap`, and connects `inputGain` to the player.
    - Output 0 feeds `autoLevel` and `abRaw`, so a solo survives an A/B toggle.
    - Output 1 feeds `measureTap`, and, while attached, `autoLevelCopy → preampCopy → preEqTap` in place of `preamp → preEqTap`.
    - The copies start at the live values of `autoLevel.gain` and `preamp.gain`.
    - Outputs 2 to 5 stay unconnected, for the spectrum.
    - `unwire` restores today's graph exactly, including `preamp → preEqTap` when attached. It does nothing when `ctx.state === 'closed'`.
  - `scheduleCompensation(params: readonly AudioParam[], linear: number, ctx: BaseAudioContext, delayS: number | null): void`
    - When `delayS` is a number: `setValueAtTime(linear, ctx.currentTime + delayS)`. The audio it corrects was captured D ago.
    - When it is null: `cancelScheduledValues(0)`, then `setValueAtTime(linear, ctx.currentTime)`.
- Produces, engine changes:
  - A new 14th parameter `stemsDelayS: number | null = null`, after `captureCompensationDb`.
  - `AudioEngineState` gains `stemsPlayerState: StemsPlayerState`, where `type StemsPlayerState = { kind: 'none' } | { kind: 'ready'; player: StemsPlayer } | { kind: 'failed'; message: string }`. Export the type.
  - A new effect keyed `[stemsDelayS, analyser]`:
    - When `stemsDelayS` is non-null and the graph exists: increment a generation ref, then `createStemsPlayer(ctx, { delayFrames: delayFrames(stemsDelayS, ctx.sampleRate), generation })`, then `wireStems`, then `ready`.
    - Cleanup: `unwire`, `dispose`, then `none`.
    - A rejection becomes `failed` with its message.
  - Mirror every gain write into the copies while wired:
    - the autoLevel effect writes `autoLevelCopy` with the same `setTargetAtTime(…, 0.12)`;
    - `applyEqState` gets a trailing `preampCopy: GainNode | null` and writes it beside every `preamp.gain` write;
    - the AI tick's preamp write does the same.
  - The preEq attach effect calls `wiring.setPreEqAttached(on)` while wired, instead of connecting `preamp` itself.
  - The compensation effect is keyed `[captureCompensationDb, analyser, stemsPlayerState]`. It calls `scheduleCompensation([measureTap.gain, visualTap.gain, preEqTap.gain], linear, ctx, ready ? player.delayFrames / ctx.sampleRate : null)`. `voiceGain` stays immediate, because Auto DJ cannot run during Stems.

- [ ] **Step 1: Write the new part D cases**

Use the probe from Task 5 with a stand-in graph: `source → inputGain → autoLevel → preamp`, with `abRaw`, `measureTap` and `preEqTap` each on their own merger channels.
- `routes-stem-mix-to-sound-path`: after `wireStems`, `preamp` and `abRaw` carry `Σ stemᵢ[n−D]`, and `measureTap` carries `input[n−D]`.
- `pre-eq-sees-raw-through-copies`: with `autoLevel.gain = 0.5` and `preamp.gain = 0.8` at wire time, attached, `preEqTap` = `input[n−D] × 0.4`. `setPreEqAttached(false)` silences it.
- `unwire-restores-live` (anti-goal 1): after `unwire` at 4 s, `preamp`, `abRaw` and `measureTap` carry `input[n]` with no delayed residue, within 1e-6.
- `rewire-not-doubled` (Review Focus 4): wire, unwire, then wire again with a new player. `preamp` carries exactly `Σ stemᵢ[n−D]`, not twice that, and no live input.
- `compensation-lands-d-later`: `scheduleCompensation([p], 2, ctx, 3.53)` at 1 s. The param reads 1 at 4.52 s and 2 at 4.54 s.
- `close-cancels-pending-compensation`: schedule 2 at 1 s with `delayS 3.53`, then `scheduleCompensation([p], 3, ctx, null)` at 2 s. The param is 3 from 2 s on, and never 2.

- [ ] **Step 2: Run part D and watch the new cases fail**

Run: `npm run check:stems -- --only D`
Expected: `part D FAILED`, because `stemsWiring.ts` is not found.

- [ ] **Step 3: Implement `stemsWiring.ts` and the engine changes**

Follow the Interfaces block.

- [ ] **Step 4: Run every graph check**

Run: `npm run check:stems -- --only D && npm run check:loudness-tap && npm run typecheck`
Expected: `part D ok`, the loudness-tap pass line, then a clean typecheck. `CLAUDE.md` requires `check:loudness-tap` for any change to the graph.

- [ ] **Step 5: Commit**

```bash
git add src/audio/stemsWiring.ts src/audio/useAudioEngine.ts scripts/check-stems.mjs
git commit -m "v1.5.21 -- Route the stem mix to the sound path and the delayed raw mix to the taps"
```

---

### Task 7: Stems session state, button state and session hook

**Files:**
- Create: `src/audio/stemsMachine.ts` (import-free), `src/state/useStemsSession.ts`
- Modify: `scripts/check-stems.mjs` (part A), `src/App.tsx` (reducer, engine argument, session hook)

**Interfaces:**
- Consumes:
  - `StemsDelay`, `computeStemsDelay`, `UNITY_MIX`, `effectiveGains`, `StemMix`, `StemPart` and `StemName` (Task 1);
  - `createEnvelopeRing` and `pushEnvelope` (Task 1);
  - `StemsHelperState` and `window.api.stems` (Task 3);
  - `StemsPlayerState` (Task 6).
- Produces, `src/audio/stemsMachine.ts`, which imports only types:
  - `type StemsState = { kind: 'closed' } | { kind: 'preparing' } | { kind: 'downloading'; receivedBytes: number; totalBytes: number } | { kind: 'filling'; delayS: number } | { kind: 'running'; delayS: number; late: boolean } | { kind: 'too-slow'; slowestMs: number } | { kind: 'unsupported'; reason: string } | { kind: 'error'; message: string }`
  - `type StemsEvent = { kind: 'open' } | { kind: 'close' } | { kind: 'downloading'; receivedBytes: number; totalBytes: number } | { kind: 'starting' } | { kind: 'measured'; delay: StemsDelay } | { kind: 'unsupported'; reason: string } | { kind: 'failed'; message: string } | { kind: 'player-started' } | { kind: 'stems-started' } | { kind: 'late'; late: boolean }`
  - `STEMS_CLOSED: StemsState`, `stemsReducer(state: StemsState, event: StemsEvent): StemsState`
  - `stemsDelayMs(s: StemsState): number` is `delayS × 1000` in `filling` and `running`, else 0. `stemsEngineDelayS(s: StemsState): number | null` is `delayS` in `filling` and `running`, else null. `isStemsOpen(s): boolean`.
  - `type StemsButton = { kind: 'hidden' } | { kind: 'enabled' } | { kind: 'disabled'; reason: string }`
  - `stemsButtonState(i: { supported: boolean; hasInput: boolean; live: boolean; learnerActive: boolean; autoDjOn: boolean }): StemsButton`. Checks run in this order, with this exact copy:
    1. not supported → hidden;
    2. `Stems is off while Learn playlists runs`;
    3. `Turn off Auto DJ to use Stems`;
    4. `Choose an audio source to use Stems`;
    5. `Turn on Live to use Stems`.
- Produces, `src/state/useStemsSession.ts`:
  - `interface StemsSession { state: StemsState; mix: StemMix; setPart(stem: StemName, patch: Partial<StemPart>): void; open(): void; close(): void; envelopes: EnvelopeRing; player: StemsPlayer | null }`
  - `useStemsSession(state: StemsState, dispatch: Dispatch<StemsEvent>, playerState: StemsPlayerState): StemsSession`
    - `open()` dispatches `open`, resets the mix to `UNITY_MIX`, clears the envelopes and calls `window.api.stems.open()`. `close()` dispatches `close` and calls `window.api.stems.close()`.
    - `onState` maps the helper state to an event:
      - `ready` → `measured` with `computeStemsDelay(warmupMs)`;
      - `idle` while open → `failed` "Separation stopped unexpectedly";
      - every other kind → the event of the same name.
    - On `too-slow`, it calls `window.api.stems.close()` but keeps the state, so the message stays up and the GPU is freed.
    - For each new `ready` player:
      1. `window.api.stems.reset(player.sampleRate, player.generation)`;
      2. `player.onInput` → `window.api.stems.audio`;
      3. `player.onEvent`: `stems-started` and `late` are dispatched, `envelope` goes to `pushEnvelope`;
      4. dispatch `player-started`;
      5. apply the current gains.
    - `onStems` → `player.pushStems`. A mix change → `player.setGains(...effectiveGains(mix))`. `failed` from the engine → dispatch `failed`. Unmounting closes the session.
    - Nothing is persisted.
- App wiring:
  - `const [stems, dispatchStems] = useReducer(stemsReducer, STEMS_CLOSED)` goes directly after `usePlayback()` (line 166). Task 8's heard delay and `autoLevelDb` read it.
  - Pass `stemsEngineDelayS(stems)` as the engine's 14th argument.
  - `const stemsSession = useStemsSession(stems, dispatchStems, stemsPlayerState)` goes after the engine call.

- [ ] **Step 1: Write the part A cases**

`r` is `stemsReducer`. `ok` is `{ kind: 'ok', delayS: 3.53, slowestMs: 530 }`.

```js
let s = r(STEMS_CLOSED, { kind: 'open' });                   eq(s, { kind: 'preparing' });
s = r(s, { kind: 'downloading', receivedBytes: 1, totalBytes: 287214824 }); eq(s.kind, 'downloading');
s = r(s, { kind: 'starting' });                              eq(s, { kind: 'preparing' });
eq(stemsEngineDelayS(s), null); eq(stemsDelayMs(s), 0);      // audio stays live while preparing
s = r(s, { kind: 'measured', delay: ok });                   eq(s, { kind: 'filling', delayS: 3.53 });
eq(stemsEngineDelayS(s), 3.53); eq(stemsDelayMs(s), 3530);
s = r(s, { kind: 'player-started' });                        eq(s, { kind: 'filling', delayS: 3.53 });
s = r(s, { kind: 'stems-started' });                         eq(s, { kind: 'running', delayS: 3.53, late: false });
s = r(s, { kind: 'late', late: true });                      eq(s, { kind: 'running', delayS: 3.53, late: true });
eq(r(s, { kind: 'late', late: false }).late, false);
// rebuild-refills (Review Focus 1)
eq(r(s, { kind: 'player-started' }), { kind: 'filling', delayS: 3.53 });
eq(r({ kind: 'filling', delayS: 3.53 }, { kind: 'late', late: true }), { kind: 'running', delayS: 3.53, late: true });
eq(r({ kind: 'preparing' }, { kind: 'measured', delay: { kind: 'too-slow', slowestMs: 1600 } }), { kind: 'too-slow', slowestMs: 1600 });
eq(r({ kind: 'running', delayS: 3.53, late: false }, { kind: 'failed', message: 'x' }), { kind: 'error', message: 'x' });
eq(r({ kind: 'error', message: 'x' }, { kind: 'stems-started' }), { kind: 'error', message: 'x' });
eq(r({ kind: 'preparing' }, { kind: 'unsupported', reason: 'y' }), { kind: 'unsupported', reason: 'y' });
eq(r({ kind: 'running', delayS: 3.53, late: true }, { kind: 'close' }), STEMS_CLOSED);
eq(r(STEMS_CLOSED, { kind: 'stems-started' }), STEMS_CLOSED);   // stragglers after close
eq(r(STEMS_CLOSED, { kind: 'failed', message: 'x' }), STEMS_CLOSED);
// reopen-resets (Review Focus 4): no delay survives a close
eq(r(r({ kind: 'running', delayS: 3.53, late: true }, { kind: 'close' }), { kind: 'open' }), { kind: 'preparing' });
// button-state (Review Focus 5)
const base = { supported: true, hasInput: true, live: true, learnerActive: false, autoDjOn: false };
eq(stemsButtonState(base), { kind: 'enabled' });
eq(stemsButtonState({ ...base, supported: false, learnerActive: true }), { kind: 'hidden' });
eq(stemsButtonState({ ...base, learnerActive: true, autoDjOn: true }), { kind: 'disabled', reason: 'Stems is off while Learn playlists runs' });
eq(stemsButtonState({ ...base, autoDjOn: true }), { kind: 'disabled', reason: 'Turn off Auto DJ to use Stems' });
eq(stemsButtonState({ ...base, hasInput: false, live: false }), { kind: 'disabled', reason: 'Choose an audio source to use Stems' });
eq(stemsButtonState({ ...base, live: false }), { kind: 'disabled', reason: 'Turn on Live to use Stems' });
```

- [ ] **Step 2: Run part A and watch it fail**

Run: `npm run check:stems -- --only A`
Expected: it exits 1, because `stemsMachine.ts` is not found.

- [ ] **Step 3: Implement `stemsMachine.ts`, `useStemsSession.ts` and the App wiring**

Follow the Interfaces block. These are the transitions the tests do not state:
- `close` returns `STEMS_CLOSED` from every state.
- `STEMS_CLOSED` ignores everything except `open`.
- `too-slow`, `unsupported` and `error` ignore everything except `close`.

- [ ] **Step 4: Run part A and typecheck**

Run: `npm run check:stems -- --only A && npm run typecheck`
Expected: `part A ok`, then a clean typecheck.

- [ ] **Step 5: Commit**

```bash
git add src/audio/stemsMachine.ts src/state/useStemsSession.ts src/App.tsx scripts/check-stems.mjs
git commit -m "v1.5.21 -- Track the Stems session from model download to running, and connect it to the helper"
```

---

### Task 8: Heard playback, and every song-timed consumer switched to it

**Files:**
- Create: `src/state/useHeardPlayback.ts`
- Modify:
  - `src/App.tsx`: compute and provide heard playback; switch `autoLevelDb` (lines 181-187) and `albumImageUrl` (lines 254-257) to it.
  - `src/components/NowPlayingBar.tsx`: lines 49, 52 and 158, plus the new props.
  - `src/components/SpotifyNowPlaying.tsx`: the seek marker.
  - `src/components/SpotifySection.tsx:341`: the LyricsPane prop.
  - `src/components/ImmersiveLyrics.tsx:26`, `src/components/NotchBridge.tsx:27-28`, `src/components/TrayBridge.tsx:15`.
  - `src/components/EqSection.tsx:156`: `useHeardPlayingId()` replaces `useCurrentlyPlayingId()`. The learner override on line 157 stays.
  - `src/App.css`: the marker style.

**Interfaces:**
- Consumes: `entryAt`, `pruneBefore`, `progressAt`, `nextChangeMs`, `seekPending` and `HEARD_HISTORY_MS` (Task 1); `stemsDelayMs` (Task 7).
- Produces:
  - `interface HeardPlayback { playback: SpotifyPlaybackState | null; receivedAtMs: number; delayMs: number }`
  - `HeardPlaybackContext`
  - `useHeardPlaybackState(live: SpotifyPlaybackState | null, delayMs: number): HeardPlayback`
  - `useHeardPlayback(): HeardPlayback`
  - `useHeardPlayingId(): string | null`
- `useHeardPlaybackState` is the one piece the tests do not determine:

```
history: append { value: live, receivedAtMs: Date.now() } whenever `live` changes identity; pruneBefore(now − HEARD_HISTORY_MS)
recompute on: a new live entry, delayMs changing, and a timer set for nextChangeMs(history, delayMs, now)
  entry = entryAt(history, now − delayMs)
  same entry and same delayMs as last time → keep the previous object (no re-render)
  delayMs changed (Stems opened or closed) → { ...entry.value, progress_ms: progressAt(entry.value, entry.receivedAtMs, now − delayMs) }
  otherwise → entry.value itself: it is heard exactly delayMs after it arrived, so its own progress_ms is right
with delayMs = 0, live snapshots pass through by identity, so Stems closed behaves exactly as today
```

- Consumer rule: read playback state from `useHeardPlayback()`, and keep every action (`togglePlay`, `seek`, `next`, …) and `savedCurrent` from `usePlayback()`.
- App: `const heard = useHeardPlaybackState(playback.playback, stemsDelayMs(stems))` goes right after the Task 7 reducer. Wrap AppContent's JSX in `<HeardPlaybackContext.Provider value={heard}>`.
- Seek marker:
  - `SpotifyNowPlaying` gains the props `heardReceivedAtMs: number` and `delayMs: number`, which NowPlayingBar passes from heard playback.
  - With `delayMs > 0`, `commitSeek` sends `seek(v)` and records `{ targetMs: v, sentAtMs: Date.now() }`. It does not set `localProgressRef` or `seekLockUntilRef`. The thumb returns to the heard position, which is the spot still being heard.
  - A marker (`.np-seek-marker`) sits at `targetMs` on the progress track while `seekPending(sentAtMs, heardReceivedAtMs)`.
  - With `delayMs === 0`, `commitSeek` is unchanged.

- [ ] **Step 1: Write the failing check**

This task's maths is already pinned by part A (Task 1). What is new is the wiring, so the failing check confirms that every consumer reads the heard hook:

Run: `grep -c "useHeardPlayback\|useHeardPlayingId" src/App.tsx src/components/{NowPlayingBar,SpotifySection,ImmersiveLyrics,NotchBridge,TrayBridge,EqSection}.tsx`
Expected now: every count is 0.

- [ ] **Step 2: Implement `useHeardPlayback.ts`, the provider, the consumer switch and the seek marker**

Follow the Interfaces block.

- [ ] **Step 3: Re-run the grep, then typecheck**

Run: the grep from Step 1, then `grep -n "useCurrentlyPlayingId()\|playback\.playback?\.item" src/App.tsx src/components/EqSection.tsx`, then `npm run typecheck && npm run check:stems -- --only A`
Expected: every count is at least 1; the second grep prints nothing; a clean typecheck; `part A ok`. `SpotifySection`'s DJ and up-next reads (lines 97-127) must still read `usePlayback()`, as the spec's table requires.

- [ ] **Step 4: Commit**

```bash
git add src/state/useHeardPlayback.ts src/App.tsx src/App.css src/components/NowPlayingBar.tsx src/components/SpotifyNowPlaying.tsx \
  src/components/SpotifySection.tsx src/components/ImmersiveLyrics.tsx src/components/NotchBridge.tsx src/components/TrayBridge.tsx src/components/EqSection.tsx
git commit -m "v1.5.21 -- Time lyrics, progress, artwork and track memory to what is heard, not what Spotify reports"
```

---

### Task 9: The Stems button, the exclusions and the screen shell

**Files:**
- Create: `src/components/StemsScreen.tsx`
- Modify:
  - `src/components/ChromeBar.tsx`: Props (lines 15-37), and the button before the expand button (around line 106).
  - `src/App.tsx`: the root `data-stems` attribute; render; Esc handling (lines 463-474); `handleOpenStems`; banner and EQ `active`; `autoDjOn`; the learner and bridge flags.
  - `src/components/SpotifySection.tsx`: `DjBridge` (line 21), the `useDjSession` call and an effect.
  - `src/dj/useDjSession.ts`: options (line 226) and `setAutoOn` (line 546).
  - `src/dj/useOvernightLearner.ts`: `LearnerDeps` (line 88) and `start` (line 603).
  - `src/App.css`

**Interfaces:**
- Consumes: `StemsSession` (Task 7); `StemsButton`, `stemsButtonState` and `isStemsOpen` (Task 7); `STEM_DISPLAY_ORDER` and `effectiveGains` (Task 1).
- Produces:
  - `ChromeBar` props `stems: StemsButton` and `onOpenStems: () => void`.
  - `StemsScreen` props `{ session: StemsSession; active: boolean; panelOpen: boolean; onTogglePanel: () => void }`. It renders an empty `.stems-lanes` box and an empty `.stems-spectrum` box; Task 10 fills them.
- Exclusions. Both entry points already live inside the hidden `.main-area`; the guards make the rule hold anyway:
  - `useDjSession` takes `stemsOpen: boolean`. `setAutoOn(true)` returns without effect while it is true.
  - `LearnerDeps` gains `stemsOpen: boolean`. `start` returns at once while it is true.
  - `DjBridge` gains `stemsOpen: boolean` and `onAutoDjChange: (on: boolean) => void`.
  - SpotifySection passes `dj.stemsOpen` into `useDjSession`, and runs `useEffect(() => dj.onAutoDjChange(session.auto.on), [session.auto.on, dj.onAutoDjChange])`.
  - App holds `const [autoDjOn, setAutoDjOn] = useState(false)`.
- App:
  - `const stemsOpen = isStemsOpen(stems)`.
  - The button: `stemsButtonState({ supported: window.api.stems.supported, hasInput: hasSource, live: playthrough, learnerActive, autoDjOn })`.
  - `handleOpenStems` calls `setDjStage(false)`, then `stemsSession.open()`.
  - The root gets `data-stems`. The CSS hides `.topbar`, `.main-area` and `.viz-banner` while it is `'true'`.
  - `VisualizerBanner` and `EqSection` get `active … && !stemsOpen`. EqSection's `active` is visual only; AI Enhance keeps running.
  - Render `{stemsOpen && <StemsScreen …/>}` immediately before the player bar block. Change the lyric line to `{(settings.immersive || stemsOpen) && settings.showLyrics && <ImmersiveLyrics active={isActive} />}`.
  - Esc runs while `settings.immersive || stemsOpen`: an open panel closes first; then Stems exits; then immersive exits.
- ChromeBar button:
  - `className="icon-button"`, `aria-label="Stems"`, and a four-bar inline SVG icon.
  - Not rendered when `hidden`.
  - When disabled: `disabled` and `title={reason}`.
  - When enabled: `title="Stems: split what's playing into vocals, drums, bass and other (Esc to exit)"`.
- StemsScreen layout, as in the spec's mockup:
  - **Header:** "STEMS" and the pill, with Settings and Exit stems chips that reuse `.immersive-chip`.
  - **Pill:** only in `filling` or `running`. It reads `● {delayS.toFixed(1)} s behind live`. When `running.late` it turns amber and adds `· separation fell behind`.
  - **Rows:** one per part in `STEM_DISPLAY_ORDER`: a fixed colour dot and the name, then S and M buttons (`aria-pressed`), a level meter, and a `range` input from 0 to 100 (level = value / 100) with an `NN%` label. The meter shows the newest envelope point × that part's effective gain.
  - **Part colours (fixed):** vocals `#f472b6`, drums `#fbbf24`, bass `#60a5fa`, other `#34d399`.
  - **Overlay copy over the lanes:**
    - `preparing`: `Preparing separation…`
    - `downloading`: `Downloading the separation model… {floor(received / total × 100)}%`
    - `filling`: `Separating…`
    - `too-slow`: `This Mac can't separate in real time`, with a second line `Its slowest window took {(ms / 1000).toFixed(2)} s; the limit is 1.50 s.`
    - `unsupported`: its `reason`.
    - `error`: its `message`.
  - Leave room at the bottom for the lyric line, which sits at `bottom: 132px` in `.app`.

- [ ] **Step 1: Write the failing check**

Run: `npm run typecheck`, after first adding `stems={stemsButton}` and `onOpenStems={handleOpenStems}` to App's `<ChromeBar …>`.
Expected: errors, because `ChromeBar` has no `stems` prop.

- [ ] **Step 2: Implement the button, the exclusions, StemsScreen and the CSS**

Follow the Interfaces block.

- [ ] **Step 3: Typecheck, and render the screen in a scratch harness**

Run: `npm run typecheck`. It must be clean.

Then follow the memory note `browser-harness-testing`: a scratch Vite page under the session scratchpad, plus `playwright-core` with the cached headless shell.
- Mount `StemsScreen` with a stub `StemsSession` in each state: `preparing`, `downloading` at 42%, `filling`, `running`, `running` and late, `too-slow` with 1600 ms, and `error`.
- Screenshot each at 1280×800.
- Expected: each matches the spec's mockup and copy above. The pill is amber only in the late shot.
- The page creates no AudioContext, so it is silent.

- [ ] **Step 4: Commit**

```bash
git add src/components/StemsScreen.tsx src/components/ChromeBar.tsx src/App.tsx src/App.css src/components/SpotifySection.tsx src/dj/useDjSession.ts src/dj/useOvernightLearner.ts
git commit -m "v1.5.21 -- Add the Stems screen and its button, kept apart from Auto DJ and Learn playlists"
```

---

### Task 10: Lanes and layered spectrum

**Files:**
- Create: `src/components/StemLanes.tsx`, `src/components/StemSpectrum.tsx`
- Modify: `src/components/StemsScreen.tsx` (render both components in its two boxes), `src/App.css`

**Interfaces:**
- Consumes: `EnvelopeRing` and `laneValue` (Task 1); `StemsPlayer` (Task 5); `effectiveGains` (Task 1); `useFrameBudget` and `frameDue`, as `SpotifyNowPlaying.tsx:170-194` uses them.
- Produces:
  - `StemLanes` props `{ envelopes: EnvelopeRing; mix: StemMix; active: boolean }`
  - `StemSpectrum` props `{ player: StemsPlayer | null; mix: StemMix; active: boolean }`
- Lanes:
  - One canvas: four rows in display order, 30 s wide, "now" at the right edge, under a time axis from −30 s to −5 s.
  - Each row is a mirrored envelope built from `laneValue` columns at device-pixel resolution.
  - A part that is muted, or not soloed while another part is, draws at 35% opacity. Lanes show what the model found, pre-gain.
- Spectrum:
  - Four `AnalyserNode`s with `fftSize` 4096, connected with `player.node.connect(analyserᵢ, 2 + i)`. Reconnect when `player` changes; disconnect on unmount.
  - Drawn as stacked filled layers on a log axis from 20 Hz to 20 kHz, like the EQ graph.
  - Each layer is scaled by its effective gain, so it shows what is heard. A layer whose peak is below −90 dBFS draws nothing, so a silent or muted part draws no outline.
- Both draw only while `active` and frame budget allow. A covered window must not burn GPU (`CLAUDE.md` landmine).

- [ ] **Step 1: Write the failing check**

Run: `npm run typecheck`, after first rendering `<StemLanes …/>` and `<StemSpectrum …/>` inside StemsScreen's two boxes.
Expected: errors, because the modules are not found.

- [ ] **Step 2: Implement both components**

Follow the Interfaces block.

- [ ] **Step 3: Typecheck, and screenshot in the scratch harness**

Run: `npm run typecheck`. It must be clean.

In the Task 9 harness:
- Fill the envelope ring from four sine-modulated generators.
- Feed four `OscillatorNode`s at 80, 220, 1000 and 6000 Hz into four analysers.
- Do not connect the oscillators to `destination`; the page stays silent.
- Expected: four distinct lanes. Four coloured layers, peaking near those frequencies. Muting one part removes its spectrum layer and dims its lane.

- [ ] **Step 4: Commit**

```bash
git add src/components/StemLanes.tsx src/components/StemSpectrum.tsx src/components/StemsScreen.tsx src/App.css
git commit -m "v1.5.21 -- Draw the four parts as scrolling lanes and a layered spectrum"
```

---

### Task 11: Model mirror, attribution, release notes and full verification

**Files:**
- Create: `build/licenses/HT-DEMUCS-LICENSE.txt`
- Modify: `package.json` (extraResources), `electron/main.ts:1062` (About credits), `CHANGELOG.md`, and the local `CLAUDE.md`. Never commit `CLAUDE.md`.

- [ ] **Step 1: Ask the user before publishing the model mirror**

This is an outward action. Ask in full sentences: "May I create the public pre-release `models-htdemucs-1` on omkarxpatel/Electron with the 287 MB MIT-licensed model zip as its asset? It is a pre-release, so the updater's latest pointer does not move, and its tag does not match `v*`, so no release build runs." Continue only on a yes.

- [ ] **Step 2: Publish the mirror and verify it**

```bash
curl -fL -o "$TMPDIR/htdemucs.mlpackage.zip" \
  "https://huggingface.co/slaughters85j/htdemucs-coreml/resolve/a914c0702e346a969b1099991f93b3fceb1d38fd/htdemucs.mlpackage.zip"
shasum -a 256 "$TMPDIR/htdemucs.mlpackage.zip"   # must print 753276a6…6a98 in full
gh release create models-htdemucs-1 "$TMPDIR/htdemucs.mlpackage.zip" --repo omkarxpatel/Electron --prerelease \
  --title "Stems model: HT-Demucs (Core ML)" \
  --notes "Mirror of slaughters85j/htdemucs-coreml at a914c0702e346a969b1099991f93b3fceb1d38fd (MIT). Downloaded by the app the first time Stems opens."
curl -sIL "https://github.com/omkarxpatel/Electron/releases/download/models-htdemucs-1/htdemucs.mlpackage.zip" | grep -iE "^HTTP/|content-length"
node scripts/verify-release.mjs v1.5.20 --remote-only
```

Expected: the sha256 matches; the final response is `200` with `content-length: 287214824`; `verify-release` still passes for v1.5.20.

- [ ] **Step 3: Ship the attribution**

- `build/licenses/HT-DEMUCS-LICENSE.txt` holds two MIT notices, each copied verbatim from its source:
  - demucs's `LICENSE`, from `facebookresearch/demucs`;
  - the Core ML conversion's license terms, from its README at the pinned commit.
- package.json extraResources gains `{ "from": "build/licenses", "to": "licenses", "filter": ["*.txt"] }`.
- The About credits gain the line `\nStem separation: HT-Demucs by Meta (MIT), Core ML conversion by slaughters85j (MIT).`

- [ ] **Step 4: Write the release notes and record the new check**

CHANGELOG gets a `## 1.5.21 (prompt)` heading with plain bullets:
- the Stems screen;
- the one-time model download, with its size;
- Apple Silicon and macOS 15 only;
- everything timed to the song follows what you hear;
- Auto DJ and Learn playlists are unavailable while it is open.

Then carry 1.5.20's notes forward under it, as previous releases did.

Run: `node scripts/release-notes.mjs --check`
Expected: pass.

In the local `CLAUDE.md` only, add `npm run check:stems` to "Verifying your work". Say what it covers: parts A to E, when to run it (any file named in this plan), that it is silent, and that part C needs the model (`--fetch-model`).

- [ ] **Step 5: Run every check this feature touches**

Run: `bash scripts/build-helper.sh && npm run typecheck && npm run check:stems && npm run check:loudness-tap && npm run build:unpack`
Expected: `part A ok` through `part E ok`, the loudness-tap pass line, and a packaged app whose `Contents/Resources/helpers/avstems` exists, with `licenses/HT-DEMUCS-LICENSE.txt` beside it.

- [ ] **Step 6: Hardware walkthrough with the user**

This step is audible, and it needs the user's audio setup and Spotify. Ask before starting. Launch the packaged build per `CLAUDE.md`, with `env -u ELECTRON_RUN_AS_NODE`. Check together:
- **First open:** the download progress shows, then "Preparing separation…", then "Separating…", then the stem mix, with the pill showing D.
- **Lyrics:** with a sung track, the lyric line lands on the singing. Solo vocals, then mute drums.
- **Skip and seek:** after a skip, the old song plays out for D, and then the title, artwork and lyrics change with the sound. After a seek, the marker shows until the new spot is heard.
- **Exit:** Esc or Exit stems returns live audio at once. The lyrics and progress bar are not offset, and level matching follows the live track.
- **Section changes:** listen at a section change. If 1.5 s of future context smears it, tell the user; the region would move back.
- **Graph rebuild:** switch the output device while Stems is open. The screen refills with the same D.

- [ ] **Step 7: Commit the notes and attribution**

```bash
git add build/licenses/HT-DEMUCS-LICENSE.txt package.json electron/main.ts CHANGELOG.md
git commit -m "v1.5.21 -- Note what 1.5.21 changes, and carry 1.5.20's notes forward"
```

Do not tag or push. Shipping the release is the user's call.

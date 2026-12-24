# Stems stereo stage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put a stereo stage beside the Stems screen's spectrum and close the lyric space on tracks without synced lyrics. Move the row meters to dB with a peak hold. Make every Stems visual add back the capture compensation.

**Architecture:** Per stem output, three leaf analysers: mid, and left and right through a `ChannelSplitterNode`. They feed an import-free maths module that turns per-bin power into per-band level, pan and spread. A new canvas component draws those bands as dots. The existing spectrum moves into the left two thirds of a two-column panel. The compensation, which App already computes, is passed down and added on the measuring side only.

**Tech Stack:** React 19 and TypeScript in the renderer, Web Audio `AnalyserNode` and `ChannelSplitterNode`, Canvas 2D. Verification is `npm run typecheck` and `npm run check:stems` (part A under plain node, part D in a hidden Electron window).

**Spec:** `docs/superpowers/specs/2026-12-24-stems-stage-design.md`

## Global Constraints

- Version 1.6.4 is already in `package.json`. Every commit subject is `v1.6.4 -- <Sentence, lower case after the first word, no trailing period>`. Never add a `Co-Authored-By` trailer or any Claude attribution.
- Comments explain why and name the failure they prevent. Section dividers look like `// ── Name ─────────`. Constants carry their unit in the name (`PEAK_HOLD_MS`, `STAGE_LO_HZ`).
- `src/audio/stemStage.ts` and `src/audio/stemEnvelopes.ts` must stay import-free (`import type` is allowed). check:stems part A compiles them standalone with tsc and runs them under plain node.
- Taps are leaves. Nothing new may have a path to the destination or change any output of the player. check:stems part D asserts the sound path, sample by sample.
- Compensation is added to readings only, never in the audio graph (CLAUDE.md, the volume-slider landmine).
- Visualizers are additive. The spectrum's drawing is unchanged except for adding the compensation.
- Part colours come from `PART_COLOURS` and part names from `PART_LABELS` in `src/components/stemColours.ts`.
- **Nothing audible.** Never run `npm run dev`, `npm run check:sink-volume`, `npm run demos:real` or `npm run capture`. A harness page must launch Chromium with `--mute-audio` and connect nothing to `ctx.destination`. Electron windows are hidden (`show: false`).
- Never `kill -9`, `pkill` or `killall` by name. Never use bare `git stash`. Never push or tag. Never commit `CLAUDE.md`, `CLAUDE_CHANGES/`, `audit/`, `release/`, `dist*/`, helper binaries or model files.
- There is no test suite. The evidence is the commands below and their output.

## Review Focus

1. **Mac volume below 100%.** `captureCompensationDb` > 0 must make the stage, meters, lanes and spectrum look as they do at full volume. Task 1 pins `levelFraction` with an offset. Tasks 3 and 4 wire the offset; review checks each read.
2. **A muted or soloed-out part.** It vanishes from the stage (gain 0), as from the spectrum, and stays dim in the lanes, which is unchanged. Task 3 states the rule.
3. **A graph rebuild while Stems is open.** That makes a new player and possibly a new context. The stage's taps must move to the new player and come off the old one even if it is disposed. Task 2 mirrors `stemSpectrumTaps.ts`. Task 3 mirrors StemSpectrum's per-context effect.
4. **Mono, hard-panned and silent material.** These must give finite numbers: pan 0 with spread 0 for mono, pan ±1 with spread 0 when hard-panned, power 0 with no NaN for silence. Task 1 pins all three.
5. **Tracks without synced lyrics, with only plain lyrics, or with lyrics turned off.** The lyric space must close up, and must stay reserved while lyrics are loading. Task 5 owns this.

---

### Task 1: Stage and meter maths, checked in part A

**Files:**
- Create: `src/audio/stemStage.ts`
- Modify: `src/audio/stemEnvelopes.ts` (append exports; existing exports unchanged)
- Modify: `scripts/check-stems.mjs` (part A: tsc file list near line 112, the loads near line 131, new assertions)

**Interfaces:**
- Produces, in `src/audio/stemStage.ts`:
  - `export const STAGE_FFT_SIZE = 4096; export const STAGE_SMOOTHING = 0.7; export const STAGE_LO_HZ = 30; export const STAGE_HI_HZ = 16000; export const STAGE_BANDS_PER_OCTAVE = 12;`
  - `export function stageBandEdges(sampleRate: number, fftSize: number, loHz: number, hiHz: number, perOctave: number): Int32Array` returns bin edges `e[0..n]`. Band b is bins `[e[b], e[b+1])`. The edges are strictly increasing and every band holds at least one bin: a log-spaced edge that rounds onto the previous one is pushed to previous + 1. `e[0] ≥ 1` (no DC). The last edge is ≤ `fftSize / 2`.
  - `export function stageBandCentresHz(edges: Int32Array, sampleRate: number, fftSize: number): Float32Array` gives the geometric centre of each band's frequency span, one per band.
  - `export interface StageBands { power: Float32Array; pan: Float32Array; spread: Float32Array }` and `export function createStageBands(count: number): StageBands`.
  - `export function measureStageBands(dbL: Float32Array, dbR: Float32Array, dbM: Float32Array, edges: Int32Array, out: StageBands): void` implements the spec's Measurement section exactly. The inputs are `getFloatFrequencyData` dB per bin, where −Infinity means zero power. Point-source rule: if `min(PL, PR) <= 1e-6 * max(PL, PR)`, then spread = 0. All-zero power gives power 0, pan 0 and spread 0.
  - `export interface StagePart { powerDb: number; pan: number; panSpread: number; log2Hz: number; log2HzSpread: number }` and `export function summarizeStagePart(bands: StageBands, centresHz: Float32Array, minPower: number): StagePart`. Pan and log2 Hz are power-weighted means over bands whose power is ≥ `minPower`. The spreads are the matching power-weighted standard deviations. `powerDb` is 10·log10 of the summed power. With nothing above `minPower`: powerDb −Infinity, everything else 0.
- Produces, in `src/audio/stemEnvelopes.ts`:
  - `export const LEVEL_FLOOR_DB = -48;`
  - `export function levelFraction(linear: number, offsetDb: number): number` = clamp(1 − (20·log10(linear) + offsetDb) / LEVEL_FLOOR_DB, 0, 1), and 0 for `linear <= 0`.
  - `export function meterPeak(ring: EnvelopeRing, stem: number, points: number): number` is the max of `laneValue` for ages 0 to points − 1.
  - `export const PEAK_HOLD_MS = 1000; export const PEAK_FALL_PER_S = 0.5;`, then `export interface PeakHold { value: number; heldMs: number }` and `export function holdPeak(hold: PeakHold, level: number, dtMs: number): PeakHold`. It returns a new object and never mutates its argument. If `level >= hold.value`, it returns `{ value: level, heldMs: 0 }`. Otherwise heldMs grows by dtMs. Once heldMs passes PEAK_HOLD_MS, the value falls at PEAK_FALL_PER_S per second, never below `level`.

- [ ] **Step 1: Write the part A assertions first.** Add both modules to the tsc list and the loads, and assert:
  - `levelFraction(1, 0) === 1`. `levelFraction(10 ** (-24 / 20), 0)` within 1e-9 of 0.5. `levelFraction(10 ** (-24 / 20), 24) === 1`. `levelFraction(0, 64) === 0`. `levelFraction(10 ** (-60 / 20), 0) === 0`.
  - `meterPeak` returns the largest of the newest N points and ignores an older, louder one. With fewer points than N recorded, it reads what is there.
  - `holdPeak`: a rise is taken at once with heldMs reset. It holds through 1000 ms. After 1500 ms in total, `value` is 0.5 × 0.5 s = 0.25 below the start (start 0.8, level 0.2: expect 0.55 ± 1e-9). It never falls below `level`. The input object is unchanged.
  - `stageBandEdges(48000, 4096, 30, 16000, 12)`: strictly increasing, `e[0] >= 1`, last ≤ 2048, and the band holding 55 Hz differs from the band holding 110 Hz. The same holds at 44100.
  - `measureStageBands` with one band of bins 10 to 13, every bin set alike:

    | Case | dbL, dbR, dbM | Expected |
    |---|---|---|
    | identical | −20, −20, −20 | pan 0, spread 0 |
    | hard left | −20, −Infinity, −20 − 20·log10(2) | pan −1, spread 0 |
    | unrelated | −20, −20, −20 − 10·log10(2) | pan 0, spread 0.5 |
    | opposite phase | −20, −20, −Infinity | spread 1 |
    | half right | L amplitude 0.5, R 1, M 0.75 (dB = 20·log10 of each) | pan 0.6, spread 0 |
    | silence | all −Infinity | power 0, pan 0, spread 0, nothing NaN |

    Tolerance is 1e-6.
  - `summarizeStagePart` with two equal-power bands at pans −0.5 and +0.5: pan 0, panSpread 0.5, and log2Hz equal to the mean of the two centres' log2. With all power below `minPower`: powerDb −Infinity and no NaN anywhere.

- [ ] **Step 2: Run it and see it fail.** Run `npm run check:stems -- --only A`. Expected: FAIL, because tsc cannot find `src/audio/stemStage.ts`, or the new exports are undefined.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Run** `npm run check:stems -- --only A` and `npm run typecheck`. Expected: part A passes with the new cases listed, and typecheck is clean.
- [ ] **Step 5: Commit.** `v1.6.4 -- Add the stage's band maths and the meters' dB scale and peak hold, checked in part A`

### Task 2: The stage's taps, checked on the real player in part D

**Files:**
- Create: `src/audio/stemStageTaps.ts`
- Modify: `src/audio/stemSpectrumTaps.ts` (export the existing `FIRST_STEM_OUTPUT` and `STEM_COUNT`, nothing else)
- Modify: `scripts/check-stems.mjs` (part D: the probe bundle's exports near line 2195, `PLAYER_PROBE`, `PLAYER_TESTS` near line 2163, two new checks)

**Interfaces:**
- Consumes: `STAGE_FFT_SIZE`, `STAGE_SMOOTHING`, `stageBandEdges`, `createStageBands` and `measureStageBands` from Task 1.
- Produces, in `src/audio/stemStageTaps.ts`:
  - `export interface StageTaps { mid: AnalyserNode[]; left: AnalyserNode[]; right: AnalyserNode[]; splitters: ChannelSplitterNode[] }`, each array in STEM_ORDER.
  - `export function createStageTaps(ctx: BaseAudioContext): StageTaps`. Every analyser has fftSize `STAGE_FFT_SIZE`, smoothing `STAGE_SMOOTHING`, minDecibels −110 and maxDecibels 0. The splitters have 2 outputs, and each splitter connects to its left and right analysers here, once.
  - `export function connectStageTaps(node: AudioWorkletNode, taps: StageTaps): void` connects output `FIRST_STEM_OUTPUT + i` to `mid[i]` and to `splitters[i]`.
  - `export function disconnectStageTaps(node: AudioWorkletNode, taps: StageTaps): void` undoes only those connections, each wrapped in try/catch, so it is safe on a disposed node, as in `disconnectSpectrumTaps`.
- The file's header comment records the measurement: on Electron 33.4.11, a splitter in front of leaf analysers hears each channel exactly, attached before a render or during one, and part D asserts it.

- [ ] **Step 1: Write the part D checks first.** Add a `renderWired('stage', …)` run modelled on the `'spectrum'` run (around line 1773), with the same attach, read and detach seconds: attach at `SPECTRUM_ATTACH_S`, read at `SPECTRUM_READ_S`, detach at `SPECTRUM_DETACH_S`. At the read, take each analyser's `getFloatTimeDomainData` and, for the bass stem (index 1), all three analysers' `getFloatFrequencyData`. Then add two checks, both listed in `PLAYER_TESTS`:
  - **`stage-taps-leave-sound-path`:** the same `expectOutput` lines as `spectrum-taps-leave-sound-path`. For every stem i, the left analyser's time data equals `stems[i][0]`, the right equals `stems[i][1]`, and the mid equals `(stems[i][0] + stems[i][1]) / 2`, at the same frame alignment and `TOLERANCE` as the spectrum check. Each also has energy > 0.
  - **`stage-reads-pan-and-width`:** run `measureStageBands` on the bass frequency data with `stageBandEdges(RATE_HZ, STAGE_FFT_SIZE, STAGE_LO_HZ, STAGE_HI_HZ, STAGE_BANDS_PER_OCTAVE)`. Its left and right sines are equal in level, π/3 apart at 55 Hz and 2π/3 apart at 110 Hz (see `sinePair`). So the band holding 55 Hz must read |pan| ≤ 0.05 and |spread − 0.25| ≤ 0.05, and the band holding 110 Hz |pan| ≤ 0.05 and |spread − 0.75| ≤ 0.05. Also run it on the drums stem, which is independent noise in each channel. Over the bands from 1 kHz to 10 kHz, the mean spread must fall in [0.35, 0.65] and the mean |pan| must be ≤ 0.15. If the noise bounds fail while the sines pass, report the measured values instead of widening them silently.
- [ ] **Step 2: Run it and see it fail.** Run `npm run check:stems -- --only D`. Expected: FAIL, because the import of `stemStageTaps` does not resolve. Part D is silent: it renders offline in a hidden window.
- [ ] **Step 3: Implement `stemStageTaps.ts` and the two exports.**
- [ ] **Step 4: Run** `npm run check:stems -- --only D` and `npm run typecheck`. Expected: every case in `PLAYER_TESTS` passes, including the two new ones, and typecheck is clean.
- [ ] **Step 5: Commit.** `v1.6.4 -- Hang the stage's left, right and mid analysers off each stem, checked on the real player`

### Task 3: The stage component and the two-column panel

**Files:**
- Create: `src/components/StemStage.tsx`
- Modify: `src/components/stemColours.ts` (add `PART_LABELS`, moved from StemsScreen)
- Modify: `src/components/StemsScreen.tsx` (the panel markup, the new prop `captureCompensationDb: number` passed to StemStage, use the moved `PART_LABELS`)
- Modify: `src/App.tsx` (pass `captureCompensationDb={captureCompensationDb}` to `<StemsScreen>`)
- Modify: `src/App.css` (Stems block: `.stems-panel`, `.stems-stage`; move `flex: 1 1 auto` and `min-height: 120px` from `.stems-spectrum` to `.stems-panel`)

**Interfaces:**
- Consumes: Task 1's maths and Task 2's taps.
- Produces: `export function StemStage(props: { player: StemsPlayer | null; mix: StemMix; active: boolean; compensationDb: number })`, and `export const PART_LABELS: Record<StemName, string>` in stemColours.ts.

Requirements:
- **Lifecycle.** Copy StemSpectrum's: one set of taps per context, re-hung on every new player, taken off on cleanup. Use `useFrameBudget` and `frameDue` for the frame loop, schedule nothing while inactive, and size the canvas with a ResizeObserver in device pixels. Read the analysers only on frames that draw. Allocate bin buffers once per context and band arrays once per edge set.
- **Panel markup.** `<div className="stems-panel">` contains the existing `<div className="stems-spectrum">` and a new `<div className="stems-stage">`. CSS: grid, `grid-template-columns: minmax(0, 2fr) minmax(0, 1fr)`, gap 16px. `.stems-stage` gets the same box styling as `.stems-spectrum`. Both canvases are `.stems-canvas`.
- **Axes.** Pan runs from −1 (left edge of the plot) to +1. Frequency runs on a log scale from `STAGE_LO_HZ` (bottom) to `STAGE_HI_HZ` (top). Faint grid lines at pan −1, −0.5, 0, 0.5, 1 and at 100 Hz, 1 kHz, 10 kHz. Labels "100 Hz", "1 kHz", "10 kHz" go left of the plot, and "Left", "Centre", "Right" under it. All text is at least 10 CSS px, scaled by DPR, in the spectrum's axis colour.
- **Which parts draw.** Skip a part whose effective gain (`effectiveGains(mix).gains`) is not > 0. Draw in the order `other, bass, drums, vocals`, as the spectrum does.
- **Dots.** For each band, compute level dB = 10·log10(power) + 20·log10(gain) + compensationDb. Bands at or above the floor draw dots, with dot count and alpha rising to full at the top level. Starting constants: `STAGE_FLOOR_DB = -80`, `STAGE_TOP_DB = -20`, at most 5 dots per band. Each dot sits at pan + spread · (1 − |pan|) · j, where j ∈ [−1, 1] comes from a deterministic hash of (part, band, dot, time bucket at 12 Hz). Its y is the band centre, jittered inside the band's span. Use `'lighter'` compositing and the part's `PART_COLOURS` colour. No `Math.random`.
- **Glow and label.** Per part, a soft radial glow at `summarizeStagePart`'s centroid, sized from panSpread and log2HzSpread. The part's `PART_LABELS` name sits beside the centroid, kept inside the canvas. A label that would overlap an earlier one moves vertically. Skip the glow and label when powerDb + gain + compensation is under floor + 10.
- **Tuning.** Tune the floor, top, dot size and glow by screenshot (below), and report the final constants with the reason for any change.
- **Screenshots.** Verify visually with a scratch harness, never committed. Serve a page that mounts `<StemStage>` and `<StemSpectrum>` side by side in a `.stems-panel`, using the repo's `App.css`. The `player` is a stand-in `{ node }`: an `AudioWorkletNode` with 6 stereo outputs whose outputs 2 to 5 play stereo test stems. Use the stems below, or part D's.
  - **Drums:** a kick-like 60 Hz burst every 0.5 s centred, plus hats as decorrelated high-passed noise leaning right.
  - **Bass:** a centred mono 80 Hz sine with harmonics.
  - **Other:** wide pads, as different detuned chords on each side.
  - **Vocals:** a centred 220–440 Hz harmonic tone.

  Connect nothing to the destination and launch with `--mute-audio`. playwright-core and the headless shell are at the paths in `~/.claude/projects/-Users-omkar-Coding-Audio-Visualizer/memory/browser-harness-testing.md`. Screenshot at a 1440 × 900 viewport, and once at 700 px wide. Put the image paths in the report.

- [ ] **Step 1:** Build the harness, with StemStage rendering only the axes, and screenshot it. Expected: the grid and labels are visible, nothing is clipped, and there are no console errors.
- [ ] **Step 2:** Implement the dots, glow and labels. Screenshot. Expected: drums tall and centred with hats right of centre up top, bass low and narrow, pads spread wide, the vocal centred mid-height, and four non-overlapping labels. Then mute a part by setting its gain to 0 through `mix`, and that part's dots vanish.
- [ ] **Step 3:** Wire the panel markup, CSS and props in StemsScreen and App. Run `npm run typecheck` (clean) and `npm run check:stems -- --only A,D` (pass).
- [ ] **Step 4: Commit.** `v1.6.4 -- Draw a stereo stage beside the spectrum on the Stems screen`

### Task 4: Meters in dB with a peak hold, and compensation for the lanes, spectrum and meters

**Files:**
- Modify: `src/components/StemsScreen.tsx` (meter loop; pass `compensationDb` to StemLanes and StemSpectrum; a peak marker element inside `.stems-meter`)
- Modify: `src/components/StemLanes.tsx` (prop `compensationDb: number`; use `levelFraction` and `LEVEL_FLOOR_DB` from stemEnvelopes in place of the local `LANE_FLOOR_DB` maths; add the offset to the "what the last frame was drawn from" key so a slider move redraws)
- Modify: `src/components/StemSpectrum.tsx` (prop `compensationDb: number`, read through a ref; `db += gainDb + compensationDb`)
- Modify: `src/App.css` (`.stems-meter` gets `position: relative`; add `.stems-meter-peak`, a 2 px white tick at `left: calc(var(--peak, 0) * 100%)` inside the meter, not shown at 0)

**Interfaces:**
- Consumes: `levelFraction`, `meterPeak`, `holdPeak`, `PeakHold` and `LEVEL_FLOOR_DB` (Task 1). Consumes `captureCompensationDb` on StemsScreen (Task 3).

Requirements:
- **Meter level.** Each meter's level is `levelFraction(meterPeak(envelopes, idx, METER_WINDOW_POINTS) * gains[idx], compensationDb)`, with `const METER_WINDOW_POINTS = 10` (100 ms at `ENVELOPE_INTERVAL_MS` 10). It is written as `--level`. The peak hold per row comes from `holdPeak`, with dtMs from the rAF timestamps, and is written as `--peak`.
- **Frame skipping.** The loop may skip a frame only when the ring, the gains and the compensation are unchanged and no hold is falling.
- **Unchanged behaviour.** The lanes still draw pre-gain with dim non-heard parts. The spectrum's look is unchanged apart from the offset.
- [ ] **Step 1:** Implement.
- [ ] **Step 2: Run** `npm run typecheck` (clean) and `npm run check:stems -- --only A,D` (pass).
- [ ] **Step 3: Check it in the harness.** Use Task 3's harness: its notes are in the Task 3 report, and its files are in the scratchpad that report names. Render StemsScreen's meters, or the lanes, with a ring holding −20 dB points. Screenshot at offset 0 and at offset 32 with points at −52 dB. Expected: the two look the same, and at −20 dB a meter fills about 58%.
- [ ] **Step 4: Commit.** `v1.6.4 -- Read the Stems meters in dB with a peak hold, and add back the Mac volume on every Stems visual`

### Task 5: Close the lyric space on tracks without synced lyrics

**Files:**
- Modify: `src/components/StemsScreen.tsx` (prop `lyricsShown: boolean`; read the heard track's lyrics; `data-lyric-space` on the section)
- Modify: `src/App.tsx` (pass `lyricsShown={settings.showLyrics}`)
- Modify: `src/App.css` (add `.stems-screen[data-lyric-space='none'] { padding-bottom: 18px; }` with a comment; the existing reserved padding rule and its comment stay unchanged)

Requirements:
- **Reading the lyrics.** In StemsScreen, call `useHeardPlayback()` and `useLyrics(...)` with exactly the arguments ImmersiveLyrics passes (`src/components/ImmersiveLyrics.tsx`, around line 91). The module cache and in-flight dedupe then share one fetch.
- **When to reserve.** `data-lyric-space` is `'reserved'` when `lyricsShown && (lyrics.loading || lyrics.lines.length > 0)`. Otherwise it is `'none'`, which covers plain-only lyrics, an instrumental track, no track, and lyrics switched off.
- **No transition.** Do not animate the padding change. The canvases re-layout on resize, and a transition repaints them blank for its whole length.
- [ ] **Step 1:** Implement.
- [ ] **Step 2: Run** `npm run typecheck` (clean).
- [ ] **Step 3: Check it in the harness.** Use Task 3's harness: its notes are in the Task 3 report, and its files are in the scratchpad that report names. Show that the computed `padding-bottom` of `.stems-screen` is 18px with `data-lyric-space='none'`, and the reserved formula's value with `'reserved'`.
- [ ] **Step 4: Commit.** `v1.6.4 -- Give the lyric's space back to the Stems panel when a track has no synced lyrics`

### Task 6: Release notes and the Stems description

**Files:**
- Modify: `CHANGELOG.md` (new `## 1.6.4 (prompt)` section above 1.6.3)
- Modify: `README.md` (the Stems paragraph, line 115)
- Modify: `docs/index.html` (the Stems paragraph, line 331)

Requirements:
- **The new bullets.** Write them in the user's words, as the existing ones are: no internals, and most important first, because the post-install notice shows only four.
  1. The stereo stage, and what across, up and spread mean.
  2. The lyric space closing on tracks without synced lyrics.
  3. Meters that read like the lanes and hold their peak.
  4. The Stems screen's visuals no longer shrinking when the Mac's volume is down.
- **What follows them.** A blank line, then 1.6.3's section body whole. This is the precedent 1.6.3 set by carrying 1.6.2's notes, because 1.6.3 shipped the same day.
- **README and site.** Where they say each part gets "its own layer in one spectrum", add the stage in the same plain style.
- [ ] **Step 1:** Write.
- [ ] **Step 2: Run** `node scripts/release-notes.mjs v1.6.4 --check`. Expected: exit 0, printing the section.
- [ ] **Step 3: Commit.** `v1.6.4 -- Note what 1.6.4 changes, carry 1.6.3's notes forward, and describe the stage`

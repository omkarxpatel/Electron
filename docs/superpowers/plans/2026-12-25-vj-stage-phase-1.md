# VJ stage, Phase 1: the Stage window — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A separate Stage window that shows a 3D stage from the crowd, builds and saves stage designs, and runs a light show that follows the music playing in the app.

**Architecture:** Pure, import-free show logic under `src/stage/` (model, features, beat clock, sections, director, palette), checked by `npm run check:stage`. The show is computed into a hardware-neutral `FixtureFrame` (pure, checked); the three.js scene ported from the approved mockup is one consumer of it, and a later DMX or laser output is another (spec D10). A third Vite entry, `stage.html`, in its own `BrowserWindow`, fed with audio features from the main window over a `MessageChannelMain` port pair.

**Tech Stack:** Electron 33, React 19, Vite 6, TypeScript 5.7, three 0.188 (new), esbuild (already a dependency of Vite) for the stubbed-electron check.

**Spec:** `docs/superpowers/specs/2026-12-25-vj-stage-design.md`. Reference implementation: `docs/superpowers/specs/2026-12-25-vj-stage-mockup.html` (cited below as "mockup Lxxx").

## Global Constraints

- Work only in the worktree `/Users/omkar/Coding/Audio Visualizer/.claude/worktrees/vj-stage`, branch `vj-stage`. Never `cd` into another worktree. Never push.
- Commit subject: `v2.0.0 -- <Sentence in lower case after the first word, no trailing period>`. A body explains why. **No `Co-Authored-By` trailer and no Claude attribution of any kind.** Do not change `version` in `package.json`.
- Never run `npm run dev` (it kills running instances), `npm run demos:real`, or anything audible. Harness windows use the recipe `show: false, focusable: false, transparent: true, opacity: 0`, then `setIgnoreMouseEvents(true)` and `showInactive()`.
- Modules listed in `check:stage` are import-free: `import type` only. A value import makes them fail under plain node.
- Comments explain why and name the failure they prevent. Section dividers are `// ── Name ─────────`. Constants carry units: `_MS`, `_S`, `_HZ`, `_DB`, `_BEATS`. State uses discriminated unions (`kind: '...'`), not booleans.
- User-facing copy comes from the mockup word for word where the mockup has it. Plain sentences, sentence case.
- `src/App.tsx` is being rewritten by another session. Touch it only where Task 7 says: one import and one hook call.
- New dependencies: `three@0.188.0` and `@types/three` (matching minor) only.
- Strobes: at most 3 flashes per second unless Full-speed strobes is on (spec D8).
- Verification commands, run from the worktree: `npm run typecheck`, `npm run check:stage`.
- Scratchpad for throwaway harnesses: `/private/tmp/claude-501/s/811376584764/scratchpad`. Browser driving uses `require('/Users/omkar/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core')`, with `chromium.launch({ args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'] })`. Vite harness recipe: memory note `browser-harness-testing` (symlink `node_modules`, `server.fs.allow`, own `cacheDir`). Mockup reference screenshots are in `.../scratchpad/shots/`.

## Review Focus

1. **Main window minimized or hidden to the menu bar while the stage is on a projector.** The stage must keep moving. Covered by the throttle-hold assertions in Task 4 and the end-to-end run in Task 9.
2. **Either window reloads (⌘R, or a crash and reload).** The feed reconnects without reopening anything. Covered by Task 4's assertion that ports are re-sent after each window's `did-finish-load`.
3. **Corrupt, old or hand-edited `av.stage.v1`.** The window opens on the festival stage and never crashes, and wildly out-of-range numbers come back clamped. Covered by Task 1's `sanitizeStore` fuzz cases.
4. **Music paused, or a silent input with a noise floor.** Idle look: no strobes, no CO2 or flames firing on noise. Covered by Task 2's gate case and Task 3's idle case.
5. **Fast music**, such as 174 BPM drum and bass, with 16th-note strobes. Still at most 3 flashes per second. Covered by Task 3's strobe-cap sweep and, on what hardware would receive, Task 5's fixture-level cap.

---

### Task 1: Stage model, palettes and the check

**Files:**
- Create: `src/stage/types.ts`, `src/stage/model.ts`, `src/stage/palette.ts`, `scripts/check-stage.mjs`
- Modify: `package.json` (add script `"check:stage": "node scripts/check-stage.mjs"` after `check:stems`)

**Interfaces:**
- Produces, in `types.ts` (types only):
  - `ItemKind = 'deck'|'booth'|'barrier'|'truss'|'crowd'|'speaker'|'sub'|'laser'|'heads'|'tubes'|'strobe'|'blinder'|'screen'|'co2'|'flame'|'spark'`
  - `PaletteId = 'neon'|'ice'|'gold'|'blue'|'red'|'white'|'cyanpink'|'acid'`
  - `Room { w: number; d: number; h: number; z0: number }`
  - `StageItem { id: string; kind: ItemKind; name: string; x: number; y: number; z: number; yaw: number; w?; d?; h?; count?; gap?; tilt?; spread?; beams?; speed?; density?: number; legs?; flip?; edge?: boolean; pattern?: string; colorMode?: 'solid'|'two'|'rainbow'|'palette'|'beat'; color?; color2?: string; driver?: 'kick'|'bass'|'hats'|'vocals'|'level'|'always'; content?: string; text?: string }`. The fields and value sets are exactly the mockup's `DEF`, `CMODES`, `DRIVERS` and `CONTENTS` (mockup L431–L462).
  - `Stage { v: 1; id: string; name: string; room: Room; pal: PaletteId; haze: number; items: StageItem[] }`
  - `ViewId = 'floor'|'front'|'back'|'balcony'|'booth'|'side'`
  - `StageStore { v: 1; currentId: string; user: Stage[]; view: ViewId; haze: number }`
  - `FieldSpec = { key: string; label: string } & ({ type: 'range'; min: number; max: number; step: number; unit: string } | { type: 'select'; options: [string, string][] } | { type: 'check' } | { type: 'color' } | { type: 'text' })`
- Produces, in `model.ts`:
  - `DEF`, `FIELDS: Record<ItemKind, FieldSpec[]>`, `ADD_GROUPS: [string, [ItemKind, string][]][]`, ported from mockup L443–L483.
  - `BUILT_IN: Stage[]` (ids `festival`, `club`, `round`, `hall`, items from mockup L700–L791).
  - `BUILT_IN_INFO: Record<string, { blurb: string; list: string[] }>`
  - `newItem(kind: ItemKind, taken: ReadonlySet<string>): StageItem`
  - `mirrorItem(it: StageItem, taken: ReadonlySet<string>): StageItem`: mockup L697–L698, so x and yaw are negated, `flip` toggled, and " L"/" R" swapped or " mirror" appended.
  - `duplicateItem(it: StageItem, room: Room, taken: ReadonlySet<string>): StageItem`: mockup L1845, so " copy" is appended and x is +1 clamped to the room.
  - `sanitizeStage(v: unknown): Stage | null`
  - `sanitizeStore(v: unknown): StageStore`
  - `fixtureCount(s: Stage, kind: ItemKind): number`: the sum of `count`, else 1 per item.
  - `ROOM_LIMITS = { w: [8, 120], d: [10, 140], h: [3, 60] }`, from mockup L1649.
- Produces, in `palette.ts`:
  - `PALS: Record<PaletteId, { name: string; c: [string, string, string] }>` (mockup L440)
  - `keyPalette(camelot: string): [string, string, string] | null`: mockup `keyInfo` (L519) and `songPal`.
  - `pickPalette(i: { key: string | null; album: string[] | null; stagePal: PaletteId }): [string, string, string]`: key, else album (padded by repeating), else `PALS[stagePal].c`.

- [ ] **Step 1: Write `scripts/check-stage.mjs` with the model and palette cases.** Follow `scripts/check-enhancer.mjs`: compile the listed `src/stage/*.ts` with `tsc` into a temp dir, import them, and print one line per assertion. Exit 1 on any failure. Cases:
  - Every `BUILT_IN` stage passes through `sanitizeStage` unchanged (deep equal).
  - Item ids are unique within each built-in.
  - Every built-in item's numeric fields sit inside its `FIELDS` range.
  - `fixtureCount(festival, 'laser') === 8`, `'heads' === 18`, `'strobe' === 8`, `'co2' === 6`. These are the mockup's card copy (L703).
  - `sanitizeStore` of each of these returns a store whose `currentId` is `'festival'` and whose `user` is `[]`: `undefined`, `null`, `'x'`, `42`, `[]`, `{v:2}`, `{v:1,user:'x'}`.
  - A stored user stage with `room.w = 1e9`, `items[0].count = -5`, `items[0].kind = 'nope'` and `items[1].color = 'javascript:'` comes back with `w = 120`, the unknown item dropped, `count` clamped to its minimum, and the colour reset to `DEF`'s.
  - `mirrorItem` of `{x: -12, yaw: -8, name: 'Truss laser outer L'}` gives `{x: 12, yaw: 8, name: 'Truss laser outer R'}` and a fresh id.
  - `keyPalette('8A')` is three `#rrggbb` strings. `keyPalette('13A')`, `keyPalette('')` and `keyPalette('8C')` are `null`.
  - The hue of `keyPalette('9A')[0]` is 1/12 of the circle from `keyPalette('8A')[0]`, within 0.01.
  - `pickPalette({key:null, album:['#112233'], stagePal:'neon'})` gives `['#112233','#112233','#112233']`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: it fails, because the modules don't exist.
- [ ] **Step 3: Implement `types.ts`, `model.ts` and `palette.ts`.** Port values verbatim from the mockup. `sanitizeStage` rebuilds every item from `DEF[kind]` and copies over only keys in `FIELDS[kind]` plus `id`, `name`, `x`, `y`, `z` and `yaw`. Numbers are clamped to range and non-finite ones replaced by `DEF`. Colours must match `/^#[0-9a-f]{6}$/i`. Select values must be among the options. Names are cut to 60 characters. Ids are re-issued when duplicated.
- [ ] **Step 4: Run `npm run check:stage` and `npm run typecheck`.** Expected: all PASS, and typecheck clean.
- [ ] **Step 5: Commit**: `v2.0.0 -- Add the stage model, its presets and palettes, and check:stage`.

### Task 2: Audio features and the beat clock

**Files:**
- Create: `src/stage/features.ts`, `src/stage/beatClock.ts`
- Modify: `scripts/check-stage.mjs` (add both modules and the cases below)

**Interfaces:**
- Produces, in `types.ts` (add): `Features { kick: number; bass: number; hats: number; vocals: number; level: number }`, all from 0 to 1.
- Produces, in `features.ts`:
  - `SPECTRUM_BANDS = 32`
  - `createFeatureState(): FeatureState`
  - `computeFeatures(s: FeatureState, binsDb: Float32Array, sampleRate: number, fftSize: number, tS: number): { features: Features; spectrum: number[] }`. Bands as in the spec's table. Adaptive peak: instant attack, release half-life `AGC_HALF_LIFE_S = 4`. A band whose mean power is under `GATE_DBFS = -70` reads 0. `spectrum` is 32 log-spaced bands over 40 Hz–16 kHz, from 0 to 1, against the same adaptive peak.
- Produces, in `beatClock.ts`:
  - `createBeatClock(): BeatClockState`
  - `stepBeatClock(s: BeatClockState, tS: number, kick: number, bpm: number | null): { beat: number; bpm: number; locked: boolean; onset: boolean }`
  - Rules from the spec. An onset is `kick ≥ 0.5` rising, with a refractory 0.6 beat. The correction window is ±0.25 beat at gain 0.15. Default 120 BPM. `locked` means at least 4 onsets matched in the last 8 beats.

- [ ] **Step 1: Add the failing cases to `check-stage.mjs`.** Bins are synthesised as dB arrays at `fftSize = 4096`, 48 kHz.
  - Pink-ish full-band bins at -20 dBFS for 10 s give `level > 0.6`.
  - The same bins 30 dB quieter, after 20 s, give `level` within 0.1 of the loud case. This is the AGC.
  - All bins at -90 dBFS for 10 s give every feature `< 0.02`. This is the gate.
  - A 60 Hz burst (bins near 60 Hz at -10 dBFS for one frame every 0.5 s, else -60) gives `kick > 0.5` on burst frames and `< 0.2` two frames later.
  - Clock: a click train at 124 BPM, stepped at 60 fps with `bpm=124`, has a phase error under 0.05 beat after 8 beats.
  - The same train started 0.3 beat late converges under 0.05 within 16 beats.
  - A 2 s gap with no kicks advances `beat` by 124/60×2 ±1%.
  - `beat` never decreases over a run that switches the given bpm from 124 to 128 mid-way.
  - With `bpm=null` throughout, the reported bpm is 120.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement `features.ts` and `beatClock.ts`.**
- [ ] **Step 4: Run `npm run check:stage` and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit**: `v2.0.0 -- Turn the analyser into stage features, and keep a beat clock from the kick`.

### Task 3: Live sections and the director

**Files:**
- Create: `src/stage/sections.ts`, `src/stage/director.ts`
- Modify: `src/stage/types.ts`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts` (add):
  - `LaneId = 'screens'|'lasers'|'beams'|'tubes'|'strobes'|'co2'|'flame'|'spark'`
  - `SectionId = 'intro'|'groove'|'build'|'drop'|'break'`
  - `Cue { id: string; lane: LaneId; s: number; e: number; lvl: number; pat: string; pal: 'song'|'songAlt'|'fixture'|PaletteId; content: string; rate: 'hit'|'beat'|'8th'|'16th'|'ramp'; fire: 'once'|'bar'|'beat' }`. `s` and `e` are in beats, and `e` may be `Infinity`.
  - `LaneLook { on: boolean; lvl: number; pat: string; pal: Cue['pal'] | null; content: string; age: number; fires: number[]; flashAge: number }`
  - `Lanes = Record<LaneId, LaneLook>`
  - `Toggles { freeze: boolean; blinder: boolean; blackout: boolean; safety: boolean; haze: number; fullStrobe: boolean }`
- Produces, in `sections.ts`:
  - `createSectionState(): SectionState`
  - `resetSections(s: SectionState): void`
  - `stepSections(s: SectionState, tS: number, beat: number, f: Features): { section: SectionId; startBeat: number; dropIndex: number }`
  - The rules and constants are in the spec under "Live sections": `SHORT_S = 2`, `LONG_S = 16`, `INTRO_BARS = 8`, `MIN_DWELL_BARS = 4`, `DROP_RATIO = 1.15`.
- Produces, in `director.ts`:
  - `LANES` (mockup L484–L493, without `col`), `CUE_DEFAULTS` (mockup `CUEDEF`).
  - `sectionCues(type: SectionId, s: number, e: number, dropIndex: number, lastDrop: boolean): Cue[]`. This is a port of mockup `autoCues` (L592–L626) for one section. When `e === Infinity`, a cue the mockup places relative to the section's end goes relative to its start instead. Build strobes run from `s+16` with `rate 'ramp'`, and the ramp progresses over 16 beats. The `lastDrop` extras are skipped.
  - `resolveLanes(cues: readonly Cue[], beat: number, bpm: number, fullStrobe: boolean): Lanes`. This is a port of mockup `resolveLanes` and `flashAge` (L662–L693). Later cues win, and hit lanes keep a 2.5 s tail.
  - `strobeIntervalBeats(rate: Cue['rate'], relBeat: number, lenBeats: number, bpm: number, fullStrobe: boolean): number`: the rate's interval, doubled until it is `≥ bpm/180` unless `fullStrobe`.
  - `createDirector(): DirectorState`
  - `stepDirector(s: DirectorState, i: { beat: number; bpm: number; section: SectionId | 'idle'; startBeat: number; dropIndex: number; fullStrobe: boolean }): Lanes`. It regenerates cues when the section or `startBeat` changes, and skips a `co2` cue if one started under `CO2_COOLDOWN_BEATS = 32` ago. `'idle'` gives beams `sweep` at 0.15 and every other lane off.

- [ ] **Step 1: Add the failing cases.**
  - Strobe cap: for bpm 60–200 in steps of 2, and rates `16th`, `8th`, `beat` and `ramp` at 90% progress, `strobeIntervalBeats × 60 / bpm ≥ 1/3 s - 1e-9` with `fullStrobe=false`. With `fullStrobe=true`, `16th` is 0.25 beat.
  - At 174 BPM, a drop's last strobe cue resolved over 4 s of beats at 60 fps never yields two flashes (a `flashAge` reset) closer than 1/3 s.
  - Idle: `stepDirector` with `section:'idle'` gives `strobes`, `co2`, `flame` and `spark` all `on: false`.
  - CO2 cooldown: two drop entries 16 beats apart produce one CO2 fire, and 40 beats apart produce two.
  - First drop (`dropIndex 0`): flame fires at bars 0–7, which is 8 fires over 32 beats, and no spark.
  - Second drop: spark on and no flame.
  - `sectionCues('drop', 0, 128, 0, false)` matches the mockup's cue list for a 32-bar first drop: lanes, `s`, `e`, `pat`, `pal`, `rate` and `fire`, excluding ids.
  - Sections, fed synthetic features at 60 fps and 124 BPM:
    - bars 0–7 are `intro`;
    - steady groove for 32 bars never reports `drop`;
    - kick 0 with low level for 8 bars after a groove reports `break` on a bar boundary;
    - rising level with hats up and bass down reports `build`;
    - kick and bass returning at 1.3× the long average reports `drop` within 1 bar;
    - every change lands on `beat % 4 === 0`, within one frame;
    - no section other than a `drop` entry lasts under 4 bars.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement `sections.ts` and `director.ts`.**
- [ ] **Step 4: Run `npm run check:stage` and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit**: `v2.0.0 -- Guess the song's section from its energy, and light each one the way the mockup does`.

### Task 4: The Stage window and its feed

**Files:**
- Create: `stage.html` (CSP as `notch.html`), `src/stage/main.tsx`, `src/stage/StageApp.tsx` (placeholder this task), `src/stage/stage.css`, `src/stage/feedClient.ts`, `electron/stageWindow.ts`, `electron/throttleHolds.ts`
- Modify:
  - `vite.config.ts`: add `stage` to `rollupOptions.input`.
  - `electron/main.ts`:
    - the Window submenu;
    - the learner keep-awake code at ~L790–L830, so it uses `throttleHolds`;
    - call `initStageWindow`.
  - `electron/preload.ts`, `src/types/api.d.ts`, `scripts/check-stage.mjs`.

**Interfaces:**
- Produces, in `types.ts` (add):
  - `FeedMessage = { kind: 'audio'; t: number; features: Features; spectrum: number[]; bpm: number | null; bpmConfidence: number } | { kind: 'track'; id: string | null; title: string; artist: string; key: string | null; palette: string[] | null; isPlaying: boolean }`
- Produces, in `electron/throttleHolds.ts`:
  - `setThrottleHold(wc: WebContents, holder: 'learner' | 'stage', on: boolean): void`. It applies `wc.setBackgroundThrottling(noHoldsLeft)`, and holds on a destroyed `wc` are dropped.
  - `throttleHolders(wc: WebContents): string[]`
- Produces, in `electron/stageWindow.ts`:
  - `initStageWindow(getMain: () => BrowserWindow | null, userDataDir: string): void`
  - `openStageWindow(): void`
  - It registers `ipcMain.handle('stage:open')`.
  - On each `did-finish-load` of either window while both exist, it creates a `MessageChannelMain`, posts `port1` to main with `webContents.postMessage('stage:port', null, [port1])` and `port2` to the stage window the same way, and closes the previous pair.
  - On stage close it sends `stage:closed` to main and releases the `'stage'` throttle hold.
  - Bounds go to `<userData>/stage-window.json`. They are ignored if they intersect no display's workArea. The default is 1280×800, centred on the main window's display. Minimum size 960×600, `title: 'Stage'`.
- Produces, in the preload and `api.d.ts`:
  - `window.api.stage.open(): Promise<void>`
  - `window.api.stage.onClosed(cb: () => void): () => void`
  - In both windows, `ipcRenderer.on('stage:port', e => window.postMessage('av:stage-port', '*', e.ports))`.
- Produces, in `feedClient.ts`:
  - `onFeedPort(cb: (port: MessagePort) => void): () => void`. It accepts only `MessageEvent`s with `ev.source === window`, `ev.data === 'av:stage-port'` and one port.
  - `connectFeed(onMessage: (m: FeedMessage) => void): () => void`. It uses `onFeedPort` and replaces the old port when a new one arrives.
- Menu: in the Window submenu, when `!isPackagedBuild()`, add a separator and then `{ label: 'Stage', accelerator: 'CmdOrCtrl+Shift+L', click: openStageWindow }`.
- Placeholder `StageApp`: shows "Stage" and a line counting the feed messages received per second. Task 7 replaces it.

- [ ] **Step 1: Add the stubbed-electron cases to `check-stage.mjs`**, following `scripts/check-notch.mjs`: bundle `electron/stageWindow.ts` with esbuild and alias `electron` to a stub that records windows, `postMessage` calls, IPC handlers and throttling.
  - Calling `openStageWindow()` twice creates one window and focuses it the second time.
  - Each `did-finish-load` of the stage window, and each of the main window, sends a fresh pair: one port to each window, and the previous ports closed.
  - Opening sets main throttling off. Closing sends `stage:closed` and restores throttling on.
  - With a `'learner'` hold also on, closing the stage leaves throttling off, and releasing the learner then turns it on.
  - Saved bounds off every display are replaced by the centred default.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement the files above.** Then change the learner keep-awake code in `main.ts` to call `setThrottleHold(sender, 'learner', on)` and `setThrottleHold(owner, 'learner', false)` in place of its direct `setBackgroundThrottling` calls. Behaviour without the stage must stay identical.
- [ ] **Step 4: Run `npm run check:stage`, `npm run typecheck` and `npx vite build`.** Expected: PASS, clean, and `dist/stage.html` exists. Also run `npm run check:notch` to prove the notch is untouched.
- [ ] **Step 5: Commit**: `v2.0.0 -- Open a Stage window from the Window menu in dev, and link it to the main window`.

### Task 5: The fixture frame (what hardware would receive)

**Files:**
- Create: `src/stage/fixtures.ts` (import-free, in `check:stage`)
- Modify: `src/stage/types.ts`, `scripts/check-stage.mjs`

**Interfaces:**
- Consumes: `Stage`, `StageItem`, `Features`, `Lanes`, `Toggles` (types). `fixtures.ts` must stay import-free, so it copies none of `palette.ts`'s values: the palette arrives as an argument.
- Produces, in `types.ts` (add), per spec D10:
  - `Rgb { r: number; g: number; b: number }`: linear, from 0 to 1.
  - `BeamState { pan: number; tilt: number; color: Rgb; dimmer: number }`: degrees, in the fixture's own frame. `pan` turns about its vertical axis from straight ahead, toward the crowd (+z) before the item's `yaw`. `tilt` is up from horizontal.
  - `FixtureState`, a union:
    - `{ kind: 'laser'; id: string; beams: BeamState[] }`
    - `{ kind: 'heads'; id: string; heads: (BeamState & { zoom: number })[] }`
    - `{ kind: 'tubes'; id: string; tubes: Rgb[][] }`
    - `{ kind: 'strobe' | 'blinder'; id: string; units: { dimmer: number; color: Rgb }[] }`
    - `{ kind: 'co2' | 'flame' | 'spark'; id: string; units: { firing: boolean; ageS: number | null }[] }`
    - `{ kind: 'screen'; id: string; content: string; dimmer: number; palette: [Rgb, Rgb, Rgb]; edge: Rgb | null }`
  - `FixtureFrame { tS: number; beat: number; haze: number; fixtures: FixtureState[] }`. `fixtures` is in `stage.items` order, with structure items (deck, booth, barrier, truss, crowd, speaker, sub) left out.
  - `ShowOutput { send(frame: FixtureFrame, stage: Stage): void; dispose(): void }`: the seam a hardware output implements later.
- Produces, in `fixtures.ts`:
  - `PIXELS_PER_TUBE = 16`
  - `computeFixtures(stage: Stage, i: { tS: number; beat: number; bpm: number; features: Features; lanes: Lanes; palette: [string, string, string]; toggles: Toggles }, reuse?: FixtureFrame): FixtureFrame`. This is the decision half of the mockup's fixture logic (L942–L1099: `drive`, `doLaser`, `doHeads`, `doTubes`, `doStrobe`, `doFx`, `doScreen`): patterns, colour modes, drivers, movement, intensities, blackout, blinder and freeze. It leaves out every three.js write. With `reuse` it refills that frame in place, so 60 fps allocates nothing.
  - `beamWorld(item: StageItem, unit: number, b: BeamState): { origin: [number, number, number]; dir: [number, number, number] }`: ported from mockup `rowPos` plus `dirOf`, including `flip`.
  - `audienceZones(stage: Stage): { x0: number; x1: number; z0: number; z1: number }[]`: from crowd items, as the mockup's `ZONES`.
  - `beamInZone(stage: Stage, origin, dir, lengthM: number): boolean`: from the mockup's `inZone`, with `H = 3` m.
  - `rayLength(room: Room, origin, dir): number`: from the mockup's `rayLen`.

- [ ] **Step 1: Add the failing cases.** Frames come from the real `stepDirector` lanes.
  - **Determinism:** the same inputs give deep-equal frames, and `reuse` gives a frame deep-equal to a fresh one.
  - **Blackout:** every `dimmer` is 0 and every `firing` is false.
  - **Fixture-level strobe cap (spec D8):**
    - Sample the festival's strobe units' `dimmer` at 240 Hz for 4 s at 174 BPM, during a drop whose strobe lane carries a `16th` cue.
    - Rising edges through 0.5 must number at most 3 in every 1 s window.
    - With `fullStrobe` they must exceed 3.
  - **Pyro:**
    - Idle lanes mean no `firing` anywhere.
    - A drop's first beat has the CO2 units `firing`, and they are not firing 1.5 s later.
    - `ageS` is `null` once more than 2.5 s have passed.
  - **Shape:**
    - festival yields 8 `laser` states, and the counts of its `heads` and `strobe` units match `fixtureCount`;
    - every `tubes` entry has `PIXELS_PER_TUBE` pixels;
    - heads `pan` stays in [-270, 270] and `tilt` in [-135, 135] over 10 s of `ballyhoo`.
  - **Geometry:**
    - `beamWorld` of an unrotated laser at (0, 10, -15) with `pan 0, tilt 0` points along +z;
    - with `yaw 90` it points along the mirror-consistent axis the mockup gives;
    - a laser at y = 2 with tilt -20° over a crowd is `beamInZone`, and the same laser at tilt +20° is not.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement `fixtures.ts`.** Keep the mockup's maths and constants.
- [ ] **Step 4: Run `npm run check:stage` and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit**: `v2.0.0 -- Compute every fixture's state as plain data that hardware could take`.

### Task 6: The 3D scene, drawn from the fixture frame

**Files:**
- Create:
  - `src/stage/scene/index.ts`: `createStageScene`, frame and camera. Ports the mockup's Renderer, Frame and Camera sections, L815–L880, L1163–L1226.
  - `src/stage/scene/beams.ts`: beam `ShaderMaterial`, instanced meshes, `putBeam`, `finish`. From L815–L880 and L942–L975.
  - `src/stage/scene/rig.ts`: static geometry, ported from `syncStatic` at L880–L942.
  - `src/stage/scene/draw.ts`: draws each `FixtureState`: beams from `beamWorld` and `rayLength`, flares, tube pixels, strobe and blinder flashes, CO2 / flame / spark particles from `ageS` (mockup analytic effects), and the safety zone outline. This is the drawing half of mockup L975–L1099.
  - `src/stage/scene/screens.ts`: canvas textures and every `CONTENTS` mode. From L1099–L1147.
  - `src/stage/scene/crowd.ts`: from L1147–L1163.
  - `src/stage/scene/views.ts`: `viewsFor` (L1190–L1203).
- Modify: `package.json` (add `three`, `@types/three`)

**Interfaces:**
- Consumes: `Stage`, `ViewId`, `Toggles`, `Features`, `FixtureFrame` from `types.ts`, and `beamWorld`, `rayLength`, `beamInZone`, `audienceZones` from `fixtures.ts`. The scene reads **no** lanes or cues: anything a real fixture does comes from the `FixtureFrame` (spec D10).
- Produces, in `scene/index.ts`:
  - `createStageScene(canvas: HTMLCanvasElement): StageScene`. Its methods:
    - `setStage(s: Stage): void`
    - `setView(id: ViewId, instant?: boolean): void`
    - `views(): { id: ViewId; name: string }[]`
    - `render(f: FixtureFrame, v: { features: Features; spectrum: number[]; palette: [string, string, string]; toggles: Toggles }, dtS: number): void`
    - `resize(w: number, h: number, dpr: number): void`
    - `look(dxPx: number, dyPx: number): void`
    - `resetLook(): void`
    - `safety(): { inZone: number; total: number }`
    - `setTrackText(title: string, artist: string): void`
    - `dispose(): void`
  - `v` only feeds what is not a fixture: screen content (`spectrum`, `wave`), the deck-lip strip, haze tint and fog, and the safety outline toggle.
  - The scene draws the `title` and `album` screen content from `setTrackText`.
  - Set colour management as in spec D5, and the device pixel ratio to at most 2.

- [ ] **Step 1: Build a scratchpad browser harness** (memory recipe), not committed. It mounts `createStageScene` on a 1280×720 canvas. It feeds frames made by the real `stepDirector` then `computeFixtures`, for a `drop` at `dropIndex 0` and a `build`, with features oscillating on a 124 BPM beat. It exposes `window.__shot(stageId, view, section)`.
- [ ] **Step 2: Install the dependencies**: `npm install three@0.188.0 @types/three@~0.188.0`.
- [ ] **Step 3: Port the scene modules.** The mockup is untyped, so keep its maths and constants and add types. It preallocates, so keep per-frame allocations at zero, and write the instance arrays directly.
- [ ] **Step 4: Run the harness and photograph the stages.**
  - Shots: every built-in at `floor`, `front`, `booth` and `balcony` × `drop` and `build`. That's 32 PNGs, under `.../scratchpad/stage-shots/task6/`.
  - Compare against `.../scratchpad/shots/v-*.png` and `gallery.png`. Beams must be visible end-on (the perpendicular-view projection), cones lit, crowd silhouettes present, and the screens showing content.
  - The run needs zero console errors and zero WebGL warnings.
  - Report the mean of `computeFixtures` + `render()` for festival `floor` `drop` over 300 frames, and flag it if it's over 8 ms.
- [ ] **Step 5: Run `npm run typecheck` and `npx vite build`.** Expected: clean, and the `index` chunk does not contain three. Check with `grep -L "WebGLRenderer" dist/assets/index-*.js`.
- [ ] **Step 6: Commit**: `v2.0.0 -- Draw the stage in three.js from the fixture frame, ported from the mockup`.

### Task 7: The live show and the main window's feed

**Files:**
- Create: `src/stage/useStageFeed.ts` (runs in the main window), `src/stage/useLiveShow.ts`, `src/stage/StageView.tsx`
- Modify: `src/stage/StageApp.tsx`, `src/stage/stage.css`, `src/App.tsx` (one import, one hook call)

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces, in `useStageFeed.ts`:
  - `useStageFeed(i: { visualAnalyserL: AnalyserNode | null; visualAnalyserR: AnalyserNode | null; onsetTapRef: React.RefObject<OnsetTap | null>; aiStatusRef: React.RefObject<AiEnhancerStatus | null>; track: { id: string | null; title: string; artist: string; isPlaying: boolean } | null; albumPalette: Palette | null }): void`
  - It holds no timer until a port arrives through `onFeedPort`. Then:
    - every `1000/60` ms (`setInterval`, not rAF: the window may be minimized, spec D3), it averages L and R power into one dB array, runs `computeFeatures`, and posts `{kind:'audio'}`;
    - at 2 Hz it runs `estimateTempo` on the onset envelope;
    - it posts `{kind:'track'}` on any change of `track`, `aiStatusRef.current?.key?.camelot` or `albumPalette`, and once when the port arrives.
  - It drops the port and timer on `window.api.stage.onClosed` and on unmount.
- In `App.tsx`: call `useStageFeed` next to the other engine consumers, with `heard.playback` mapped to `track` and `albumPalette`. No other edits.
- Produces, in `useLiveShow.ts`:
  - `useLiveShow(scene: StageScene | null, stage: Stage, toggles: Toggles, outputs: readonly ShowOutput[]): { section: SectionId | 'idle'; bpm: number; locked: boolean; track: { title: string; artist: string } | null; waiting: boolean }`, with state updates throttled to 4 Hz.
  - Its rAF loop is capped at 60 fps and stops while `document.visibilityState !== 'visible'`.
  - Each frame it runs `stepBeatClock`, then `stepSections` (or `resetSections` on track id change), then `stepDirector`, then `computeFixtures` (reusing one frame), then `scene.render(frame, { features, spectrum, palette, toggles }, dtS)`, and then `send(frame, stage)` on each entry of an `outputs: readonly ShowOutput[]` argument. Phase 1 passes `[]`. That loop is the seam a hardware output plugs into (spec D10).
  - Idle rule from the spec: no audio message for 1 s, or `level < 0.02` for 2 s.
  - On each `{kind:'track'}` message, the palette becomes `pickPalette({ key, album: palette, stagePal: stage.pal })` and `scene.setTrackText(title, artist)` is called.
  - With Safety zone on, the HUD shows the mockup's zone line (`#hzone`): "N of M laser beams dip below 3 m over the crowd", from `scene.safety()`, refreshed at 4 Hz.
- `StageView` and `StageApp`, laid out as in mockup L170–L200:
  - the 3D canvas fills the window, with the HUD over its top left;
  - the views row and toggles row as in the mockup, using its labels;
  - Haze is a slider;
  - Blackout and Blinder apply while held (pointer down / key down: B for blinder, X for blackout);
  - an **Output** button and the F key toggle `document.documentElement.requestFullscreen()` and hide all chrome but the canvas, and Esc leaves;
  - waiting copy: "Waiting for music. Play something in Audio Visualizer."
  - Drag on the canvas looks around, and double-click resets the look.
  - Full-speed strobes is never persisted.

- [ ] **Step 1: Extend the Task 6 harness.** Mount `StageApp`, create a `MessageChannel`, and `window.postMessage('av:stage-port', '*', [port2])`. From `port1`, pump `{kind:'audio'}` frames made by `computeFeatures` over synthetic bins (a 124 BPM kick on a groove, then 8 bars of break, then a drop), plus one `{kind:'track'}`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run the harness and assert from the page.**
  - The HUD shows BPM `124` (±1) and the track title.
  - The section reads Breakdown during the break and Drop after it.
  - Stopping the pump shows the waiting copy within 1.5 s.
  - Output mode hides the views and toggles rows (`getBoundingClientRect().height === 0`).
  - Holding X makes the canvas's mean luminance < 0.02 (read with `toDataURL` on a `preserveDrawingBuffer` canvas, or `readPixels`).
  - Zero console errors.
  - Save screenshots to `.../scratchpad/stage-shots/task7/`.
- [ ] **Step 4: Run `npm run typecheck`, `npm run check:stage` and `npx vite build`.** Expected: clean and PASS.
- [ ] **Step 5: Commit**: `v2.0.0 -- Run the stage's show from the music the app is playing`.

### Task 8: The stage builder and saved stages

**Files:**
- Create: `src/stage/store.ts`, `src/stage/builder/PlanView.tsx`, `src/stage/builder/BuildPanel.tsx`, `src/stage/builder/ItemFields.tsx`, `src/stage/builder/PresetBar.tsx`
- Modify: `src/stage/StageApp.tsx`, `src/stage/stage.css`

**Interfaces:**
- Consumes: `model.ts`, `StageScene.setStage`.
- Produces, in `store.ts`:
  - `loadStore(): StageStore` (through `sanitizeStore`, key `av.stage.v1`)
  - `saveStore(s: StageStore): void` (debounced 500 ms, try/catch around `setItem` like `App.tsx`'s playthrough save)
  - `useStageStore(): { store: StageStore; stage: Stage; isBuiltIn: boolean; edited: boolean; select(id: string): void; edit(fn: (s: Stage) => Stage): void; undo(): void; canUndo: boolean; saveAsNew(): void; rename(name: string): void; remove(): void }`
  - Editing a built-in keeps a working copy until you pick another stage. Editing your own autosaves. Undo holds 50 steps.
- Behaviour and copy follow the mockup's "Build the stage" pane (L200–L240 markup, L1572–L1697 logic):
  - preset select with Built in and Yours groups;
  - Save as new stage, Rename, and a two-step Delete;
  - the `pState` copy (L1665);
  - a 250 px plan canvas with drag to move and click to select;
  - Add equipment from `ADD_GROUPS`;
  - the item list;
  - fields from `FIELDS`;
  - Mirror, Duplicate, Delete and Undo;
  - Room sliders from `ROOM_LIMITS`.
- The side panel is collapsible, and hidden in Output mode. The scene rebuilds only when the stage changes, not on every frame.

- [ ] **Step 1: Write the harness steps first** (Task 6/7 harness, `localStorage` cleared at start).
  - Pick Club box, add a Laser, drag it 3 m on the plan, then Save as new stage. Reload the page: the saved stage is selected and its laser is at the dragged spot.
  - Mirror the laser: two lasers now, and the second's x is negated.
  - Undo: one laser again.
  - Delete the saved stage with two clicks: it's gone after reload.
  - Set `av.stage.v1` to `'{"v":1,"user":[{"bad":true}]}'` and reload: the festival stage opens with no error.
  - Room width at 8 and at 120 clamps the plan, with no overflow (the panel's `scrollWidth === clientWidth`).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run the harness.** Expected: all steps pass, zero console errors, and screenshots of the panel and each preset in `.../scratchpad/stage-shots/task8/`.
- [ ] **Step 4: Run `npm run typecheck`, `npm run check:stage` and `npx vite build`.** Expected: clean and PASS.
- [ ] **Step 5: Commit**: `v2.0.0 -- Build stages on a plan, and keep your own`.

### Task 9: End to end, and the whole-branch review

**Files:**
- Modify: `scripts/capture/harness.cjs`, `scripts/capture.mjs`
  - Add a scene `stage` that loads `index.html` (the feed source, muted like every capture window, with the shim's synthesized audio and Live on) and `stage.html`.
  - Link them with a `MessageChannelMain` exactly as `stageWindow.ts` does.
  - Photograph the stage window after 12 s.

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Add the scene.** Run `npm run capture -- --only stage --out /private/tmp/claude-501/s/811376584764/scratchpad/stage-shots/task9`. It must never write `docs/media`.
- [ ] **Step 2: Assert in the harness**, reading the stage window's DOM:
  - the HUD is not the waiting copy;
  - the BPM is a number;
  - the section is one of the five.
  - Minimize the index window with `win.minimize()` on its hidden window, so no screen change. The stage's received-message rate over the next 3 s must stay above 45/s (spec D3).
- [ ] **Step 3: Run every gate.** `npm run typecheck`, `npm run check:stage`, `npm run check:notch` and `npx vite build` must be clean. `npm run demos:check` must report no stale shots caused by this branch.
- [ ] **Step 4: Commit**: `v2.0.0 -- Photograph the Stage window fed by the real app in the capture harness`.

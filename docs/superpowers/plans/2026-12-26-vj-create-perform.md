# VJ stage, Phase 2: create and perform — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a person run the stage's show themselves: pads and keys mixed over the AI lane by lane, takes recorded per song and replayed against the song's real position, a timeline to edit them, the AI's show baked into editable cues, six new fixture kinds, a deeper builder, and a visual model of how the room sounds.

**Architecture:** Everything that decides anything stays pure and import-free under `src/stage/` and runs in `npm run check:stage`: the mixer (D11), pad timing, the track clock (D15), take scheduling and recording, take editing, the song-map learner and the acoustic model (D17). Values one pure module needs from another (`resolveLanes`, `sectionCues`, `LANES`) arrive as arguments, the way `computeFixtures` already takes the palette. The mixer sits between `stepDirector` and `computeFixtures`, which gains an `overrides` map (item id → `LaneLook`), so the `FixtureFrame` keeps its shape and the hardware seam (Phase 1 D10) is untouched. A small mutable `ShowRuntime` object, created once per Stage window, is the one thing React handlers and the frame loop share.

**Tech Stack:** Electron 33, React 19, Vite 6, TypeScript 5.7, three 0.188 (already a dependency). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-vj-create-perform-design.md` (Phase 2: goals 1–9, decisions D11–D19). Phase 1 stays binding: `docs/superpowers/specs/2026-12-25-vj-stage-design.md` (D1–D10). Mockup: `docs/superpowers/specs/2026-12-25-vj-stage-mockup.html`, cited as "mockup Lxxx"; the timeline's approved look is mockup L1354–L1512 (Timeline) and L1512–L1572 (Inspector), photographed in `/private/tmp/claude-501/s/811376584764/scratchpad/shots/timeline.png`.

## Global Constraints

- Work only in the worktree `/Users/omkar/Coding/Audio Visualizer/.claude/worktrees/vj-stage`, branch `vj-stage`. Never `cd` into another worktree. Never push.
- Commit subject: `v2.0.0 -- <Sentence in lower case after the first word, no trailing period>`, with a body that says why. **No `Co-Authored-By` trailer and no Claude attribution of any kind.** Do not change `version` in `package.json` (it stays `1.7.0`).
- Never run `npm run dev` (it kills running instances), `npm run demos:real`, or anything audible. Any Electron window a check creates uses `show: false, focusable: false, transparent: true, opacity: 0`, then `setIgnoreMouseEvents(true)` and `showInactive()`.
- **Import-free modules.** Everything `check:stage` compiles must have no value imports (`import type` only): the Phase 1 set (`types`, `model`, `palette`, `features`, `beatClock`, `sections`, `director`, `fixtures`) plus this plan's `mixer`, `perform`, `trackClock`, `songs`, `replay`, `takeEdit`, `songMap`, `acoustics`. A value one of them needs from another is passed in as an argument. The two one-line formulas several of them need are written in each, and a check case pins each copy to the same numbers. They are the beat grid, `beat = (tMs − beatPhaseMs) × bpm / 60000`, and the handback, `Math.ceil(endBeat − 1e-9)`.
- Conventions: comments say why and name the failure they prevent; section dividers `// ── Name ─────────`; constants carry units (`_MS`, `_S`, `_DB`, `_M`, `_BEATS`, `_DEG`); state is a discriminated union (`kind: '...'`), not booleans.
- Storage keys (D13, D16): `av.stage.perform.v1` holds the pad banks and the lane modes; `av.stage.songs.v1` is one map keyed by track id. `av.stage.v1` is unchanged.
- Caps (spec goal 2, D16, goal 5): **4 banks**, **16 pads** a bank, a built-in bank of **16 pads**; **300 songs** (least-recently-played dropped); **4000 events per take**; timeline undo **50 steps**.
- Storage behaviour (D16 and anti-goals): everything is sanitized on load; saves are debounced **500 ms** and flushed on `pagehide`; a corrupt or oversized store never crashes the stage, it loads defaults and says so; a failed `setItem` shows **"Couldn't save: storage is full"** and never fails silently.
- Keys (goal 2): **B, X, F, Esc and the arrow keys stay reserved.** This plan also reserves **T** (opens the timeline, D18), **R** (Record, goal 4), and Space, Enter, Tab, Delete and Backspace (they act on focused controls and on the timeline). A bound key never fires while focus is in a text field, select or slider, never with ⌘, Ctrl or Alt held, and never on auto-repeat.
- Track clock (D15): message `{ kind: 'position', trackId, positionMs, atMs, isPlaying, durationMs }`, sent on every heard-playback change and at **2 Hz**. A jump of more than **1.5 s** from the extrapolation is a seek; events between the old and new positions do not fire; holds active at the new position start. Paused fires nothing. A track id change in the last **3 s** of a track is Spotify's early switch, not a seek.
- Lane modes (goal 1): **AI**, **You**, **Mix**; Mix is the default. In Mix a human cue on a lane wins while active, then the AI takes the lane back on the next beat. Autopilot = all AI; Hands on = all You.
- Strobes (Phase 1 D8): at most **3 flashes per second** unless Full-speed strobes is on, and that holds through pads, takes and AI cues alike. Full-speed strobes is never persisted.
- Non-goals: no change to the app's real audio (the acoustic model is visual only); no Spotify seeking from the timeline; no set lists; no hardware output.
- The main window does no new per-frame work: position messages are a few per second, and no timer exists without a Stage port. `src/App.tsx` is touched only inside the existing `useStageFeed({ track: … })` object (Task 3: two fields).
- Copy: plain sentences, sentence case, mockup words where the mockup has them. **Every control has a visible one-line description** (repo rule: settings need descriptions, never tooltip-only).
- Every task ends with: `npm run typecheck` (clean), `npm run check:stage` (all ok), `npx vite build` (clean), and `grep -L "WebGLRenderer" dist/assets/index-*.js` printing the index chunk's name (three.js is not in it).
- A Phase 1 fix wave is landing in these files: `stepDirector`'s input now carries a wall-clock `tS` and its private `capFlashes` re-times the strobe lane in seconds; the screen `FixtureState` gains `blast`; the HUD's BPM changed; `StageView`'s B/X/F hotkeys skip text entry (`isTextEntry`). Refer to all of it by name, never by line.
- UI verification: the scratchpad harness at `/private/tmp/claude-501/s/811376584764/scratchpad/stage-harness/` (Vite on port 5292 via `vite2.config.ts`; `index2.html` + `main2.tsx` mount `StageApp` and pump the feed through `window.__start(title)`, `__phase(p)`, `__stop()`, `__lum()`). Drive it headless with `require('/Users/omkar/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core')`, `chromium.launch({ args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'] })`, one driver per task (`drive-p2-taskN.cjs`, not committed). Every run: `localStorage` cleared at the start, **zero console errors and warnings**, and screenshots in `/private/tmp/claude-501/s/811376584764/scratchpad/stage-shots/p2-taskN/`. Nothing in it is audible.

## Review Focus

1. **A held key auto-repeats.** macOS sends repeated `keydown`s after ~0.5 s. A person expects one tap, one shot and one recorded `on`, not a burst. Pinned by Task 2's `perform: auto-repeat never fires a pad` and Task 4's harness step "holding 1 with repeats records one on".
2. **A take replayed on another version of its song.** A take is keyed by track id, but Spotify can relink an id, and a remaster can share a title. A person expects a take recorded against one length never to replay out of time. Pinned by Task 4's `songs: takeMatches refuses a length more than 2 s off` and its harness copy check.
3. **localStorage is full, or holds garbage.** A person expects the stage to open, say what happened, and keep the take for the session. Pinned by Task 2's corrupt-perform and quota steps, and Task 4's corrupt-songs and quota steps.
4. **Clock drift and small corrections over a long track.** Spotify's position drifts against the wall clock and gets corrected by a few hundred ms. A person expects no cue to fire twice and no false seek. Pinned by Task 3's `trackClock: 10 min of 0.3 % drift is never a seek` and Task 4's `replay: a 200 ms step back fires nothing twice`.
5. **A pad or take whose group or item was deleted.** A person expects that pad to light nothing, say why, and never throw. Pinned by Task 1's `targets:` cases and Task 8's harness step that deletes a targeted group.

---

### Task 1: Mixer, targets and fixture overrides

**Files:**
- Create: `src/stage/mixer.ts`
- Modify: `src/stage/types.ts`, `src/stage/director.ts`, `src/stage/fixtures.ts`, `src/stage/model.ts`, `scripts/check-stage.mjs` (compile `mixer.ts`, add the cases)

**Interfaces:**
- Produces, in `types.ts`:
  - `LaneMode = 'ai' | 'mix' | 'you'`, `LaneModes = Record<LaneId, LaneMode>`
  - `CueTarget = { kind: 'lane'; lane: LaneId } | { kind: 'group'; lane: LaneId; group: string } | { kind: 'item'; lane: LaneId; itemId: string }`. Every target names its lane (resolved ambiguity: a pad's look is read per lane, and the timeline has one row per lane); `group` and `item` narrow it to that lane's fixtures.
  - `CueLook { pat: string; pal: Cue['pal']; lvl: number; content: string; speed: number }`. `pat` is read per lane, as the mockup's `CUEF` does (mockup L495–L503): pattern for lasers, heads and tubes; the flash rate (`'hit'|'beat'|'8th'|'16th'`) for strobes; the fire mode (`'once'|'bar'|'beat'`) for hit lanes. `content` is for screens. `speed` multiplies movement.
  - `ActiveCue { key: string; source: 'live' | 'take'; padId: string | null; lane: LaneId; itemIds: readonly string[] | null; look: CueLook; shot: boolean; startBeat: number; endBeat: number }`. `itemIds` is `null` for the whole lane; it is resolved when the cue starts (D12). `endBeat` is `Infinity` while held or toggled on.
  - `LaneLook` gains `speed: number` (1 means each fixture's own).
  - `StageItem` gains `group?: string`.
- Produces, in `director.ts` (extracting the fix wave's private `capFlashes`, behaviour unchanged):
  - `FlashCap` (one strobe output's onset state) and `FlashGate { letS: number }` (when the last flash was let through)
  - `createFlashCap(): FlashCap`, `createFlashGate(): FlashGate`
  - `capFlash(cap: FlashCap, gate: FlashGate, look: LaneLook, tS: number, beat: number, bpm: number, fullStrobe: boolean): void`
  - `DirectorState` keeps its own cap and gate, so `stepDirector` behaves exactly as the fix wave left it. `offLook()` sets `speed: 1`.
- Produces, in `fixtures.ts`: `FixtureInput` gains `overrides?: ReadonlyMap<string, LaneLook>`. Each item reads `overrides.get(item.id) ?? lanes[itsLane]`. Movement becomes `mb * (it.speed ?? 1) * look.speed`.
- Produces, in `model.ts`: `cleanItem` keeps `group` when it is a string: trimmed, cut to `GROUP_MAX_CHARS = 40`, dropped when empty.
- Produces, in `mixer.ts`:
  - `MixerDeps { lanes: readonly LaneInfo[]; resolveLanes: typeof resolveLanes; capFlash: typeof capFlash; createFlashCap: typeof createFlashCap; createFlashGate: typeof createFlashGate }` (all `import type`)
  - `SHOT_BEATS = 1`
  - `createMixer(deps: MixerDeps): MixerState`
  - `stepMixer(s: MixerState, i: { tS: number; beat: number; bpm: number; ai: Lanes; cues: readonly ActiveCue[]; modes: LaneModes; fullStrobe: boolean }): { lanes: Lanes; overrides: ReadonlyMap<string, LaneLook> }`
  - `resolveTarget(stage: Stage, t: CueTarget, lanes: readonly LaneInfo[]): string[] | null`. A lane target gives `null`. A group gives the ids of that lane's fixtures whose `group` equals it. An item gives `[itemId]` only if it exists and is on that lane. Otherwise `[]`.
  - `lookToCue(lane: LaneId, look: CueLook, s: number, e: number, hit: boolean, id: string): Cue`. On strobes `pat` becomes `rate` (unknown values give `'beat'`). On hit lanes `pat` becomes `fire` (unknown values give `'once'`).
  - `cueToLook(c: Cue, hit: boolean): CueLook`, the inverse (Task 6 bakes with it).
  - `handbackBeat(endBeat: number): number`, `= Math.ceil(endBeat - 1e-9)`.
- Mixing rules (D11 and goal 1):
  - A cue is live while `startBeat <= beat < handbackBeat(endBeat)`.
  - **State lanes replace**: among live cues on a lane, the latest `startBeat` wins. A lane cue replaces the lane's look; group and item cues become per-item overrides. Each human look comes from `resolveLanes([lookToCue(...)], beat, bpm, fullStrobe)`, so strobe intervals keep `strobeIntervalBeats`.
  - **Hit lanes add**: in Mix, the human `fires` are concatenated with the AI's.
  - **Modes**: in `'ai'` human cues on that lane are ignored. In `'mix'` the AI is the base. In `'you'` the base is off, so only human cues light anything.
  - **Strobe cap**: after mixing, every strobe output (the lane, and each override of a strobe-lane item) passes `capFlash` with its own `FlashCap`, keyed `'lane'` or by item id, and **one shared `FlashGate`**. The whole rig then lets through at most one flash per 1/3 s, however many pads are out of phase.

- [ ] **Step 1: Add the failing cases to `check-stage.mjs`.** Inject the real `director` exports as `MixerDeps`. Unless a case says otherwise, the `ai` lanes come from the Phase 1 director in a `groove` at 124 BPM, where lasers are `pat:'fixture'`, `lvl:0.6`.
  - `mixer: Mix with no human cue passes the AI through`: `lanes` deep-equals `ai`, and `overrides.size === 0`.
  - `mixer: Mix, a lasers lane cue (pat 'sheet') wins while active`: `lanes.lasers.pat === 'sheet'` while the AI says `'fixture'`.
  - `mixer: Mix, released at beat 10.3, the human look holds at 10.9 and the AI is back at 11.0`.
  - `mixer: Mix, released on beat 12.0, the AI is back at 12.0`.
  - `mixer: You with no cues: every lane is off`. `mixer: You, a lasers cue lights lasers and nothing else`.
  - `mixer: AI mode ignores a human cue on the lane`.
  - `mixer: a group cue overrides only its items`: overrides has exactly `['laser-1','laser-2']`, and `lanes.lasers` is the AI's.
  - `mixer: of two lane cues, the later start wins`.
  - `mixer: hit lanes add`: an AI CO2 fire at beat 0 plus a human shot at beat 1. Mix shows 2 fires at beat 1.5, You shows 1, and AI shows 1.
  - `mixer: strobe cap through pads`, at 174 BPM over 4 s with festival, `fullStrobe=false`:
    - a strobes `hit` shot pad pressed every 0.1 s;
    - a `16th` tap on `{kind:'group', lane:'strobes', group:'A'}` (strobe-1) from beat 0.5;
    - a `16th` tap on group B (the other strobe item) from beat 0.75;
    - the AI in a drop.
    - In the test copy of festival, the first strobe item is in group A and the rest in group B.
    - Sample `computeFixtures` at 240 Hz with the mixer's lanes and overrides. Rising edges of the max strobe-unit dimmer through 0.5 must be ≤ 3 in every 1 s window; with `fullStrobe=true` they must be > 3.
  - `targets: a group nobody is in resolves to []`, `targets: a deleted item resolves to []`, `targets: an item on another lane resolves to []`, `targets: a lane resolves to null`.
  - `targets: a cue whose itemIds is [] lights nothing and does not throw`: overrides empty, lanes equal the AI's.
  - `fixtures: an override changes only its item`: laser-1 with `pat:'sheet'` differs from the frame without it; every other state is deep-equal.
  - `fixtures: overrides keep the frame's shape`: same fixture count, kinds, ids and unit counts.
  - `fixtures: an override for an unknown id is ignored`.
  - `fixtures: look speed 2 at beat 3 equals speed 1 at beat 6`: pan and tilt of a `solid` laser with pattern `scan`.
  - `lookToCue: strobes '16th' → rate '16th'; co2 'bar' → fire 'bar'; strobes 'nope' → rate 'beat'`, and `cueToLook(lookToCue(x)) deep-equals x` for one look per lane.
  - `model: group is trimmed, cut to 40, and dropped when not a string or empty`. Built-ins still pass `sanitizeStage` unchanged.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL (no `mixer.js`).
- [ ] **Step 3: Implement** the interfaces above. Phase 1 cases must still pass unchanged.
- [ ] **Step 4: Run the four task-end gates** (Global Constraints). Expected: clean, all ok, and three absent from the index chunk.
- [ ] **Step 5: Commit**: `v2.0.0 -- Mix your cues over the AI's lane by lane, before the fixture frame`.

### Task 2: Perform tab — pads, banks, triggers and keys

**Files:**
- Create:
  - `src/stage/perform.ts` (pure)
  - `src/stage/showRuntime.ts`
  - `src/stage/perform/usePerform.ts`, `src/stage/perform/PerformPanel.tsx`, `src/stage/perform/PadEditor.tsx`
- Modify:
  - `src/stage/types.ts`, `src/stage/StageApp.tsx` (the side panel becomes tabs **Build | Perform**, D18)
  - `src/stage/StageView.tsx` (accepts `rt`, passes it to `useLiveShow`; hint copy), `src/stage/useLiveShow.ts` (mixer in the loop)
  - `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Consumes: Task 1's `ActiveCue`, `CueTarget`, `CueLook`, `LaneModes`, `createMixer`, `stepMixer`, `resolveTarget`.
- Produces, in `types.ts` (D13):
  - `PadTrigger = 'tap' | 'hold' | 'toggle' | 'shot'`, `Quantize = 'off' | 'beat' | 'bar'`
  - `PadCue { id: string; name: string; color: string; key: string | null; target: CueTarget; look: CueLook; trigger: PadTrigger; lengthBeats: number; quantize: Quantize }`. `key` is a `KeyboardEvent.code` such as `'KeyQ'` (resolved: physical keys, so Shift and Caps Lock never change what a key fires).
  - `PadBank { name: string; pads: PadCue[] }`
  - `PerformStore { v: 1; banks: PadBank[]; bank: number; modes: LaneModes; learn: boolean }`. `learn` is used from Task 6 and defaults to `true`.
  - `CueSnapshot { padId: string | null; name: string; color: string; target: CueTarget; look: CueLook }` (D14: a take copies its cue)
  - `PadEdge { kind: 'on' | 'off' | 'shot'; span: string; beat: number; cue: CueSnapshot }`. `on` and its `off` share `span`.
- Produces, in `perform.ts`:
  - `PERFORM_KEY = 'av.stage.perform.v1'`, `BANK_COUNT = 4`, `PADS_PER_BANK = 16`, `QUANTIZE_GRACE_BEATS = 0.125`, `MIN_HOLD_BEATS = 0.5`, `LENGTH_BEATS_RANGE = [0.25, 64]`, `PAD_NAME_MAX_CHARS = 40`
  - `RESERVED_CODES = ['KeyB','KeyX','KeyF','KeyT','KeyR','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Space','Enter','Tab','Delete','Backspace']`
  - `LANE_COLORS: Record<LaneId, string>`, the mockup `LANES` `col` values (mockup L484–L493)
  - `SHOT_LANES: LaneId[] = ['strobes','co2','flame','spark']`: the only lanes that offer Shot. On a hit lane a shot is one fire. On a state lane (`spark`) or on strobes, it is an `ActiveCue` of `SHOT_BEATS`.
  - `BUILT_IN_PADS: readonly PadCue[]`: the 16 below. Pads use `pal:'song'`, `lvl:1`, `speed:1`, a lane target and `LANE_COLORS`, unless the table says otherwise.

    | # | Key | Name | Lane | Trigger | Look | Length / quantize |
    |---|---|---|---|---|---|---|
    | 1 | 1 | Laser fan | lasers | tap | pat `fan` | 8, beat |
    | 2 | 2 | Laser tunnel | lasers | hold | pat `tunnel` | –, off |
    | 3 | 3 | Laser sheet | lasers | toggle | pat `sheet`, lvl 0.6 | –, bar |
    | 4 | 4 | Screens: tunnel | screens | toggle | content `tunnel` | –, bar |
    | 5 | Q | Heads ballyhoo | beams | hold | pat `ballyhoo` | –, off |
    | 6 | W | Heads still, white | beams | toggle | pat `still`, pal `white` | –, bar |
    | 7 | E | Tubes chase | tubes | tap | pat `chase` | 8, beat |
    | 8 | Y | Tubes pulse | tubes | hold | pat `pulse` | –, off |
    | 9 | A | Strobe hit | strobes | shot | pat `hit` | –, off |
    | 10 | S | Strobe 8ths | strobes | hold | pat `8th` | –, off |
    | 11 | D | Screens: spectrum | screens | toggle | content `spectrum` | –, bar |
    | 12 | G | Screens: text | screens | toggle | content `logo` | –, bar |
    | 13 | Z | CO2 blast | co2 | shot | pat `once` | –, beat |
    | 14 | C | Flames every beat | flame | tap | pat `beat` | 4, bar |
    | 15 | V | Cold sparks | spark | hold | – | –, off |
    | 16 | N | Screens: album colors | screens | toggle | content `album` | –, bar |
  - `defaultPerform(laneIds: readonly LaneId[]): PerformStore`: bank 0 "Bank A" holds copies of `BUILT_IN_PADS`; banks B–D are empty; every mode is `'mix'`; `learn: true`.
  - `sanitizePerform(v: unknown, laneIds: readonly LaneId[]): { store: PerformStore; notice: string | null }`. `notice` is null for `null`/`undefined` (first launch) and otherwise for anything it had to discard or replace wholesale.
  - `quantizeStart(beat: number, q: Quantize): number`. `'off'` returns `beat`. Otherwise, for grid g (1 or 4): `b0 = Math.floor(beat / g) * g`; return `b0` if `beat - b0 <= QUANTIZE_GRACE_BEATS`, else `b0 + g` (a press a hair late still lands on the beat it meant).
  - `keyLabel(code: string): string`: `'KeyQ'` → `'Q'`, `'Digit1'` → `'1'`, `'Numpad1'` → `'Num 1'`, else the code.
  - `isReservedKey(code: string): boolean`
  - `keyConflicts(bank: PadBank, code: string, exceptPadId: string): PadCue[]`. Only the current bank's keys fire, so the same key in two banks is not a conflict. Within a bank the first pad in order fires.
  - `blocksPadKeys(el: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean`. True for `INPUT` of any type except `button`/`submit`/`reset`/`image`, for `TEXTAREA`, `SELECT` and contenteditable. This is stricter than `StageView`'s `isTextEntry` on purpose: the spec bars sliders too.
  - Live timing:
    - `createLive(): LiveState`
    - `padDown(s: LiveState, pad: PadCue, beat: number, itemIds: readonly string[] | null, repeat: boolean): PadEdge[]`
    - `padUp(s: LiveState, pad: PadCue, beat: number): PadEdge[]`
    - `releaseAll(s: LiveState, beat: number): PadEdge[]`: ends holds, leaves toggles on.
    - `liveCues(s: LiveState): readonly ActiveCue[]`
    - `pruneLive(s: LiveState, beat: number): void`: drops cues 8 beats past their handback. It uses its own copy of the handback formula; `mixer.ts` is not imported.
  - Trigger rules:
    - **tap**: `on` at `quantizeStart`, `off` at start + `lengthBeats`, both returned at press. A re-press while it runs returns an `off` for the old span at the new start, then the new span. Up does nothing.
    - **hold**: `on` at `quantizeStart`. Up gives `off` at `max(upBeat, start + MIN_HOLD_BEATS)`.
    - **toggle**: the first down gives `on` with no end. The next down gives `off` at `quantizeStart`.
    - **shot**: one `shot` edge. Up does nothing.
    - `repeat === true` returns `[]` for every trigger.
- Produces, in `showRuntime.ts`:
  - `ShowRuntime { now: { tS: number; beat: number; bpm: number }; live: LiveState; modes: LaneModes; onEdges: ((e: readonly PadEdge[]) => void) | null }`. Later tasks add fields; each names them.
  - `createShowRuntime(): ShowRuntime`
  - The frame loop writes `now` every frame. Handlers read it to quantize.
- Produces, in `usePerform.ts`: `usePerform(rt: ShowRuntime, stage: Stage): PerformApi`, with
  - state: `{ store: PerformStore; pads: PadCue[]; notice: string | null; bindingPadId: string | null }`
  - banks and modes: `setBank(i: number): void`, `setModes(m: LaneModes): void`, `setLearn(on: boolean): void`
  - pad edits: `addPad(): void`, `updatePad(id: string, patch: Partial<PadCue>): void`, `duplicatePad(id: string): void`, `movePad(id: string, by: -1 | 1): void`, `deletePad(id: string): void`
  - playing and binding: `press(pad: PadCue, edge: 'down' | 'up', repeat?: boolean): void`, `startBinding(padId: string | null): void`
  - It owns a window `keydown`/`keyup` listener. It skips `blocksPadKeys(document.activeElement)`, modifiers, `e.repeat` and reserved codes. It maps a code to the first pad with that key in the current bank, and remembers code → pad at keydown, so a bank switch mid-hold still releases on keyup. Window `blur` calls `releaseAll`.
  - It persists with a 500 ms debounce, flushes on `pagehide`, and catches `setItem` failures into `notice`.
- `useLiveShow(scene, stage, toggles, outputs, rt: ShowRuntime)`:
  - After `stepDirector`, it runs `stepMixer` with `liveCues(rt.live)` and `rt.modes`, then `computeFixtures` with `lanes` and `overrides`.
  - `LiveShowState` gains `padsLive: readonly string[]`, the pad ids with a live cue, published with the 4 Hz HUD.
- UI (ids are for the harness):
  - Tabs `#tab-build`, `#tab-perform`.
  - Banks `#bank-0`…`#bank-3` ("A"…"D"), with the line "Four banks of up to 16 pads. Keys fire the bank you're on."
  - A 4×4 grid of `button.pad[data-pad=<id>]`. Each shows its name, key label and trigger. `aria-pressed` while live. Pointer down/up = `press`.
  - `#edit-pads` "Edit pads", with "Click a pad to change it. Turn this off to play." In edit mode a click selects the pad for `PadEditor`.
  - `PadEditor` fields, each with a visible one-line description:
    - Name, Color, Key (`#pad-key` "Press a key", then "Clear key");
    - Lane; Lights: "Every {lane name}" / "A group" / "One item"; then Group or Item select;
    - Look: the lane's options from the mockup `CUEF` plus Level and Speed (lasers, heads and tubes only);
    - Trigger: Shot only on `SHOT_LANES`; Length in beats (tap only); Quantize "Off / Next beat / Next bar".
    - Actions: Duplicate, Move earlier, Move later, a two-step Delete ("Click again to delete it"), and "Add a pad" (disabled at 16 with "This bank is full (16 pads)").
  - Copy:
    - Trigger: "Tap runs for a set number of beats. Hold stays on while you hold it. Toggle stays on until you press it again. Shot is one hit."
    - Quantize: "Waits for the next beat or bar so the cue lands in time."
    - Key: "Press a key to fire this pad. B, X, F, T, R, Esc and the arrow keys are kept for the stage."
    - Reserved: "{K} is kept for the stage. Pick another key."
    - Conflict: "{K} is also on {pad name}. Only the first one fires."
    - Empty target: "Nothing on this stage is in {group}." / "That item is no longer on this stage."
    - Corrupt store: "Your pads couldn't be read, so the built-in pads are back."
    - Save failure: "Couldn't save: storage is full"
  - Notices render as `.notice` at the top of the side panel.
  - `StageView`'s hint gains: "Pads fire from their keys unless you're typing in a field."

- [ ] **Step 1: Add the failing pure cases.**
  - `perform: quantize`:
    - `quantizeStart(10.05,'beat')===10`, `(10.3,'beat')===11`;
    - `(12.1,'bar')===12`, `(13,'bar')===16`, `(16,'bar')===16`;
    - `(10.3,'off')===10.3`.
  - `perform: tap`:
    - down at 10.3 (beat) gives `on@11`, `off@19` for length 8;
    - up gives `[]`;
    - re-down at 13.0 gives `off@13` for the old span, then a new `on@13`.
  - `perform: hold`:
    - down at 10.0 gives `on@10`; up at 13.4 gives `off@13.4`;
    - down at 12.2 with bar quantize gives `on@16`, and up at 12.5 gives `off@16.5`.
  - `perform: toggle`: down gives `on` with `endBeat === Infinity` in `liveCues`; down again at 20.3 (beat) gives `off@21`.
  - `perform: shot`: one `shot` edge; `liveCues` holds one cue with `shot:true` and `endBeat === startBeat + 1`; up gives `[]`.
  - `perform: auto-repeat never fires a pad`: `padDown(..., repeat=true)` returns `[]` for all four triggers, and `liveCues` is unchanged (Review Focus 1).
  - `perform: releaseAll ends holds and keeps toggles`.
  - `perform: keys`:
    - every `RESERVED_CODES` entry is reserved, and `KeyQ` is not;
    - `keyLabel('KeyQ')==='Q'`, `keyLabel('Digit1')==='1'`;
    - `keyConflicts` finds the other pad in the same bank, and not one in another bank.
  - `perform: blocksPadKeys`: true for `INPUT` text, `INPUT` range, `INPUT` checkbox, `TEXTAREA`, `SELECT` and contenteditable; false for `BUTTON`, `CANVAS`, `INPUT` button and `null`.
  - `perform: sanitize`:
    - `undefined`, `null`, `'x'`, `42`, `{v:2}` and `{v:1,banks:'x'}` all give `defaultPerform`; the notice is null for the first two and a string for the rest;
    - a pad with key `KeyB` comes back with key `null`;
    - `lengthBeats: -5` comes back as 0.25;
    - an unknown target lane drops that pad;
    - a `shot` on `lasers` becomes `tap`;
    - colour `'javascript:'` becomes the lane colour;
    - a 99-character name is cut to 40;
    - 5 banks become 4, and 20 pads become 16;
    - an unknown mode, or a missing lane, gives `'mix'`;
    - `bank: 9` gives `0`.
  - `perform: handback agrees with the mixer`: a hold released at 10.3 is pruned exactly 8 beats after `mixer.handbackBeat(10.3)`, which is 11.
  - `perform: built-in pads`:
    - 16 pads;
    - every Phase 1 lane has at least one;
    - no reserved key, and no key used twice;
    - `sanitizePerform(defaultPerform(ids))` is unchanged with a null notice.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement** `perform.ts`, `showRuntime.ts`, `usePerform.ts`, the panel, the editor, the tabs and the loop wiring.
- [ ] **Step 4: Harness steps.** Run `__start('Track one')` (124 BPM), open `#tab-perform`, and screenshot the grid and the editor.
  - Bank A shows 16 pads, and `#bank-1` shows none plus "Add a pad".
  - Press the `1` key: `.pad[data-pad]` "Laser fan" is `aria-pressed` at +0.5 s, and not at +4.5 s (8 beats at 124 BPM is 3.87 s).
  - Send keydown `Digit1` once, then 10 more with `repeat:true` over 2 s, then keyup. The pad is dark again by first press + 4.5 s.
  - Hold `Q` for 1 s: lit while held, dark ≤ 0.6 s after release.
  - Hold `Q`, switch to `#bank-1`, release `Q`: Heads ballyhoo goes dark.
  - Focus the pad editor's Name field and type `q`: Heads ballyhoo never lights. Repeat with focus on the Level slider.
  - Binding:
    - pressing B shows "B is kept for the stage. Pick another key." and the key is unchanged;
    - pressing P binds `KeyP`;
    - binding P on a second pad shows the conflict line on both.
  - In bank B: add a pad, duplicate it, move it, delete it with two clicks, reload. The remaining pad is still there.
  - Set `av.stage.perform.v1` to `'{"v":1,"banks":"x"}'` and reload: 16 built-in pads and the corrupt-store notice.
  - Stub `Storage.prototype.setItem` to throw a `QuotaExceededError` `DOMException`, then rename a pad: "Couldn't save: storage is full" is visible within 1 s.
  - With all modes `'you'` (set in storage), no pad pressed: `__lum() < 0.02`. Hold `Q`: `__lum()` rises above that.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Play cues from pads and keys on a Perform tab`.

### Task 3: Track clock

**Files:**
- Create: `src/stage/trackClock.ts`
- Modify:
  - `src/stage/types.ts`, `src/stage/useStageFeed.ts`, `src/App.tsx` (two fields only)
  - `src/stage/showRuntime.ts`, `src/stage/useLiveShow.ts`, `src/stage/StageView.tsx`
  - `scripts/check-stage.mjs`, `scripts/capture/harness.cjs`
  - harness `main2.tsx` (scratchpad)

**Interfaces:**
- Produces, in `types.ts`: `FeedMessage` gains `{ kind: 'position'; trackId: string | null; positionMs: number; atMs: number; isPlaying: boolean; durationMs: number }` (D15). `atMs` is `Date.now()` in the main window. Both windows share the machine's wall clock, and `performance.now()` origins differ per window.
- Produces, in `trackClock.ts`:
  - `SEEK_THRESHOLD_MS = 1500`, `EARLY_SWITCH_MS = 3000`, `POSITION_STALE_MS = 3000`
  - `TrackTime { trackId: string | null; positionMs: number; isPlaying: boolean; durationMs: number }`
  - `TrackJump = { kind: 'none' } | { kind: 'seek'; fromMs: number; toMs: number } | { kind: 'track'; prevId: string | null; prevEnded: boolean; toMs: number }`
  - `createTrackClock(): TrackClockState`
  - `noteTrackPosition(s: TrackClockState, m: Extract<FeedMessage, { kind: 'position' }>, nowMs: number): TrackJump`
  - `trackTimeAt(s: TrackClockState, nowMs: number): TrackTime | null`. It returns null before the first message. While playing it extrapolates `positionMs + max(0, nowMs - atMs)`, clamped to `[0, durationMs]`. After `POSITION_STALE_MS` with no message it reports `isPlaying: false` at the last extrapolated position, so a closed or hung main window freezes replay rather than running it on.
  - Jump rules:
    - The same id with `|new − extrapolated| > SEEK_THRESHOLD_MS` is `seek`.
    - A different id is `track`, never `seek`. `prevEnded` is true when the old extrapolation was `≥ durationMs − EARLY_SWITCH_MS`.
    - The same id falling back below `SEEK_THRESHOLD_MS` from inside the last `EARLY_SWITCH_MS` (repeat-one) is `track` with `prevEnded: true`.
    - The first message ever is `track` with `prevId: null`.
- Produces, in `useStageFeed.ts`:
  - `StageFeedTrack` gains `positionMs: number | null; durationMs: number`.
  - An effect keyed on `[trackId, positionMs, isPlaying, durationMs]` anchors `{ positionMs, atMs: Date.now() }`, as `LyricsPane` anchors its clock, and posts a position message.
  - `POSITION_INTERVAL_MS = 500` re-posts the anchor while a port is held. It is a separate `setInterval`, created and dropped with the port, never inside the 60 Hz tick.
- In `App.tsx`, inside the existing `track:` object: `positionMs: heard.playback.progress_ms` and `durationMs: heardItem?.duration_ms ?? 0`. No other edit.
- `ShowRuntime` gains `track: TrackClockState` and `jumps: TrackJump[]`. The feed handler pushes every non-`none` jump; the frame loop drains them in order (Tasks 4 and 6 consume them).
- `LiveShowState` gains `time: TrackTime | null`. The HUD shows `#htime` after the BPM as `1:23 / 3:22`, with ` · paused` while paused. It is hidden when `time` is null.
- Harness `main2.tsx` gains `window.__pos(trackId, positionMs, isPlaying, durationMs)`. It posts one position message with `atMs: Date.now()`, and `__start` re-posts the last one at 2 Hz.

- [ ] **Step 1: Add the failing cases.**
  - `trackClock: extrapolates`: `{pos 10000, at 1000, playing}` read at 3500 gives 12500.
  - `trackClock: paused holds`: the same message, paused, gives 10000 at 3500.
  - `trackClock: clamps`: the position never exceeds `durationMs`, and a read at `nowMs < atMs` gives `positionMs`.
  - `trackClock: seeks`:
    - 40000 against an extrapolated 12000 gives `{seek, fromMs:12000, toMs:40000}`;
    - +1400 and −1400 give `none`;
    - −1600 gives `seek`.
  - `trackClock: a new id mid-track is a track change, not a seek, with prevEnded false`.
  - `trackClock: a new id at duration − 2000 has prevEnded true` (memory: Spotify moves on 2.0–2.2 s early).
  - `trackClock: the same id falling from duration − 1000 to 300 is a track change with prevEnded true`.
  - `trackClock: stale after 3 s`: no message for 3001 ms reads `isPlaying:false`, and the position stops advancing.
  - `trackClock: 10 min of 0.3 % drift is never a seek` (Review Focus 4).
    - Feed 2 Hz messages whose positions run at 1.003× the wall clock, each anchored at its own `atMs`, and read at 60 fps in between.
    - Expected: no `seek`, and every message's correction is under 20 ms.
    - The position never steps back by more than that correction.
  - `trackClock: a null trackId reports trackId null and never seeks`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement** the module, the feed changes, the `App.tsx` fields, the runtime fields and the HUD.
- [ ] **Step 4: Harness.** Run `__start`, then `__pos('trk1', 60000, true, 180000)`.
  - `#htime` reads `1:00 / 3:00`, and `1:02 / 3:00` (±1 s) 2 s later.
  - `__pos('trk1', 60000, false, 180000)` shows "paused" and stops advancing.
  - Zero console errors.
- [ ] **Step 5: End to end.** In `harness.cjs`'s stage scene, after the HUD assertion, read `#htime` twice, 2 s apart. Both must match `/^\d+:\d\d \/ \d+:\d\d/` and differ by 2 ± 0.6 s (the capture fixture's player advances with the clock).
  - Run `npm run capture -- --only stage --out /private/tmp/claude-501/s/811376584764/scratchpad/stage-shots/p2-task3`. It is silent: this checkout has `scripts/demos/`, so every window is muted. It never writes `docs/media`.
- [ ] **Step 6: Run the four task-end gates.**
- [ ] **Step 7: Commit**: `v2.0.0 -- Tell the stage where the song is, a few times a second`.

### Task 4: Record and replay, and the songs store

**Files:**
- Create:
  - `src/stage/songs.ts`, `src/stage/replay.ts` (both pure)
  - `src/stage/songStore.ts` (the `useSongs` hook)
  - `src/stage/perform/RecordBar.tsx`
- Modify:
  - `src/stage/types.ts`, `src/stage/showRuntime.ts`, `src/stage/useLiveShow.ts`, `src/stage/perform/usePerform.ts` (R key)
  - `src/stage/perform/PerformPanel.tsx`, `src/stage/StageView.tsx` (HUD), `src/stage/StageApp.tsx`
  - `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts` (D14, D16):
  - `TakeEvent { span: string; tMs: number; beat: number; kind: 'on' | 'off' | 'shot'; by: 'human' | 'ai'; cue: CueSnapshot }`. `beat` is the song's own beat (`trackBeat` below), shown and snapped to. Replay is by `tMs`.
  - `Take { id: string; name: string; source: 'human' | 'ai' | 'mix'; events: TakeEvent[]; createdAt: number }`
  - `SongDoc { v: 1; trackId: string; title: string; artist: string; durationMs: number; bpm: number | null; beatPhaseMs: number | null; sections: { tMs: number; id: SectionId }[]; takes: Take[]; activeTakeId: string | null; playedAt: number }`. `playedAt` is added (resolved: least-recently-played needs a time). `bpm` and `beatPhaseMs` are null until known.
  - `SongsStore { v: 1; songs: Record<string, SongDoc> }`
- Produces, in `songs.ts`:
  - `SONGS_KEY = 'av.stage.songs.v1'`, `MAX_SONGS = 300`, `MAX_EVENTS_PER_TAKE = 4000`, `MAX_TAKES_PER_SONG = 10`, `DURATION_MATCH_MS = 2000`
  - `sanitizeSongs(v: unknown, laneIds: readonly LaneId[]): { store: SongsStore; notice: string | null }`
  - `normalizeEvents(events: readonly unknown[], durationMs: number, laneIds: readonly LaneId[]): TakeEvent[]`:
    - sorted by `tMs`;
    - drops non-finite times, unknown lanes, and an `off` with no `on`;
    - closes an `on` with no `off` at `durationMs`;
    - clamps to `[0, durationMs]`;
    - capped at 4000.
  - `touchSong(store: SongsStore, meta: { trackId: string; title: string; artist: string; durationMs: number }, nowMs: number): SongsStore`: creates or updates `playedAt`, then caps.
  - `capSongs(store: SongsStore): SongsStore`: keeps the 300 most recent `playedAt`.
  - `takeSource(events: readonly TakeEvent[]): Take['source']`
  - `trackBeat(tMs: number, bpm: number, beatPhaseMs: number): number = (tMs − beatPhaseMs) × bpm / 60000`, and its inverse `beatMs(beat, bpm, beatPhaseMs): number`.
  - `takeMatches(doc: SongDoc, durationMs: number): boolean = |durationMs − doc.durationMs| ≤ DURATION_MATCH_MS`
  - `activeTake(doc: SongDoc): Take | null`
- Produces, in `replay.ts`:
  - `createReplay(): ReplayState`
  - `ReplayStep { starts: { span: string; cue: CueSnapshot; shot: boolean; startMs: number; endMs: number }[]; ends: string[] }`
  - `stepReplay(s: ReplayState, take: Take | null, t: TrackTime, jumps: readonly TrackJump[]): ReplayStep`. Rules:
    - It fires events with `firedUpTo < tMs ≤ positionMs`.
    - A backward move of up to `SEEK_THRESHOLD_MS` does not lower `firedUpTo`, so nothing fires twice.
    - A `seek` (or a `track` join more than 1.5 s in) ends the spans that do not cover the new position. It starts the spans covering it, with their own `startMs`. It sets `firedUpTo` to the new position.
    - A natural `track` start (≤ 1.5 s in) fires from 0.
    - `isPlaying: false` fires nothing and keeps everything active as it is.
    - A changed `take` object keeps `firedUpTo`, ends spans no longer in it, and starts nothing behind the position. `take === null` ends all spans.
  - `spansActiveAt(take: Take, tMs: number): ReplayStep['starts']`: spans with `on ≤ t < off`, plus shots within 2.2 s before `t`. Used for the paused preview (Task 5).
  - `createRecorder(): RecorderState`
  - `armRecorder(s: RecorderState, mode: 'replace' | 'overdub', base: Take | null, takeId: string, name: string, nowMs: number): void`. Replace starts empty, and the old take is kept in the list. Overdub copies `base`'s events.
  - `recordEdges(s: RecorderState, edges: readonly PadEdge[], at: { positionMs: number; beatNow: number; bpm: number; beatOf: (tMs: number) => number }): 'ok' | 'full'`
    - Each edge's `tMs = positionMs + (edge.beat − beatNow) × 60000 / bpm`, and its `beat = beatOf(tMs)`. The caller passes `songs.trackBeat` bound to the song's grid; `replay.ts` imports nothing.
    - An `off` for a span replaces any earlier `off` of that span (a re-pressed tap).
    - It returns `'full'` once 4000 events are held.
  - `recorderJump(s: RecorderState, j: TrackJump): void`. On `seek`, every open span gets an `off` at `fromMs` and a fresh span's `on` at `toMs`.
  - `stopRecorder(s: RecorderState, positionMs: number, durationMs: number): Take | null`: it closes open spans at `positionMs`, returns null when there are no events, and runs `normalizeEvents`.
- Produces, in `songStore.ts`: `useSongs(): SongsApi`, with
  - `store: SongsStore; notice: string | null; doc(trackId: string): SongDoc | null`
  - `saveTake(meta: { trackId: string; title: string; artist: string; durationMs: number }, take: Take, grid: { bpm: number; beatPhaseMs: number }): void`: the saved take becomes active; the song's grid is set if still null; the oldest inactive take goes past 10.
  - `setActiveTake(trackId: string, takeId: string | null): void`, `renameTake(trackId: string, takeId: string, name: string): void`, `deleteTake(trackId: string, takeId: string): void`
  - `setEvents(trackId: string, takeId: string, events: TakeEvent[]): void` (Task 5)
  - `mergeMap(trackId: string, map: SongMapResult): void` (Task 6)
  - `forget(trackId: string): void`
  - Saving: a 500 ms debounce, a `pagehide` flush, and a quota-safe `setItem`.
- `ShowRuntime` gains `replay: ReplayState; recorder: RecorderState; take: Take | null; recording: boolean`. `rt.onEdges` feeds `recordEdges` while recording.
  - With no grid yet, the grid comes from the live clock at record start: `bpm = clock.bpm`, and `beatPhaseMs = (positionMs − frac(beat) × 60000 / bpm)` mod one beat.
  - Replay starts become `ActiveCue`s with `source:'take'`, `itemIds = resolveTarget(stage, cue.target, LANES)`, `startBeat = beatNow − (positionMs − startMs) × bpm / 60000` and `endBeat = Infinity`. Each `end` sets that cue's `endBeat = beatNow`.
  - A take whose song fails `takeMatches` is not replayed.
  - A `track` jump stops and saves an armed take, then disarms.
- `LiveShowState` gains `recording: boolean; padsReplay: readonly string[]; take: { name: string } | null; takeBlocked: 'version' | null`.
- UI:
  - `#rec` "Record" / "Stop": "Records every pad you press for this song. Press R to start or stop."
  - `#rec-mode` "Replace the take" / "Add to the take": "Replace starts a new take, and the old one stays in the list. Add plays the take while you record over it."
  - `#take` select, with options `{name} · {n} cues` plus "None: the AI and your pads only": "The take that plays whenever this song comes back."
  - Delete take, two-step.
  - Disabled with no track id: "Recording needs a song playing."
  - Blocked: "Your take was recorded on a different version of this song, so it isn't playing."
  - Full: "This take is full (4000 cues)."
  - Corrupt store: "Your saved shows couldn't be read, so they were cleared."
  - The HUD shows `#hrec` "● Recording" while armed. Pads in `padsReplay` get class `rep`.
  - Takes are named "Take N".

- [ ] **Step 1: Add the failing cases.** Make a take of a tap, a hold, a shot and a toggle on a 180 s track.
  - `replay: plays every on and shot exactly once over 60 s at 60 fps`: starts = on + shot count, and ends = off count.
  - `replay: an event at 0 fires on the first frame of a track starting at 0`.
  - `replay: a 200 ms step back fires nothing twice` (Review Focus 4).
  - `replay: seek 10 s → 40 s`: nothing between fires; the hold spanning 40 s starts with its own `startMs`; spans ended by the seek end.
  - `replay: seek 40 s → 10 s ends spans not covering 10 s, starts those covering it, and fires later events again`.
  - `replay: paused fires nothing`, even with the position moving.
  - `replay: an early switch is not a seek`: on the new track, the event at 0.2 s fires once.
  - `replay: joining a new track at 30 s starts the holds covering 30 s and fires nothing before`.
  - `replay: a take swapped mid-play fires nothing behind the position`. `replay: a null take ends everything`.
  - `recorder: tap edges land at their beat offset`: `positionMs 30000`, `beatNow 100`, `bpm 120`, an edge at beat 101 gives `tMs 30500`.
  - `recorder: a re-pressed tap keeps one off per span, at the earlier time`.
  - `recorder: a seek while holding closes the hold at fromMs and reopens it at toMs`.
  - `recorder: stop closes open spans; no events gives null`.
  - `recorder: overdub keeps the base's events; replace starts empty`.
  - `recorder: the 4001st event is refused and reports full`.
  - `songs: sanitize`:
    - garbage gives an empty store and a notice, and `undefined` gives no notice;
    - 301 songs give 300, with the smallest `playedAt` dropped;
    - 5000 events give 4000;
    - a lone `on` is closed at `durationMs`, and a lone `off` is dropped;
    - unsorted input comes back sorted;
    - an unknown lane drops the event, and `NaN` times are dropped;
    - an `activeTakeId` naming a missing take gives the first take, or null.
  - `songs: takeMatches refuses a length more than 2 s off`: 2000 ms off matches, and 2001 ms does not (Review Focus 2).
  - `songs: trackBeat and beatMs round-trip within 1e-6`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness.** `__start`, `__pos('trk1', 5000, true, 180000)`.
  - Press R: `#hrec` is shown.
  - At about 10 s press `1`; hold `Q` from about 11 s to 12 s; press `A` at about 13 s. Then send keydown `Digit1` once with 10 repeats.
  - Press R: `av.stage.songs.v1` has `trk1` with one take. It holds exactly two Laser fan `on`s: the 10 s press and the burst's first keydown. Holding 1 with repeats records one `on` (Review Focus 1).
  - `__pos('trk1', 8000, …)` (a seek): `.pad` Heads ballyhoo has class `rep` between 11.2 s and 11.8 s, and not at 9 s.
  - Reload mid-recording: the events recorded so far are in storage (pagehide flush).
  - Corrupt `av.stage.songs.v1` (`'{'`), then reload: the notice is visible and there are no console errors.
  - Stub `setItem` to throw quota, then record and stop: "Couldn't save: storage is full" is visible, and the take still replays after a seek.
  - Send `durationMs` 185000 for `trk1`: the blocked copy is visible and nothing has class `rep`.
  - `__pos(null, 0, false, 0)`: `#rec` is disabled, with its copy.
  - Screenshots go to `p2-task4/`.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Record your cues for a song, and replay them when it comes back`.

### Task 5: Timeline editor

**Files:**
- Create:
  - `src/stage/takeEdit.ts` (pure)
  - `src/stage/timeline/TimelineDock.tsx`, `src/stage/timeline/drawTimeline.ts`, `src/stage/timeline/Inspector.tsx`
- Modify:
  - `src/stage/StageView.tsx` (Timeline button, T key, a `bottom` slot for the dock, hidden in Output mode)
  - `src/stage/StageApp.tsx`, `src/stage/showRuntime.ts`, `src/stage/useLiveShow.ts` (preview)
  - `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `takeEdit.ts`:
  - `TIMELINE_UNDO_LIMIT = 50`, `MIN_BLOCK_MS = 50`
  - `Snap = 'beat' | 'bar' | 'off'`, `BeatGrid { bpm: number; beatPhaseMs: number }`
  - `Block { span: string; lane: LaneId; startMs: number; endMs: number; shot: boolean; by: 'human' | 'ai'; cue: CueSnapshot }`. A shot has `endMs === startMs`.
  - Converting: `takeBlocks(events: readonly TakeEvent[]): Block[]` and `blocksToEvents(blocks: readonly Block[], grid: BeatGrid | null): TakeEvent[]`. With a null grid, `beat = tMs / 500` (120 BPM). It is informational only.
  - Snapping: `snapMs(ms: number, snap: Snap, grid: BeatGrid | null): number`. It rounds to the nearest beat or bar of the grid; `'off'` or a null grid returns `ms`.
  - Editing:
    - `moveBlock(blocks: readonly Block[], span: string, dMs: number, snap: Snap, grid: BeatGrid | null, durationMs: number): Block[]`: snaps the start, keeps the length, and clamps inside `[0, durationMs]`.
    - `resizeBlock(blocks: readonly Block[], span: string, edge: 'start' | 'end', toMs: number, snap: Snap, grid: BeatGrid | null, durationMs: number): Block[]`: keeps at least `MIN_BLOCK_MS`.
    - `addBlock(blocks: readonly Block[], b: Block): Block[]`
    - `deleteBlock(blocks: readonly Block[], span: string): Block[]`
    - `setBlockTime(blocks: readonly Block[], span: string, startMs: number, lengthMs: number | null, durationMs: number): Block[]`
    - Any edit of an `'ai'` block sets `by: 'human'` (goal 6: a person starts from the AI's show and changes it).
  - Undo: `pushUndo<T>(stack: readonly T[], snapshot: T): T[]`, capped at 50.
  - Time text:
    - `formatClock(ms: number): string` (`mm:ss.mmm`) and `parseClock(s: string): number | null`;
    - `formatBarBeat(ms: number, grid: BeatGrid): string` (`bar.beat`, both 1-based) and `parseBarBeat(s: string, grid: BeatGrid): number | null`.
- `ShowRuntime` gains `previewMs: number | null`. While the track is paused and `previewMs` is set, the loop replaces the scheduler's cues with `spansActiveAt(take, previewMs)` in the stage only. Playing, or closing the dock, clears it.
- Dock layout (mockup L1354–L1512 for the look; colours from mockup `SECT` L441 and `LANE_COLORS`):
  - a ruler (22 px, `m:ss`, plus bar numbers with a grid), a sections band (16 px), then one 24 px row per `LANES` entry;
  - the label column is 132 px (96 under 560 px wide);
  - blocks: taps and holds as bars, shots as ticks; AI blocks drawn hatched with an "AI" tag;
  - the playhead `#67d4e4` follows `rt.track`;
  - `Inspector` sits at the right, as in the mockup's `.tlrow`;
  - a track select `#tl-track` lists the current track and every remembered song ("Title · Artist"); the playhead shows only for the current one;
  - `#tl-snap` "Beat / Bar / Off": "Drags snap to the song's beat or bar. Hold Alt to place freely." Snap is off when the song has no grid;
  - `#tl-pad` "Add from": "Double-click a lane to add this pad's cue there." It lists the pads on the clicked lane's lane, first match by default;
  - zoom `#tl-zin`/`#tl-zout`, and ⌘/Ctrl + wheel zooms around the pointer; a horizontal wheel, or Shift + wheel, scrolls; `#tl-undo` and ⌘Z;
  - the canvas exposes `data-ms0`, `data-px-per-ms`, `data-label-w`, `data-lanes-y`, `data-row-h` and `data-playhead-ms` for the harness, as `PlanView` exposes `data-scale`.
- Interaction: click a block to select it; drag its body to move, its edges (7 px) to resize; Alt drags freely; double-click empty lane space to add; Delete or Backspace (focus on the canvas) deletes; a click on empty space deselects. While paused, a click on the ruler sets `previewMs`.
- Inspector (`#insp`):
  - with a block: the lane name, a badge "You" or "AI", the pad name, the lane's look fields (as `PadEditor`); `#ev-start` (`mm:ss.mmm`), `#ev-barbeat` (with a grid), `#ev-len` in beats (ms without a grid; hidden for shots); `#ev-del`;
  - with none: the song's title, BPM, section count and take name. "Click a cue to change it, drag it to move it, or drag its ends to resize it. Double-click an empty spot in a lane to add one." Plus a two-step "Forget this song".
- Every edit pushes the previous events onto the dock's undo stack and calls `setEvents`.
- Keys: T toggles the dock (`StageView`, skipped under `isTextEntry`). The `#timeline-btn` "Timeline" button sits on the views bar. The hint adds "T for the timeline".

- [ ] **Step 1: Add the failing cases.**
  - `takeEdit: clock text`:
    - `formatClock(83456)==='01:23.456'`, `formatClock(0)==='00:00.000'`;
    - `parseClock('01:23.456')===83456`, `parseClock('1:23.4')===83400`;
    - `parseClock('x')===null`, `parseClock('1:75.000')===null`.
  - `takeEdit: bar.beat at 120 BPM`:
    - phase 0: 0 → `'1.1'`, 500 → `'1.2'`, 2000 → `'2.1'`, and `parseBarBeat('2.1')===2000`;
    - phase 250: 250 → `'1.1'`.
  - `takeEdit: snap at 120 BPM, phase 0`:
    - beat: 740 → 500, 760 → 1000;
    - bar: 2900 → 2000, 3100 → 4000;
    - `'off'` and a null grid leave the value unchanged.
  - `takeEdit: move`: `[1000,3000]` +740 with beat snap gives `[1500,3500]`. Moving past the end keeps the length, and ends at `durationMs`.
  - `takeEdit: resize`: the end to 2240 with beat snap gives 2000. Dragging the end before the start keeps `MIN_BLOCK_MS`.
  - `takeEdit: blocks round-trip`: `blocksToEvents(takeBlocks(e))` deep-equals a normalized `e`.
  - `takeEdit: editing an AI block makes it yours`.
  - `takeEdit: undo keeps 50`: 60 pushes leave 50, the oldest dropped.
  - `takeEdit: its grid agrees with songs.trackBeat`: at 120 BPM, phase 250, `formatBarBeat(12345)` names the bar and beat of `Math.floor(songs.trackBeat(12345, 120, 250))`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness.**
  - Seed `av.stage.songs.v1` with `trk1`: bpm 120, phase 0, a tap 10–14 s on lasers (Laser fan), a shot at 13 s, and two sections. Then `__start`, `__pos('trk1', 9000, true, 180000)`.
  - T opens `#timeline`, and T again closes it. `#timeline-btn` does the same. Output mode hides it (`getBoundingClientRect().height === 0`).
  - `data-playhead-ms` is within 150 ms of the position.
  - Click the lasers block (pixel from the data attributes): `#ev-start` reads `00:10.000`, and `#ev-barbeat` reads `6.1`.
  - Drag it +1.2 s: it starts at 11.000. With Alt: 11.200.
  - Drag its right edge +1 s: the length changes, and storage holds the new `off`.
  - Type `00:12.250` in `#ev-start` and press Enter: the block moves, and `#ev-barbeat` updates.
  - Double-click the tubes row at 20 s: a block from "Tubes chase" is added there.
  - Select it, then Delete: it is gone.
  - Undo 4 times: storage's events deep-equal the seed.
  - `#tl-zin`: `data-px-per-ms` grows. A horizontal wheel: `data-ms0` grows.
  - `__pos('trk1', 9000, false, 180000)`, then click the ruler at 11 s: Laser fan's pad has class `rep`, and storage is unchanged. Playing clears it.
  - Switch `#tl-track` to a second seeded song: its blocks show, and the playhead is hidden.
  - Zero console errors. Shots in `p2-task5/`, compared by eye with `shots/timeline.png`.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Edit a song's cues on a timeline under the stage`.

### Task 6: Learn while it plays, Write AI cues, and lane modes

**Files:**
- Create: `src/stage/songMap.ts` (pure), `src/stage/perform/LaneModes.tsx`
- Modify:
  - `src/stage/types.ts`, `src/stage/showRuntime.ts`, `src/stage/useLiveShow.ts`, `src/stage/songStore.ts`
  - `src/stage/timeline/Inspector.tsx`, `src/stage/timeline/drawTimeline.ts`, `src/stage/perform/PerformPanel.tsx`
  - `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts`:
  - `SectionCuesFn = (type: SectionId, s: number, e: number, dropIndex: number, lastDrop: boolean) => Cue[]`
  - `SongMapResult { bpm: number | null; beatPhaseMs: number | null; sections: { tMs: number; id: SectionId }[]; fromMs: number; toMs: number }`
- Produces, in `songMap.ts`:
  - `MIN_LOCKED_S = 8`
  - `createSongMap(trackId: string): SongMapState`
  - `stepSongMap(s: SongMapState, i: { tS: number; trackMs: number; isPlaying: boolean; beat: number; bpm: number; locked: boolean; section: SectionId | 'idle'; startBeat: number }, jumps: readonly TrackJump[]): void`. Rules:
    - Nothing counts while paused, idle or before a `track` jump.
    - `bpm` is the median of the clock's bpm over frames locked for at least `MIN_LOCKED_S` in total.
    - `beatPhaseMs` is the circular mean of `(trackMs − frac(beat) × 60000 / bpm)` mod one beat over the same frames.
    - Each section change records `{ tMs: trackMs − (beat − startBeat) × 60000 / bpm, id }`.
    - The first section seen after a seek is not recorded until it changes, so a seek never invents a boundary.
    - `fromMs`/`toMs` is the span of track time actually heard.
  - `songMapResult(s: SongMapState): SongMapResult | null`: null with nothing learned.
  - `mergeSongMap(doc: SongDoc, r: SongMapResult): SongDoc`: replaces sections only inside `[fromMs, toMs]`, keeps the rest sorted, and takes a non-null `bpm`/`beatPhaseMs`.
  - `bakeAiTake(doc: SongDoc, ai: { sectionCues: SectionCuesFn; cueToLook: (c: Cue, hit: boolean) => CueLook; hitLanes: ReadonlySet<LaneId>; co2CooldownBeats: number }, ids: { takeId: string; nowMs: number }): Take | null`. Every value it needs from `director.ts` and `mixer.ts` comes in through `ai`. It needs `bpm`, `beatPhaseMs` and at least one section. Then:
    - Each section `[tMs_i, tMs_{i+1} or durationMs)` becomes beats through `trackBeat`.
    - `dropIndex` counts earlier drops, and `lastDrop` marks the last one.
    - Each cue becomes events by `'ai'`, with a lane target and `cueToLook`. Hit cues firing `'once'` become a `shot`; anything else becomes an `on`/`off` span at `beatMs(s)`/`beatMs(e)`, clipped to `[0, durationMs]`.
    - CO2 keeps the director's `CO2_COOLDOWN_BEATS = 32`, passed in as `co2CooldownBeats`.
    - The take is named "AI show", with source `'ai'`.
- `ShowRuntime` gains `learner: SongMapState | null`. The loop steps it while `PerformStore.learn` is on and the song is not blocked. It calls `useSongs().mergeMap` on each new section, on a `track` jump, and on `pagehide`.
- Lane modes UI (goal 1) at the top of the Perform tab, "Who runs the show":
  - `#mode-autopilot` "Autopilot": "The AI runs every lane. Your pads and takes are ignored."
  - `#mode-mix` "Mix": "The AI runs, and your cues win while they're on. The AI takes over again on the next beat."
  - `#mode-handson` "Hands on": "The AI is silent. Only your pads and takes light anything."
  - Each is `aria-pressed` when every lane has that mode. Beneath them, one row per lane: `[data-lane-mode=<lane>]` with `button[data-mode=ai|mix|you]` "AI · Mix · You". The rows use the line "Set who runs each kind of light on its own."
  - In Autopilot, the pad grid shows "Autopilot is on, so pads light nothing."
- Inspector, no selection:
  - `#learn` checkbox "Learn while it plays": "Saves each song's sections, tempo and beat as it plays, so the timeline can show them."
  - `#write-ai` "Write AI cues": "Turns the AI's show for this song's sections into cues you can edit, as a new take." Disabled with "Play the song once with Learn while it plays on first."
  - The timeline draws `doc.sections` in the band, and a beat grid when `bpm` is known.

- [ ] **Step 1: Add the failing cases.** Drive `stepSongMap` with synthetic frames at 60 fps, 124 BPM, phase 180 ms, locked, and sections given directly (intro 0, groove at beat 32, build 64, drop 96, break 160, drop 192).
  - `songMap: learns 124 ±0.5 BPM and the phase within 10 ms`.
  - `songMap: section changes land within 17 ms of their true times`.
  - `songMap: an unlocked clock learns no bpm`.
  - `songMap: a seek invents no section`.
  - `songMap: paused time adds nothing`.
  - `songMap: merge replaces only the heard range`.
  - `bake: on and off times equal sectionCues' beats in ms, within 1 ms`. Inject `director.sectionCues`, `mixer.cueToLook`, the hit lanes from `LANES` and `CO2_COOLDOWN_BEATS`. Compute the expected times with `songs.beatMs`, which also pins `songMap.ts`'s copy of the grid formula.
  - `bake: every event is by 'ai' and the take's source is 'ai'`.
  - `bake: CO2 shots are at least 32 beats apart`.
  - `bake: no event lies outside [0, durationMs]`.
  - `bake: no grid or no sections gives null`.
  - `bake: replayed through the mixer at 174 BPM, strobes stay at most 3 a second`. Use Task 1's sampling, with the take's spans as `ActiveCue`s.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness.** `__start` with `__pos('trk1', 0, true, 180000)` advancing, and `__phase` through groove, break and drop as Phase 1's Task 7 harness does.
  - Storage gains `trk1` with `bpm` within 1 of 124 and at least 2 sections. The timeline band shows them (`#tl` `data-sections` ≥ 2).
  - `#write-ai` adds "AI show": its blocks are hatched, `#take` selects it, and some pad on its lanes shows `rep` during a baked span.
  - `#mode-handson` with no pads pressed: `__lum() < 0.02`.
  - `#mode-autopilot`: the grid shows "Autopilot is on, so pads light nothing." Then `#mode-handson` and hold `Q`: `__lum()` rises above the unpressed Hands on reading.
  - One lane set to You: `[data-lane-mode=lasers] [data-mode=you]` is `aria-pressed`, and all three top buttons are unpressed.
  - Reload: modes and `learn` persist. Shots in `p2-task6/`.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Learn each song's map as it plays, and write the AI's show as cues you can edit`.

### Task 7: Six new fixture kinds

**Files:**
- Create: `src/stage/scene/specials.ts` (draws the six)
- Modify:
  - pure modules: `src/stage/types.ts`, `src/stage/model.ts`, `src/stage/director.ts`, `src/stage/fixtures.ts`
  - scene: `src/stage/scene/draw.ts`, `src/stage/scene/rig.ts`
  - UI: `src/stage/builder/PlanView.tsx`, `src/stage/perform.ts`, `src/stage/perform/PadEditor.tsx`
  - `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts`:
  - `ItemKind` adds `'mirrorball' | 'pixelbar' | 'par' | 'followspot' | 'confetti' | 'lowfog'`.
  - `LaneId` adds `'mirrorball' | 'pixels' | 'wash' | 'follow' | 'confetti' | 'fog'`.
  - `FixtureState` adds, per D19:
    - `{ kind: 'mirrorball'; id: string; rotDeg: number; spots: BeamState[] }`
    - `{ kind: 'pixelbar'; id: string; pixels: Rgb[] }`
    - `{ kind: 'par'; id: string; color: Rgb; dimmer: number }`
    - `{ kind: 'followspot'; id: string; beam: BeamState & { iris: number } }` (`iris` is the beam angle in degrees)
    - `{ kind: 'confetti'; id: string; units: { firing: boolean; ageS: number | null }[] }`
    - `{ kind: 'lowfog'; id: string; output: number }`
- Produces, in `model.ts`, the `DEF` entries below. Each field also gets the `FIELDS` range in brackets.
  - **mirrorball**: `{ name:'Mirror ball', x:0, y:9, z:-2, yaw:0, w:0.8, count:2, speed:1, color:'#ffffff' }`
    - Ball size w [0.3, 2, 0.1 m], Pin spots count [1, 4], Spin speed [0.25, 4, 0.25×], Pin spot color.
  - **pixelbar**: `{ name:'Pixel bar', x:0, y:1.5, z:-14, yaw:0, w:4, pattern:'chase', speed:1, colorMode:'palette', color:'#ffffff', color2:'#ff3df0', driver:'kick', flip:false }`
    - Own pattern (`TPATTERNS`), Length w [1, 8, 0.5 m], Speed, plus `COLF`.
  - **par**: `{ name:'PAR wash', x:0, y:10.5, z:-11, yaw:0, count:8, gap:2, tilt:-60, spread:25, colorMode:'palette', color:'#ff8a2a', color2:'#7a6bff', driver:'level' }`
    - Cans [1, 24], Gap [0.5, 6], Tilt [-90, 30], Beam angle spread [10, 60], plus `COLF`.
  - **followspot**: `{ name:'Followspot', x:0, y:12, z:20, yaw:180, spread:6, color:'#fff4e0' }`
    - Iris spread [2, 20°], Color.
  - **confetti**: `{ name:'Confetti', x:0, y:1.4, z:-14.4, yaw:0, count:2, gap:8, h:10 }`
    - Cannons [1, 8], Gap [0.5, 20], Throw height [4, 20].
  - **lowfog**: `{ name:'Low fog', x:0, y:1.4, z:-14, yaw:0, w:20, d:8, density:0.6 }`
    - Width [4, 40], Depth [2, 20], Thickness density [0.1, 1].
  - `ADD_GROUPS` Light gains Mirror ball, Pixel bar, PAR wash and Followspot; Effects gains Confetti and Low fog.
- Produces, in `director.ts`:
  - `LANES` gains `mirrorball` "Mirror ball", `pixels` "Pixel bars", `wash` "PAR wash", `follow` "Followspot", `confetti` "Confetti" (`hit: true`) and `fog` "Low fog", each on its kind.
  - `sectionCues` adds:
    - intro: wash 0.4, fog 0.6, follow 0.7.
    - groove: pixels `chase` 0.6, wash 0.5.
    - build: pixels `chase` 0.8, wash 0.7, fog 0.8, follow 0.8.
    - drop: pixels `chase` 1 and wash 1 (the drop's `pal`), follow 1, and `confetti` `once` over `[s, s+2]` only when `dropIndex === 1`.
    - break: mirrorball 0.8, wash 0.25 `pal:'fixture'`, follow 0.9, fog 0.5, pixels `still` 0.3.
  - Idle leaves every new lane off.
- Produces, in `fixtures.ts`:
  - `PIXELS_PER_BAR = 24`, `MIRROR_DEG_PER_BEAT = 11.25` (one turn in 8 bars)
  - `mirrorSpotWorld(item: StageItem, i: number, out?: BeamRay): BeamRay`. Pin spot `i` of `count` sits 4 m out horizontally, at azimuth `360·i/count` from the item's +z, 2 m below the ball, aimed at the ball.
  - `followTarget(stage: Stage): Vec3`: the first booth `(x, y+1.7, z)`; else the first deck `(x, h+1.7, z)`; else `(0, 1.7, room.z0+5)`.
  - Fill rules:
    - **Mirror ball**: `rotDeg = (mb × MIRROR_DEG_PER_BEAT × it.speed × look.speed) mod 360`, held by Freeze. Spot dimmers are `lvl`, in the item colour unless the lane sets a palette.
    - **Pixel bar**: the tube patterns over 24 pixels.
    - **PAR**: dimmer is `lvl × drive(driver)`.
    - **Followspot**: its pan and tilt aim at `followTarget`; `iris = spread`; dimmer is `lvl`.
    - **Confetti**: as CO2.
    - **Low fog**: `output = on ? lvl : 0`, and Blackout does not zero it (fog is not light).
- Produces, in `perform.ts`:
  - `LANE_COLORS` adds mirrorball `#d9d2ff`, pixels `#5affc8`, wash `#ffb86b`, follow `#fff3c4`, confetti `#ff6fa8` and fog `#8fa3b8`.
  - `SHOT_LANES` adds `confetti`.
  - `BUILT_IN_PADS` replaces these slots, keeping their keys:
    - 3 → "Mirror ball" (mirrorball, toggle, bar);
    - 6 → "Pixel bars chase" (pixels, tap 8, beat);
    - 8 → "PAR wash" (wash, hold);
    - 11 → "Low fog" (fog, hold);
    - 12 → "Followspot on the DJ" (follow, toggle, bar);
    - 16 → "Confetti" (confetti, shot `once`, beat).
- Scene (`specials.ts`, called from `draw.ts`, zero per-frame allocation as in Phase 1):
  - **Mirror ball**: a faceted sphere, with reflection dots on walls and floor that turn with `rotDeg`, lit by the spots' colours.
  - **Pixel bar**: one quad per pixel.
  - **PAR**: a wide cone per can with a floor pool.
  - **Followspot**: a `putBeam` beam whose width follows `iris`, with a pool on the DJ.
  - **Confetti**: analytic paper particles from `ageS`, like CO2.
  - **Low fog**: a ground layer whose opacity is `output × density`.
  - `rig.ts` draws the bodies, and `PlanView` gives each a shape and colour.

- [ ] **Step 1: Add the failing cases.**
  - `fixtures: shapes`: a stage with one of each new kind gives states of those kinds, in item order:
    - `pixels.length === 24`;
    - `spots.length === count`;
    - `confetti.units.length === count`.
  - `fixtures: blackout zeroes the new lights and keeps fog`: the mirrorball spot, PAR and followspot dimmers are 0; confetti is not firing; `lowfog.output > 0` in a break.
  - `fixtures: the followspot points at the DJ`: the ray from the item along its pan and tilt passes within 0.5° of `followTarget`.
  - `fixtures: the mirror ball turns with the beat and holds under Freeze`.
  - `director: only the break lights the mirror ball`.
  - `director: confetti fires once at the second drop and never at the first`.
  - `director: idle leaves the six new lanes off`.
  - `director: every lane appears in some section's cues`.
  - Phase 1's `sectionCues('drop', 0, 128, 0, false)` mockup-match case now filters to the eight Phase 1 lanes. The mockup stays the oracle for those.
  - `perform: built-in pads cover every lane, 16 pads, no reserved or duplicate keys`.
  - The Phase 1 fixture-level strobe-cap sweep still passes on festival.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness.**
  - Add one of each new kind to the club box from Add equipment, then shoot `floor` and `booth` views in a break and in a drop.
  - Expected:
    - mirror-ball dots are visible in the break;
    - the followspot pool is on the DJ;
    - the fog layer is visible;
    - confetti appears 0.5 s after pressing pad 16.
  - Report the mean `computeFixtures` + `render()` for festival `floor` `drop` with the six added, over 300 frames; flag it above 8 ms.
  - Zero console errors and zero WebGL warnings. Shots in `p2-task7/`.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Add a mirror ball, pixel bars, PAR washes, a followspot, confetti and low fog`.

### Task 8: Builder depth — groups, the item list, solo and mute, and new structure

**Files:**
- Modify:
  - pure modules: `src/stage/types.ts`, `src/stage/model.ts`
  - builder: `src/stage/builder/ItemFields.tsx`, `src/stage/builder/BuildPanel.tsx`, `src/stage/builder/PlanView.tsx`
  - scene: `src/stage/scene/index.ts`, `src/stage/scene/draw.ts`, `src/stage/scene/rig.ts`
  - `src/stage/StageApp.tsx`, `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts`: `ItemKind` adds `'riser' | 'catwalk' | 'tower'`. These are structure, so they are left out of the `FixtureFrame`.
- Produces, in `model.ts`, the `DEF` entries below. Each field also gets the `FIELDS` range in brackets.
  - **riser**: `{ name:'Riser', x:0, y:0, z:-12, yaw:0, w:6, d:3, h:0.6 }`
    - Width [1, 20, 0.5], Depth [1, 10, 0.5], Height [0.2, 3, 0.1].
  - **catwalk**: `{ name:'Catwalk', x:0, y:0, z:-4, yaw:0, w:2, d:14, h:1.2 }`
    - Width [1, 6, 0.5], Length d [2, 40, 0.5], Height [0.3, 2, 0.1].
  - **tower**: `{ name:'Tower', x:10, y:0, z:10, yaw:0, w:2, d:2, h:8 }`
    - Width [1, 4, 0.5], Depth [1, 4, 0.5], Height [2, 20, 0.5].
  - `ADD_GROUPS` Structure gains Riser, Catwalk and Tower.
  - `ItemFields`' `NO_HEIGHT` gains all three.
- `commonFields` gains a `group` text field after Name: "Group", with a `datalist` of this stage's groups. Description: "Name a group to light these together from a pad, like Truss left."
- Produces, in `scene/index.ts`: `StageScene.setHidden(ids: ReadonlySet<string>): void` and `StageScene.drawnFixtures(): number`, the number of fixture states drawn in the last `render`. A hidden fixture's light and effects are not drawn, and its body stays. Hidden ids never reach the `FixtureFrame` or `outputs` (goal 7: preview only).
- `BuildPanel` item list:
  - `#item-find` "Find": "Shows only names, groups or kinds that match."
  - Rows are grouped by `group`, with "No group" last. Each group header `button[data-group]` collapses its rows and shows the count.
  - Each fixture row has `button.solo` and `button.mute`, both `aria-pressed`, with one line above the list: "Solo or mute changes only this preview, never the show or what hardware would get."
  - The hidden set is the muted ids, plus, when anything is soloed, every fixture that isn't. It lives in `StageApp` state and is never persisted.
- The pad editor's group select lists the groups present among the chosen lane's fixtures, else "No groups yet. Name one in the Build tab."

- [ ] **Step 1: Add the failing cases.**
  - `model: riser, catwalk and tower sanitize within their ranges`.
  - `fixtures: structure kinds stay out of the frame`: festival plus one of each gives the same fixture count as festival.
  - `model: built-ins still pass sanitizeStage unchanged`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness** (festival).
  - Set group "Truss left" on two lasers: the list shows "Truss left (2)". Collapsing it hides both rows.
  - Find "left": only matching rows remain.
  - Solo laser-1: `drawnFixtures() === 1`. Clear it, then mute laser-1: `drawnFixtures() === total − 1`.
  - Add a riser, a catwalk and a tower: the plan and the 3D view show them. Shots in `p2-task8/`.
  - Review Focus 5:
    - Make a pad targeting group "Truss left" (lane lasers).
    - Delete both lasers, then press the pad. There is no console error, nothing lights from it, and its editor shows "Nothing on this stage is in Truss left."
    - Undo: the pad lights them again.
  - Reload: groups persist, and solo and mute do not.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Name and group what you build, find it, and solo or mute it in the preview`.

### Task 9: Sound in the room

**Files:**
- Create: `src/stage/acoustics.ts` (pure), `src/stage/sound/SoundPanel.tsx`, `src/stage/sound/HearCard.tsx`
- Modify:
  - pure modules: `src/stage/types.ts`, `src/stage/model.ts`
  - plan and scene: `src/stage/builder/PlanView.tsx`, `src/stage/scene/index.ts`, `src/stage/scene/rig.ts`
  - `src/stage/StageApp.tsx` (third tab **Sound**, `#tab-sound`), `src/stage/stage.css`, `scripts/check-stage.mjs`

**Interfaces:**
- Produces, in `types.ts`:
  - `ItemKind` adds `'frontfill' | 'delaytower'`.
  - `StageItem` adds `aim?: number` (degrees up from level; the horizontal aim is the existing Turn, `yaw`), `coverage?: number` (degrees, a full cone), `levelDb?: number`, `delayMs?: number` and `invert?: boolean`.
- Produces, in `model.ts`:
  - Fields:
    - **speaker**: Aim up or down `aim` [-30, 15, 1°], Coverage [30, 120, 5°], Level `levelDb` [-20, 6, 0.5 dB], Delay `delayMs` [0, 300, 0.1 ms].
    - **sub**: Level, Delay, and Flip polarity `invert` (check).
    - **frontfill** and **delaytower**: Aim, Coverage, Level and Delay.
  - Defaults:
    - speaker `aim -5, coverage 90, levelDb 0, delayMs 0`;
    - sub `levelDb 0, delayMs 0, invert false`.
  - New kinds:
    - frontfill `{ name:'Front fill', x:0, y:1.2, z:-13.6, yaw:0, aim:-10, coverage:90, levelDb:-6, delayMs:0 }`;
    - delaytower `{ name:'Delay tower', x:-10, y:9, z:12, yaw:0, aim:-5, coverage:70, levelDb:-3, delayMs:0 }`.
  - `ADD_GROUPS` Sound gains Front fill and Delay tower.
  - The festival gains a mirrored `pair('delaytower', { name: 'Delay tower', x: -10, y: 9, z: 12, delayMs: 97 })`. 97 is `alignDelays` for the line arrays at (±21, 12.5, −15.5): a 29.82 m path, giving 86.95 + 10 ms.
- Produces, in `acoustics.ts` (D17):
  - Constants:
    - `SPEED_OF_SOUND_M_S = 343`, `MS_PER_M = 1000 / 343` (2.915)
    - `EAR_HEIGHT_M = 1.7`
    - `AIR_HIGH_DB_PER_M = 0.1` (about ISO 9613-1 at 8 kHz, 20 °C, 50 % RH; high band only)
    - `OFF_AXIS_FLOOR_DB = -24`, `HAAS_OFFSET_MS = 10`, `TOWER_LATE_MS = 30`, `AUDIBLE_DB = 15`, `D50_WINDOW_MS = 50`
    - `SUB_HZ = 60`, `MIN_DB = -120`
  - `Band = 'sub' | 'low' | 'mid' | 'high'`, `BANDS: readonly Band[]`
  - `SOURCE_DB_1M`, reference levels at 1 m on axis (illustrative; the card says "estimate"):

    | Kind | Sub | Low | Mid | High |
    |---|---|---|---|---|
    | speaker (per box) | 106 | 122 | 124 | 121 |
    | sub (per unit) | 124 | 110 | 70 | 50 |
    | frontfill | 90 | 106 | 110 | 108 |
    | delaytower | 100 | 118 | 120 | 117 |
  - `Arrival { itemId: string; name: string; ms: number; db: Record<Band, number> }`
  - `Hearing { db: Record<Band, number>; arrivals: Arrival[]; firstId: string | null; image: number; clarity: number; notes: string[] }`
  - Functions:
    - `hearAt(stage: Stage, at: { x: number; z: number; y?: number }): Hearing`. `y` defaults to `EAR_HEIGHT_M`.
    - `alignedDelayMs(stage: Stage, towerId: string): number | null`: `dist(nearest 'speaker' item, tower) × MS_PER_M + HAAS_OFFSET_MS`, rounded to 0.1.
    - `alignDelays(stage: Stage): Stage`: sets every delay tower's `delayMs` to that value, clamped to its field.
    - `heatmap(stage: Stage, mode: 'level' | 'clarity', maxCells?: number): { cols: number; rows: number; x0: number; z0: number; cellM: number; values: Float32Array }`. `maxCells` defaults to 64 per side; `level` is the mid band in dB and `clarity` is the score.
  - The model:
    - **Sources**: a speaker, front fill or tower is one source, `+10·log10(count)` dB for a line array's boxes. Each sub unit is its own source at the row positions `beamWorld` uses.
    - **Level per band**: `SOURCE_DB_1M + levelDb − 20·log10(max(d, 1))`, plus the off-axis term, minus `AIR_HIGH_DB_PER_M × d` on the high band only.
    - **Off-axis**: `max(OFF_AXIS_FLOOR_DB, −6·(θ / (coverage/2))²)` on low, mid and high, where θ is the angle between the aim (`yaw`, `aim`) and the listener. The sub band is omnidirectional.
    - **Arrival**: `d × MS_PER_M + delayMs`.
    - **Summing**: low, mid and high add in power (uncorrelated). The sub band sums coherently at `SUB_HZ`, with phase from arrival time and sign from `invert`, so polarity and delay are honest controls. The result floors at `MIN_DB`.
    - **image**: `Σ p·(dx / horizontal distance) / Σ p` over mid-band power. The listener faces −z, so +1 is right.
    - **clarity**: D50, `100 × (mid power arriving within 50 ms of the first) / (all mid power)`.
  - Notes, in this order, only for sources within `AUDIBLE_DB` of the loudest mid. Δ is the tower's arrival minus its nearest main's; `m` is `alignedDelayMs`, printed rounded to whole ms.
    - Δ > `TOWER_LATE_MS`: `"{name} arrives {round(Δ − 10)} ms late: set it to {m} ms."` (the spec's example)
    - Δ < 0: `"{name} arrives {round(−Δ)} ms before the stage, so the sound seems to come from it. Set it to {m} ms."`
    - |image| ≥ 0.4: `"You hear mostly the left speakers here."` or `"...the right speakers here."`
    - Coherent sub sum more than 6 dB under the power sum: `"The subs cancel each other here. Try changing a sub's delay or polarity."`
    - The loudest mid source more than 6 dB off axis: `"You're outside the main speakers' coverage, so the highs are dull here."`
- Produces, in `scene/index.ts`: `StageScene.listenerPos(): { x: number; z: number }`, the camera's position including the look offset.
- `PlanView` props gain:
  - `overlay?: { values: Float32Array; cols: number; rows: number; x0: number; z0: number; cellM: number; mode: 'level' | 'clarity' } | null`;
  - `listener?: { x: number; z: number } | null` and `onListener?: (x: number, z: number) => void`.
  - The overlay draws under the items at alpha 0.55. Level is 30 dB of range from dark blue to yellow, under the max; clarity runs 0–100 from red to green.
  - The pin is draggable, and the canvas exposes `data-overlay` and `data-listener-x`/`-z`.
- `SoundPanel`:
  - its own `PlanView`;
  - `#heat-mode` "Off / Level / Clarity": "Colors the plan by how loud or how clear the music is at each spot.";
  - `#listener-follow` "Follow the camera": "Puts the listener where the camera is. Turn it off to drag the pin.";
  - `#align` "Align delays": "Sets each delay tower so it lands 10 ms after the main speakers, which keeps the sound coming from the stage.";
  - a speaker list whose selection shows `ItemFields`.
- `HearCard` (`#hear`), "What you hear here":
  - levels as "Sub 98 dB · Low 101 dB · Mid 99 dB · High 92 dB (estimate)";
  - "First to arrive: {name}, {ms} ms", and up to six arrivals;
  - "Image: centre / slightly left / left / slightly right / right" (|i| < 0.15 is centre, < 0.4 slightly);
  - "Clarity {n} of 100";
  - the notes, or "Nothing to fix here.";
  - a footer line: "Estimated from where the speakers are, how they point and how loud they are. It doesn't change what you hear from the app."
  - The heatmap is recomputed only when the stage or the mode changes, never per frame.

- [ ] **Step 1: Add the failing cases.** All use one source at the listener's height unless a case says otherwise.
  - `acoustics: 2.915 ms per metre`: `MS_PER_M` is within 0.001 of 2.915, and an arrival at 34.3 m is 100.0 ± 0.01 ms.
  - `acoustics: inverse square`: mid at 20 m is 6.02 ± 0.01 dB under mid at 10 m.
  - `acoustics: air absorption on the high band only`: high drops 7.02 ± 0.01 dB from 10 to 20 m; sub, low and mid drop 6.02 ± 0.01.
  - `acoustics: coverage edge at -6 dB`: at half the coverage angle off axis, mid is 6.00 ± 0.05 dB under on-axis at the same distance; at the full angle it is 24.0 ± 0.05 under.
  - `acoustics: subs are omnidirectional`.
  - `acoustics: uncorrelated sources add in power`: two equal mid sources at equal distance give +3.01 ± 0.01 dB.
  - `acoustics: subs add coherently`: two equal subs in phase give +6.02 ± 0.01 dB in the sub band; with one inverted, more than 30 dB under one sub.
  - `acoustics: levelDb and delayMs add exactly`.
  - `acoustics: alignDelays`: a tower 40 m from the main gets 126.6 ± 0.1 ms.
  - `acoustics: the spec's late-tower note`:
    - main at z 0 and tower at z 7.2, both aimed +z at ear height, tower `delayMs` 53, listener at z 17.2;
    - `notes` contains exactly `"Delay tower arrives 22 ms late: set it to 31 ms."`;
    - after `alignDelays`, Δ is 10.0 ± 0.1 ms and there is no tower note.
  - `acoustics: early tower note`: the same layout with `delayMs` 0 gives the "before the stage" note.
  - `acoustics: image`: 0 ± 1e-9 on the centre line of a mirrored pair; < 0 for a listener 10 m left of centre.
  - `acoustics: clarity`: one source gives 100; two equal sources 60 ms apart give 50 ± 0.5.
  - `acoustics: an inaudible tower gets no note`.
  - `acoustics: festival heatmap`: at most 64 × 64 cells, every value finite.
  - `model: the festival's delay towers equal alignDelays within 0.1 ms`.
  - `model: built-ins pass sanitizeStage unchanged with the new speaker fields`.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness** (festival, `#tab-sound`).
  - `#hear` shows four band levels and "Clarity".
  - Set Delay tower L's delay to 0: a "before the stage" note appears for a pin behind it. `#align` sets it back to 97.0, and the note clears.
  - `#heat-mode` Level: `data-overlay="level"`, and the plan canvas's pixel variance is above the Off state's.
  - Drag the pin 15 m left: the image line reads "left" or "slightly left".
  - `#listener-follow`, then pick the `booth` view: `data-listener-z` changes to the booth camera's z (±1 m).
  - Mirror the sub row (it lands on itself at x 0) and flip polarity on the copy: Sub at the centre pin drops by more than 20 dB, and the subs note appears.
  - Shots in `p2-task9/`. Zero console errors.
- [ ] **Step 5: Run the four task-end gates.**
- [ ] **Step 6: Commit**: `v2.0.0 -- Show how the room sounds from any spot, and align the delay towers`.

### Task 10: End to end — perform, record, replay and edit in the capture harness

**Files:**
- Modify: `scripts/capture/harness.cjs` (the `stage` scene's `runStageScene`), `scripts/capture.mjs` (only if the scene needs a longer `settleMs`)

**Interfaces:**
- Consumes: everything above, through the Stage window's DOM ids named in Tasks 2–6.
- Drive the stage page with `stageWin.webContents.executeJavaScript`:
  - keys as `window.dispatchEvent(new KeyboardEvent('keydown'|'keyup', { code, key }))`. The windows are unfocusable, so OS input is not used.
  - clicks as `element.click()` or dispatched pointer events.
- Seek the fixture player from the main window with `fetch('https://api.spotify.com/v1/me/player/seek?position_ms=N', { method: 'PUT' })`, which the capture shim answers from `fixtures.js`'s `command()`. The app's next poll picks it up. This is the fixture, not the app seeking Spotify: no non-goal is touched.

- [ ] **Step 1: Extend the scene.** After the existing HUD, rate and Task 3 time assertions:
  1. Record:
     - open `#tab-perform` and press R: `#hrec` is shown;
     - fire `Digit1` (a tap), hold `KeyQ` for 1 s, fire `KeyA` (a shot), then press R;
     - assert `av.stage.songs.v1` holds exactly one song, and that song has one take of 5 events. Its key is the playing fixture track's id.
  2. Replay: seek the fixture to 3 s before the first event's `tMs`. Within 6 s, Heads ballyhoo's pad has class `rep` during its span, and not 1 s after it.
  3. Edit:
     - press T, click the lasers block, set `#ev-start` 2 s later, and press Enter;
     - the stored `on` moved by 2000 ± 1 ms;
     - photograph the stage window with the dock open.
  4. Modes: `#mode-handson` gives a stage canvas mean luminance under 0.02, read with `capturePage()`. Restore with `#mode-mix`.
- [ ] **Step 2: Run** `npm run capture -- --only stage --out /private/tmp/claude-501/s/811376584764/scratchpad/stage-shots/p2-task10`. Expected: every assertion passes, and it is silent (muted windows). Then `git status docs/media` shows nothing changed.
- [ ] **Step 3: Run every gate:**
  - `npm run typecheck`, `npm run check:stage`, `npm run check:notch` and `npx vite build` are clean;
  - the index chunk has no `WebGLRenderer`;
  - `npm run demos:check` reports no stale shot caused by this branch.
- [ ] **Step 4: Commit**: `v2.0.0 -- Drive perform, record, replay and edit end to end in the capture harness`.

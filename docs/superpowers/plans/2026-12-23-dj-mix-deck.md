# DJ Mix Deck Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add hand controls (Mix now, Echo, Filter, Low/Mid/High kill), a handover view, and a Camelot key wheel to the DJ view. The AI keeps doing the handover whenever the user doesn't.

**Architecture:**
- **Sound:** all of it goes inside the existing transition stage (`src/dj/seam.ts`). That stage sits downstream of every measurement tap and upstream of the limiter, meters and visuals.
- **Logic:** ownership, Mix now decisions and wheel geometry are pure, import-free modules under `src/dj/`, covered by `check:enhancer`.
- **Wiring:** a hook (`useMixControls`) connects the logic to the audio nodes. `useDjSession` uses it so the AI skips anything the user is holding.
- **UI:** three new components (`DjMixControls`, `DjHandover`, `DjKeyWheel`) in the existing DJ panel.

**Tech Stack:** TypeScript, React 19, Web Audio (BiquadFilterNode, GainNode, DelayNode), canvas 2D, Electron renderer. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-23-dj-mix-deck-design.md`. Read it first; this plan argues from it.

## Global Constraints

- **Read `origin/main`, never the local `main` checkout.** It is deliberately stale.
- **Work in your own worktree:** `.claude/worktrees/dj-mix-deck`, branch `dj-mix-deck`, created from `origin/main`.
  - Another session works in `.claude/worktrees/overnight-learner` on a stem separator. Never edit files in that worktree.
  - Never run `npm run dev`. It kills every Electron instance from this repo, including the other session's and the user's.
- **Shared files: keep edits to the listed lines only.** `src/App.tsx` (the `atWork` memo), `src/App.css` (the existing `.dj-stage` / `.dj-side` rules) and `src/components/SpotifySection.tsx` (`requestOverlayClose`, `handleDjShowing`).
  - New styles go in a new `src/components/DjMix.css` imported by the new components. App.css is shared with the other session, and a separate file keeps our hunks out of its way.
- **Import-free modules.** `src/dj/transitions.ts`, `src/dj/mixControls.ts` and `src/dj/wheel.ts` must stay import-free (`import type` is fine), or `check:enhancer` cannot compile them.
- **Version.** Use the next untagged version (`v1.5.21` unless `git tag` shows it taken). The first commit bumps `package.json`. Every commit subject is `vX.Y.Z -- Sentence in lower case after the first word` with no trailing period.
  - If the other session tags that version first, follow Task 8 step 6.
- **No Claude attribution.** No `Co-Authored-By` trailer in commits.
- **No test suite.** Verification means:
  - `npm run typecheck`
  - `npm run check:enhancer`
  - `npm run check:loudness-tap`
  - the renderer harness (scratchpad Vite + playwright-core)
  - `npm run capture` and hardware runs, **only after asking the user, because both play audio**.
- **Isolator.** Crossovers at `ISOLATOR_LOW_HZ = 250` and `ISOLATOR_HIGH_HZ = 2_500`.
  - At rest the stage is flat within ±0.1 dB from 20 Hz to 20 kHz.
  - Kill depth at band centre: low (60 Hz) and high (10 kHz) at least 40 dB, mid (790 Hz) at least 30 dB.
  - The untouched band centres stay within 1 dB.
  - Kills ramp over `KILL_RAMP_S = 0.01`.
- **Canvases:**
  - Draw only while `AtWorkSources.activeRef.current` is true, capped at 30 fps (`PLOT_FRAME_MS = 33`, as in `DjAtWork`).
  - No `shadowBlur`.
  - Under prefers-reduced-motion, data still updates but onset pulses and easing stop.
- **Colours.** AI-owned state uses `rgba(73, 214, 255, a)` (DjAtWork's `BOOST_RGBA`). Hand-owned state uses the album accent var. No beat grid anywhere: BPM is known, phase is not.
- **Comments** explain why and name the failure, as the codebase does. Constants carry units in their names. State is discriminated unions, not booleans.

## Review Focus

1. **The user skips in Spotify during a Mix now outro.** No second skip may go out, or the pick is skipped over. Pinned by `mixNowStep` returning `'abandon'` when the playing song changed (Task 3).
2. **Playback is paused during a Mix now outro.** The song comes back to rest and no skip goes out. Pinned by `mixNowStep` returning `'abandon'` when not playing (Task 3); Task 5 calls `resetSeam` on abandon.
3. **Mix now is pressed while the AI's seam is scheduled.** Before its outro is audible, the AI seam is replaced. During its outro, the skip goes out now. Pinned by `mixNowMode` (Task 3).
4. **A kill is latched, then the pointer leaves, or the overlay is closed with Esc or ✕.** Leaving does not close the overlay. Closing it releases every kill and held pad. Pinned by `overlayMayClose` (Task 3) for the first half and the hardware list in Task 8 for the second.
5. **The window is hidden or covered.** Neither canvas draws. Pinned by the harness step in Task 6 (no draw calls while `activeRef` is false).

---

### Task 1: Worktree, shared curve shapes and planned lane values

**Files:**
- Create the worktree. Copy in `docs/superpowers/specs/2026-12-23-dj-mix-deck-design.md` and `docs/superpowers/plans/2026-12-23-dj-mix-deck.md` from the main checkout.
- Modify: `package.json` (version), `src/dj/transitions.ts`, `src/dj/seam.ts` (`curve()` only)
- Test: `scripts/check-enhancer.mjs` (the Transitions section)

**Interfaces:**
- Produces, in `transitions.ts`:
  - `export type SeamLane = 'volume' | 'filter' | 'echo'`
  - `export interface LaneValues { dry: number; cutoffHz: number; send: number }`
  - `export const REST_LANES: LaneValues` (`{ dry: 1, cutoffHz: FILTER_REST_HZ, send: 0 }`)
  - `export function equalPowerAt(from: number, to: number, shape: 'out' | 'in', x: number): number`. `x` runs 0..1, clamped.
  - `export function plannedLaneValues(plan: SeamPlan, tFromSwitchS: number): LaneValues`. What `scheduleSeam` puts on each lane at that time relative to the switch, assuming the full outro fits.

- [ ] **Step 1: Set up the worktree**
  ```bash
  cd "/Users/omkar/Coding/Audio Visualizer"
  git fetch origin --tags
  git tag --sort=-v:refname | head -3
  git worktree add -b dj-mix-deck .claude/worktrees/dj-mix-deck origin/main
  cd .claude/worktrees/dj-mix-deck && npm ci
  ```
  Expected: the worktree is at `origin/main` and `npm ci` succeeds. Copy the spec and plan in, then set `"version"` in `package.json` to the next untagged version.

- [ ] **Step 2: Write the failing checks** in the Transitions block of `scripts/check-enhancer.mjs`:
  ```js
  const { equalPowerAt, plannedLaneValues, REST_LANES, FILTER_SWEPT_HZ } = transitions;
  check('curve: out starts at from and ends at to', equalPowerAt(1, 0, 'out', 0) === 1 && Math.abs(equalPowerAt(1, 0, 'out', 1)) < 1e-12);
  check('curve: equal power through the middle', Math.abs(equalPowerAt(1, 0, 'out', 0.5) - Math.SQRT1_2) < 1e-9);
  check('curve: in mirrors out', Math.abs(equalPowerAt(0, 1, 'in', 0.5) - Math.SQRT1_2) < 1e-9);
  const f = planSeam('fade', 120), fl = planSeam('filter', 120), e = planSeam('echo', 120);
  const eqL = (a, b) => Math.abs(a.dry - b.dry) < 1e-6 && Math.abs(a.cutoffHz - b.cutoffHz) < 1e-3 && Math.abs(a.send - b.send) < 1e-6;
  check('lanes: at rest before the outro', eqL(plannedLaneValues(f, -f.outroMs / 1000 - 1), REST_LANES));
  check('lanes: a fade is silent at the switch', plannedLaneValues(f, -1e-6).dry < 1e-3);
  check('lanes: a filter is fully swept at the switch', Math.abs(plannedLaneValues(fl, -1e-6).cutoffHz - FILTER_SWEPT_HZ) < 1);
  check('lanes: the filter sweep is exponential', Math.abs(plannedLaneValues(fl, -fl.outroMs / 2000).cutoffHz - Math.sqrt(FILTER_REST_HZ * FILTER_SWEPT_HZ)) < 0.5);
  check('lanes: the echo send is open a beat into the outro', Math.abs(plannedLaneValues(e, -e.outroMs / 1000 + 0.5).send - 0.8) < 1e-6);
  check('lanes: back at rest once the intro ends', eqL(plannedLaneValues(fl, fl.introMs / 1000 + 0.01), REST_LANES));
  ```

- [ ] **Step 3: Run it**
  Run: `npm run check:enhancer`. Expected: FAIL. The new names are undefined, so the destructured functions throw.

- [ ] **Step 4: Implement** `equalPowerAt`, `plannedLaneValues`, `REST_LANES` and `SeamLane` in `transitions.ts`.
  - `plannedLaneValues` mirrors `scheduleSeam` style by style: the same curve shapes, the exponential cutoff, the linear echo send that opens over one beat and closes over 30 ms after the switch, and the intro back to rest.
  - Rewrite `curve()` in `seam.ts` to sample `equalPowerAt`, keeping `CURVE_POINTS = 64`, so the scheduled and the drawn shapes come from one function.

- [ ] **Step 5: Verify**
  Run: `npm run typecheck && npm run check:enhancer && npm run check:loudness-tap`
  Expected: all pass, including the existing "echo out: every repeat lands on the outgoing beat".

- [ ] **Step 6: Commit** the docs, `package.json`, `transitions.ts`, `seam.ts` and `check-enhancer.mjs`. Subject: `vX.Y.Z -- Draw and schedule the changeover from one set of curves`.

---

### Task 2: Isolator, kills, pads and partial seams in the transition stage

**Files:**
- Modify: `src/dj/transitions.ts` (constants, `KillBand`), `src/dj/seam.ts`
- Test: `scripts/check-loudness-tap.mjs`

**Interfaces:**
- Consumes: `SeamLane` (Task 1).
- Produces, in `transitions.ts`:
  - `export type KillBand = 'low' | 'mid' | 'high'`
  - `ISOLATOR_LOW_HZ = 250`, `ISOLATOR_HIGH_HZ = 2_500`, `KILL_RAMP_S = 0.01`
  - `ECHO_PAD_SEND = 0.8`, `FILTER_PAD_SWEEP_BEATS = 2`, `FILTER_PAD_SWEEP_FALLBACK_S = 1.5`
- Produces, in `seam.ts`:
  - `TransitionNodes.kills: Record<KillBand, GainNode>`
  - `export interface SeamOptions { skip?: ReadonlySet<SeamLane>; intro?: boolean }`. `intro` defaults to `true`.
  - `scheduleSeam(n, plan, switchAt, opts?: SeamOptions): void`
  - `startIntroNow(n, plan, skip?: ReadonlySet<SeamLane>): void`
  - `resetSeam(n, rampS = 0.25, skip?: ReadonlySet<SeamLane>): void`
  - `setKill(n: TransitionNodes, band: KillBand, on: boolean): void`
  - `filterPadDown(n, bpm: number | null): void` and `filterPadUp(n, bpm: number | null): void`
  - `echoPadDown(n, bpm: number): void` and `echoPadUp(n): void`

- [ ] **Step 1: Write the failing cases** in `check-loudness-tap.mjs`.
  - Export `setKill, echoPadDown, startIntroNow` through `entry.ts` alongside the existing seam exports.
  - Render a 1 s sine at each frequency through `createTransitionStage(ctx)` into the destination. Compare the steady-state RMS of 0.5–1.0 s against the input.
  - Cases, with these exact labels:
    - `'isolator: at rest the stage is flat within 0.1 dB'` at 20, 60, 250, 790, 2500, 10000 and 20000 Hz.
    - `'kill low: 60 Hz down at least 40 dB, 790 Hz and 10 kHz within 1 dB'`
    - `'kill mid: 790 Hz down at least 30 dB, 60 Hz and 10 kHz within 1 dB'`
    - `'kill high: 10 kHz down at least 40 dB, 60 Hz and 790 Hz within 1 dB'`
    - `'a kill never reaches the measurement tap'`: give `measureAppGraph` a trailing `kill` argument that calls `setKill(transition.nodes, kill, true)` before rendering. With `'mid'` on the 1 kHz tone, the tap's LUFS is within 0.1 of the unkilled render, and the destination peak is at least 25 dB lower.
    - `'echo pad: every repeat lands on the beat'`: the existing click probe, with `echoPadDown(stage.nodes, 120)` called before rendering in place of `scheduleSeam`. An offline context's `currentTime` is 0 until it renders, so the send is open from 30 ms and stays open through the click at 1.25 s.
    - `'an outro without its intro stays down'`: `scheduleSeam(nodes, planSeam('fade', 120), 1.0, { intro: false })`. Output RMS over 1.5–2.0 s is below −60 dBFS.
    - `'a skipped filter lane is left alone'`: a 100 Hz tone, `scheduleSeam(nodes, planSeam('filter', 120), 2.0, { skip: new Set(['filter']) })`. The level just before the switch is −5.2 ± 0.5 dB, the dry curve's 0.55 alone, not high-passed away.

- [ ] **Step 2: Run it**
  Run: `npm run check:loudness-tap`. Expected: FAIL. `setKill` is not exported and the new cases are red.

- [ ] **Step 3: Implement the isolator** inside `createTransitionStage`. It goes between `input` and the `dry`/`send` split.

  This is the topology. The flatness depends on it, so build it exactly:
  ```
  input ─┬─ LP(250)·LP(250) ─ AP(2500) ─ kills.low  ─┐
         └─ HP(250)·HP(250) ─┬─ LP(2500)·LP(2500) ─ kills.mid ─┤→ isoSum → dry, send
                             └─ HP(2500)·HP(2500) ─ kills.high ┘
  ```
  - Every biquad has `Q = Math.SQRT1_2`. A pair of Butterworth stages is Linkwitz–Riley 4.
  - LR4 low-pass plus high-pass sums to a second-order all-pass with Q = 1/√2. The `allpass` biquad at 2500 Hz on the low band matches the phase the split adds to the other two. So the sum at rest is AP(250)·AP(2500): flat magnitude.
  - Add every new node to `all` so `disconnect()` still tears it down.

- [ ] **Step 4: Implement `setKill`.**
  - It ramps `kills[band].gain` to 0 or 1 over `KILL_RAMP_S` with `hold()` then `linearRampToValueAtTime`.

- [ ] **Step 5: Implement the pads.**
  - **Filter.** `filterPadDown` holds `filter.frequency` and ramps it exponentially to `FILTER_SWEPT_HZ` over `FILTER_PAD_SWEEP_BEATS × 60 / bpm` seconds, or `FILTER_PAD_SWEEP_FALLBACK_S` when the tempo is unknown. `filterPadUp` ramps back to `FILTER_REST_HZ` over the same time.
  - **Echo.** `echoPadDown` reads `bpm` once, at the press. It sets `delay.delayTime` as `scheduleSeam` does (one beat less `LOOP_LATENCY_FRAMES`), sets `feedback` to `ECHO_FEEDBACK`, and opens `send` to `ECHO_PAD_SEND` over 30 ms. `echoPadUp` closes `send` over 30 ms and leaves `feedback` as it is so the tail rings.

- [ ] **Step 6: Give `scheduleSeam`, `startIntroNow` and `resetSeam` the `skip` set.**
  - A lane in `skip` is neither held nor scheduled: `'filter'` is `filter.frequency`, and `'echo'` is `send`, `delayTime` and `feedback`. `'volume'` (`dry`) is never skipped.
  - `intro: false` schedules only the outgoing half.

- [ ] **Step 7: Verify**
  Run: `npm run typecheck && npm run check:enhancer && npm run check:loudness-tap`. Expected: all pass, new and existing.

- [ ] **Step 8: Commit.** Subject: `vX.Y.Z -- Give the transition stage kills, pads and a seam that can leave lanes alone`.

---

### Task 3: Pure mix-control logic

**Files:**
- Create: `src/dj/mixControls.ts` (import-free; `import type` from `./transitions` only)
- Modify: `scripts/check-enhancer.mjs`. Add `'src/dj/mixControls.ts'` to the tsc list, import `dj/mixControls.js`, and add a `Mix controls` section.

**Interfaces:**
- Consumes: `KillBand`, `SeamPlan`, `TransitionStyle` (types).
- Produces:
  ```ts
  export type PadLane = 'filter' | 'echo';
  export type LaneOwner = { kind: 'idle' } | { kind: 'ai' } | { kind: 'hand'; held: boolean };
  export type SeamPhase = { kind: 'none' } | { kind: 'scheduled' } | { kind: 'intro'; endsAt: number };
  export interface MixState { lanes: Record<PadLane, LaneOwner>; kills: Record<KillBand, boolean>; seam: SeamPhase }
  export type MixEvent =
    | { kind: 'aiScheduled'; lanes: readonly PadLane[] }
    | { kind: 'aiCancelled' }
    | { kind: 'introStarted'; endsAt: number }   // AudioContext seconds
    | { kind: 'tick'; now: number }
    | { kind: 'padDown'; lane: PadLane }
    | { kind: 'padUp'; lane: PadLane }
    | { kind: 'toggleKill'; band: KillBand }
    | { kind: 'songChanged' }
    | { kind: 'releaseAll' };
  export const INITIAL_MIX: MixState;
  export function mixReduce(s: MixState, e: MixEvent): MixState;
  export function handLanes(s: MixState): ReadonlySet<PadLane>;
  export function anyLatched(s: MixState): boolean;
  export function lanesForStyle(style: TransitionStyle): readonly PadLane[];
  export interface MixNowFacts { hasStage: boolean; playing: boolean; hasPick: boolean; learnerBusy: boolean; queuedByHand: boolean; queueing: boolean; mixing: boolean; switchInMs: number }
  export function mixNowBlock(f: MixNowFacts): string | null;
  export function mixNowMode(f: { aiSwitchAtS: number | null; aiOutroS: number; nowS: number }): 'fresh' | 'replaceScheduled' | 'skipNow';
  export function mixNowSchedule(nowS: number, plan: SeamPlan, skipLatencyMs: number): { outroEndS: number; sendNextAtS: number };
  export function mixNowStep(f: { forTrackId: string; playingId: string | null; playing: boolean }): 'sendNext' | 'abandon';
  export function overlayMayClose(f: { autoOn: boolean; djShowing: boolean; stage: boolean; latched: boolean }): boolean;
  ```

- [ ] **Step 1: Write the failing checks.** One `check` per line, with these labels and assertions:
  - `'mix: the AI takes idle lanes'`: `aiScheduled(['filter'])` from `INITIAL_MIX` makes filter `ai`.
  - `'mix: the AI never takes a held lane'`: `padDown('filter')`, then `aiScheduled(['filter'])`, leaves filter `hand` with `held: true`, and `handLanes` has `'filter'`.
  - `'mix: grabbing an AI lane makes it yours'`: `aiScheduled(['echo'])`, then `padDown('echo')`, gives `hand` with `held: true`.
  - `'mix: released mid-handover it stays yours'`: then `padUp('echo')` gives `hand` with `held: false`, still in `handLanes`.
  - `'mix: released with no handover it goes idle'`: `padDown` then `padUp` from initial gives `idle`.
  - `'mix: the end of the intro hands everything back'`: `introStarted(10)`, then `tick(10.01)`, turns `ai` and `hand` with `held: false` into `idle`, and `seam` into `none`. A `hand` with `held: true` stays.
  - `'mix: a cancelled handover hands back too'`: `aiCancelled` does the same.
  - `'mix: kills latch'`: `toggleKill('low')` sets it, and a second toggle clears it.
  - `'mix: a song change clears every kill'`.
  - `'mix: releaseAll clears kills and hand lanes'`.
  - `'mix: anyLatched sees kills and held pads, not released ones'`.
  - `'mix: lanes per style'`: fade gives `[]`, filter gives `['filter']`, echo gives `['echo']`.
  - `'mix now: block reasons in order'`. `mixNowBlock` returns these strings exactly, checked in this order:
    1. `'Live audio is off'`
    2. `'Nothing playing'`
    3. `'No pick yet'`
    4. `'Paused while Learn playlists runs'`
    5. `'Songs you queued play first'`
    6. `'Queueing the pick…'`
    7. `'Already mixing'`
    8. `'Too close to the end'` when `switchInMs < 300`

    Otherwise it returns `null`.
  - `'mix now: nothing scheduled is fresh'`, `'mix now: an AI seam not yet audible is replaced'` (`nowS < aiSwitchAtS − aiOutroS`), and `'mix now: an AI outro already running skips now'`.
  - `'mix now: with no measured latency the skip goes at the end of the outro'`: `mixNowSchedule(5, planSeam('fade',120), 0)` gives `{ outroEndS: 12, sendNextAtS: 12 }`.
  - `'mix now: a latency longer than the outro sends now'`: with latency 20 000, `sendNextAtS` is 5.
  - `'mix now: a skip made elsewhere abandons ours'`: a different `playingId` gives `'abandon'`.
  - `'mix now: a pause abandons ours'`: `playing: false` gives `'abandon'`.
  - Otherwise `'sendNext'`.
  - `'overlay: today's rules are kept'`: `overlayMayClose` is false when `autoOn && djShowing`, false when `stage`, and true otherwise with nothing latched.
  - `'overlay: a latched control keeps it open'`: false when `latched`, whatever else is true.

- [ ] **Step 2: Run it.** `npm run check:enhancer`. Expected: FAIL; the tsc input is missing.

- [ ] **Step 3: Implement `src/dj/mixControls.ts`** to the interfaces and checks above. Each block-reason string gets a one-line why comment.

- [ ] **Step 4: Verify.** `npm run typecheck && npm run check:enhancer`. Expected: pass.

- [ ] **Step 5: Commit.** Subject: `vX.Y.Z -- Decide who owns each mix control, and when Mix now may go`.

---

### Task 4: `useMixControls`, wired into the session and the overlay

**Files:**
- Create: `src/dj/useMixControls.ts`
- Modify: `src/dj/useDjSession.ts` (seam scheduling sites, `cancelSeam`, the "new song arrived" effect, the returned `DjSession`) and `src/components/SpotifySection.tsx` (`requestOverlayClose`, `handleDjShowing`, the `overlayOpen` effect)

**Interfaces:**
- Consumes: Task 2's seam functions and Task 3's reducer.
- Produces:
  ```ts
  export interface MixControls {
    state: MixState;
    echoReady: boolean;                      // tempo measured
    padDown(lane: PadLane): void;
    padUp(lane: PadLane): void;
    toggleKill(band: KillBand): void;
    releaseAll(): void;
    dispatch(e: MixEvent): void;             // for useDjSession's seam events
    handLanesRef: { current: ReadonlySet<PadLane> };
  }
  export function useMixControls(o: {
    transitionRef: { current: TransitionNodes | null };
    bpm: number | null;
    currentlyPlayingId: string | null;
  }): MixControls;
  ```
  - `DjSession` gains `mix: MixControls`.

- [ ] **Step 1: Implement `useMixControls`.**
  - Hold state with `useReducer(mixReduce, INITIAL_MIX)` and mirror `handLanes(state)` into `handLanesRef` on every change.
  - Pads and kills call the Task 2 audio functions on `transitionRef.current`, then dispatch. With no stage they do nothing.
  - `echoPadDown` is only called when `bpm` is known.
  - A change of `currentlyPlayingId` dispatches `songChanged` and calls `setKill(n, band, false)` for all three bands.
  - While `state.seam.kind === 'intro'`, a 250 ms interval dispatches `tick` with `ctx.currentTime`.
  - Unmount runs `releaseAll`, which releases the audio (`setKill` off, `filterPadUp`, `echoPadUp`) and dispatches `releaseAll`.

- [ ] **Step 2: Wire it into `useDjSession`.**
  - Call `useMixControls` with `transitionRef`, `from?.bpm ?? null` and `currentlyPlayingId`.
  - In `seamTick`, pass `{ skip: mix.handLanesRef.current }` to `scheduleSeam`. Then dispatch `aiScheduled` with `lanesForStyle(plan.style)`, and `introStarted` with `endsAt = switchAt + plan.introMs / 1000`.
  - `cancelSeam` dispatches `aiCancelled` and passes `handLanesRef.current` to `resetSeam`.
  - The "new song arrived" effect passes the skip set to `startIntroNow` and dispatches `introStarted` with `endsAt = now + plan.introMs / 1000`.
  - Return `mix` on the session.

- [ ] **Step 3: Wire the overlay.**
  - In `SpotifySection`, keep `const mixLatchedRef = useRef(false)` set to `anyLatched(djSession.mix.state)` each render.
  - Replace the two early returns in `requestOverlayClose` with one call to `overlayMayClose({ autoOn, djShowing, stage, latched })`, reading the existing refs. Keep their comments, and add the why for `latched`: a latched kill on a hidden panel is a band missing with nothing to say why.
  - `handleDjShowing(false)` and the `!overlayOpen` effect call `djSession.mix.releaseAll()`.

- [ ] **Step 4: Verify.** `npm run typecheck && npm run check:enhancer && npm run check:loudness-tap`. Expected: pass. The `overlayMayClose` checks from Task 3 cover the keep-open rule. Esc releasing everything is on the Task 8 hardware list.

- [ ] **Step 5: Commit.** Subject: `vX.Y.Z -- Let a held control keep the AI's hands off it, and keep the panel open while one is latched`.

---

### Task 5: Mix now

**Files:**
- Modify: `src/dj/useDjSession.ts`, `src/dj/transitions.ts` (one constant)

**Interfaces:**
- Consumes: `mixNowBlock`, `mixNowMode`, `mixNowSchedule`, `mixNowStep` (Task 3); `scheduleSeam(..., { intro: false, skip })`, `startIntroNow`, `resetSeam` (Task 2); `addToQueue` and `next` from `src/spotify/api` (import `next as spotifyNext`, since `next` is a common local name in this file's neighbours); `untilQueued`, `markHandedOff`, `clearPendingPick`, `wasHandedOff` from `src/state/appNext`; `upNextCount` and `waitingCount`.
- Produces:
  - In `transitions.ts`: `export const SPOTIFY_SKIP_LATENCY_MS = 0`. Its comment says it is unmeasured, describes how to measure it (spec §1), and says 0 is safe because the intro waits for the skip's success.
  - In `useDjSession.ts`:
    - `const SKIP_TIMEOUT_MS = 5_000`
    - `const SKIP_GRACE_MS = 4_000`
    - `Seam` gains `origin: 'auto' | 'hand'` and `introStarted: boolean`
    - `DjSession` gains:
      ```ts
      mixNow: (pick: DjPick) => Promise<void>;
      mixNowState: { kind: 'idle' } | { kind: 'queueing' } | { kind: 'mixing'; outroEndS: number } | { kind: 'error'; message: string };
      mixNowBlocked: string | null;   // mixNowBlock(...) for the current facts
      seamInfoRef: { current: { plan: SeamPlan | null; switchAt: number | null } | null };
      ```

- [ ] **Step 1: Implement `mixNowBlocked`.**
  - Derive it from the current facts with `queuedByHand = upNextCount() > 0 || waitingCount() > 0 || (wasHandedOff(trackId) && !alreadyQueued)`.
  - `alreadyQueued` means Auto DJ is on, its status is `queued`, and its pick is this pick.

- [ ] **Step 2: Implement `mixNow(pick)`.** It returns immediately if `mixNowBlocked`. Then:
  1. **Queue.** Unless `alreadyQueued`:
     - set `mixNowState` to `queueing`
     - `await withTimeout(addToQueue(pick.track.uri), QUEUE_TIMEOUT_MS)`
     - `markHandedOff(trackId)`, then `clearPendingPick(trackId)`
     - set the plan status to `queued` (Auto on) or mark `queued[track.id] = 'done'` (Auto off)
     - `await untilQueued(pick.track.id)`

     A failure sets `mixNowState` to `error` with the same 404 wording as `queueNow`, and nothing else happens. If the playing song changed while waiting, return to `idle`.
  2. **Choose the mode** with `mixNowMode`. `replaceScheduled` calls `cancelSeam()` first. `skipNow` jumps to step 4.
  3. **Start the outro.** Take the style from `styleFor(pick, transitionChoiceRef.current)`; a `null` style jumps to step 4. Otherwise:
     - `scheduleSeam(nodes, plan, outroEndS, { intro: false, skip })` using `mixNowSchedule`
     - store the seam with `origin: 'hand'`, `introStarted: false`, `switchAt: outroEndS`
     - set `mixNowState` to `mixing`
     - set a timer for `sendNextAtS`
     - play the seam's prepared speech only if it fits before `outroEndS`, as `seamTick` does; otherwise only `setSpoken`
  4. **Skip.** When the timer fires (or now, from step 2 or 3), apply `mixNowStep`.
     - `'abandon'`: call `resetSeam(nodes, 0.25, skip)` unless the song already changed, dispatch `aiCancelled`, and go to `idle`.
     - Otherwise `await withTimeout(spotifyNext(), SKIP_TIMEOUT_MS)`. On success, `startIntroNow(nodes, plan, skip)`, set `introStarted: true`, and dispatch `introStarted`.
     - On failure, `resetSeam`, then an `error` reading `"Spotify didn't skip"`.
     - After a successful skip, a `SKIP_GRACE_MS` timer checks the song changed. If not, set `error` to `"Spotify hasn't moved on yet"`; the sound is already back.
  5. **Clean up.** Cancel the pending timer when the song changes, the session unmounts, or `cancelSeam` runs.

- [ ] **Step 3: Keep the auto path off hand seams.**
  - `seamTick` returns early when `seam.origin === 'hand'`, so the drift check never cancels a Mix now.
  - The "new song arrived" effect skips `startIntroNow` when `seam.introStarted` is true.

- [ ] **Step 4: Expose the seam** through `seamInfoRef`, updated wherever `seamRef` is written.

- [ ] **Step 5: Verify.** `npm run typecheck && npm run check:enhancer && npm run check:loudness-tap`. Expected: pass. Behaviour is verified on hardware in Task 8.

- [ ] **Step 6: Commit.** Subject: `vX.Y.Z -- Mix now: start the handover on a press, and bring the next song in when Spotify confirms`.

---

### Task 6: Control row and handover view

**Files:**
- Create: `src/components/DjMixControls.tsx`, `src/components/DjHandover.tsx`, `src/components/DjMix.css`
- Modify:
  - `src/components/DjAtWork.tsx`: add `loudnessTapRef: { current: LoudnessTap | null }` and `onsetTapRef: { current: OnsetTap | null }` to `AtWorkSources`
  - `src/App.tsx`: the `atWork` memo only
  - `src/components/DjPanel.tsx`: replace the `.dj-handover` div and add the control row as the last child of `section.dj-stage`
  - `src/App.css`: the `.dj-stage` grid columns only

**Interfaces:**
- Consumes: `session.mix`, `session.mixNow`, `session.mixNowState`, `session.mixNowBlocked`, `session.seamInfoRef`; `plannedLaneValues`, `REST_LANES`, `switchInMs`.
- Produces:
  ```ts
  export function DjMixControls(p: { mix: MixControls; onMixNow: () => void; mixNowBlocked: string | null; mixNowState: DjSession['mixNowState']; sources: AtWorkSources }): JSX.Element;
  export function DjHandover(p: { sources: AtWorkSources; seamInfoRef: DjSession['seamInfoRef']; progressMs: number; durationMs: number; playing: boolean; trackId: string | null; incoming: DjPick | null; bpm: number | null; score: number | null }): JSX.Element;
  ```

- [ ] **Step 1: Build `DjMixControls`.** Six buttons: Mix now, Echo, Filter, Low, Mid, High.
  - **Echo and Filter:**
    - `onPointerDown` calls `padDown` and `setPointerCapture`.
    - `onPointerUp`, `onPointerCancel` and `onLostPointerCapture` call `padUp`.
    - Space or Enter held on the focused button does the same.
  - **Kills** use `aria-pressed` and `toggleKill`.
  - **Mix now** is disabled with `title={mixNowBlocked}`. It reads "Queueing…" while queueing and shows `mixNowState.message` under the row on error.
  - **Echo** is disabled with the title "Tempo not measured yet" when `!mix.echoReady`.
  - **Lighting.** A 100 ms poll, gated on `activeRef`, reads `filter.frequency.value > FILTER_REST_HZ * 1.2` and `send.gain.value > 0.01`. It writes `data-active` and `data-owner` (`ai` / `hand` / `idle`, from `mix.state.lanes`). CSS colours `ai` cyan and `hand` the accent.
  - **Size.** The row is at most 44 px tall.

- [ ] **Step 2: Build `DjHandover`** as a canvas following spec §3.
  - **Time window.** 20 s past and 25 s future, with "now" at 44% of the width.
  - **Outgoing song.** Its history samples `loudnessTapRef.current.meter.shortTermLufs()` every 100 ms into a 200-point ring, reset when `trackId` changes.
  - **Lanes:**
    - The past comes from sampled `dry.gain.value`, `filter.frequency.value`, `send.gain.value`, and `echoTap` RMS plus `compensationDbRef`.
    - The future comes from `plannedLaneValues(plan, t − switchAt)` when `seamInfoRef` has a `switchAt`, else `REST_LANES`.
  - **Switch.** A line at `switchInMs(progressMs, durationMs)`; when it is beyond the window, a right-edge label `switch in m:ss`.
  - **Incoming song.** Key chip, BPM and LUFS level line drawn hollow when null, plus a 10-bar `shape10` silhouette.
  - **Scale bar.** "8 beats" only when `bpm` is known.
  - **Fit score** in the top corner (what `.dj-handover-score` showed).
  - **No pick.** The outgoing trace plus "No pick yet".
  - **Frame cap and gating.** 33 ms frame cap, nothing drawn while `activeRef` is false, and a 250 ms idle recheck as `DjAtWork` does.

- [ ] **Step 3: Wire `App.tsx`.** Add `loudnessTapRef` and `onsetTapRef` to the `atWork` memo (two lines).
  - These refs already exist there; see the `useAudioEngine` destructure around line 211 on `origin/main`.

- [ ] **Step 4: Lay it out.**
  - In App.css, change `.dj-stage` to `grid-template-columns: minmax(0, 0.8fr) minmax(320px, 1.4fr) minmax(0, 0.8fr)`.
  - In `DjMix.css`, the control row spans `grid-column: 1 / -1`.
  - Add `@container (max-width: 760px)` rules so the handover view takes a full-width row of its own.

- [ ] **Step 5: Harness check (Review Focus 5).** Mount `DjHandover` with stub sources and wrap `CanvasRenderingContext2D.prototype.fill`/`stroke` with a counter.
  - With `activeRef.current = false`, the count stays 0 over 500 ms.
  - Set it true and the count rises.

- [ ] **Step 6: Verify.** `npm run typecheck`, plus the harness screenshots of `DjMixControls` (idle, AI-owned filter, hand-owned echo, kill latched, Mix now blocked) and `DjHandover` (no pick, scheduled fade, switch beyond the window). Look at every screenshot.

- [ ] **Step 7: Commit.** Subject: `vX.Y.Z -- Put the handover on a timeline between the decks, with the controls under it`.

---

### Task 7: Key wheel

**Files:**
- Create: `src/dj/wheel.ts` (import-free), `src/components/DjKeyWheel.tsx`
- Modify:
  - `scripts/check-enhancer.mjs`: tsc list and a `Key wheel` section
  - `src/components/DjPanel.tsx`: extract the row's Pick handler into `choosePick(pick: DjPick)`, add the `hoveredId` state, and wrap the side list in `.dj-side-body`
  - `src/components/DjMix.css`

**Interfaces:**
- Produces, in `wheel.ts`:
  ```ts
  export interface WheelPos { num: number; letter: 'A' | 'B' }        // num 1..12
  export function parseCamelot(c: string): WheelPos | null;
  export function wheelAngleRad(num: number): number;                 // 12 at the top, clockwise
  export function wheelPath(from: WheelPos, to: WheelPos): WheelPos[]; // shortest way round the numbers, ties clockwise, letter change last
  ```
- Produces, in `DjKeyWheel.tsx`:
  ```ts
  export function DjKeyWheel(p: { nowKey: number | null; pick: DjPick | null; runners: DjPick[]; hoveredId: string | null; onHover: (id: string | null) => void; onChoose: (pick: DjPick) => void; canChoose: boolean; sources: AtWorkSources }): JSX.Element;
  ```

- [ ] **Step 1: Write the failing checks:**
  - `'wheel: parses 11A'` gives `{ num: 11, letter: 'A' }`, and `'wheel: rejects 13A'` gives `null`.
  - `'wheel: 12 is at the top'` gives `wheelAngleRad(12) === -Math.PI / 2`.
  - `'wheel: one step clockwise'`: 11A→12A gives `[11A, 12A]`.
  - `'wheel: wraps past 12'`: 12A→1A gives `[12A, 1A]`.
  - `'wheel: the relative key is one letter change'`: 8A→8B gives `[8A, 8B]`.
  - `'wheel: a tie goes clockwise'`: 3A→9A passes through 4A…8A.
  - `'wheel: steps then the letter'`: 11A→1B gives `[11A, 12A, 1A, 1B]`.

- [ ] **Step 2: Run it.** `npm run check:enhancer`. Expected: FAIL.

- [ ] **Step 3: Implement `wheel.ts`.**

- [ ] **Step 4: Build `DjKeyWheel`** as a canvas following spec §4.
  - **Rings.** Inner A, outer B. Same / relative / neighbour positions are shaded around the playing key, using `wheelStepsBetween` and the mode.
  - **The pick.** Highlighted, with the path from `wheelPath` drawn between it and the playing key.
  - **Runners-up.** Dots in the rung colours of their relation, stacked with a count when several share a key, and a caption counting the unmeasured ones.
  - **Pulse.** The playing key pulses from `onsetTapRef.current.envelope()`, not from a BPM clock, and stops under reduced motion.
  - **Hover and click.** Hit-testing dots calls `onHover`. A click calls `onChoose` only when `canChoose`.
  - **Size and drawing rules.** Diameter is the box height, minimum 120 px. The same frame cap and `activeRef` gating as Task 6.

- [ ] **Step 5: Wire `DjPanel`.**
  - `choosePick` keeps exactly the logic the row's Pick button has today.
  - `canChoose` matches the row button's enabled state.
  - Rows get `data-hover` when `hoveredId` matches.

- [ ] **Step 6: Verify.** `npm run typecheck && npm run check:enhancer`, plus harness screenshots of the wheel: no key, a pick one step round, a relative-key pick, stacked runners, a hovered row. Look at each.

- [ ] **Step 7: Commit.** Subject: `vX.Y.Z -- Show the pick and the runners-up on the Camelot wheel`.

---

### Task 8: Fit, hardware, changelog, ship

**Files:**
- Modify: `CHANGELOG.md`, plus layout fixes found here (`DjMix.css`, or the `.dj-stage` rule only)

- [ ] **Step 1: Check the layout fits. Ask the user first: it plays audio.**
  ```bash
  npm run capture -- --only dj-stage --out <scratchpad>/dj-capture
  ```
  Run it at 1600×1000 and at 1050×982 (the capture scene's viewport setting). Expected: the full-window DJ view does not scroll at either size, the AI plot is still visible, and its meters are on screen. Look at both images.

- [ ] **Step 2: Measure on hardware, with the user. It plays audio.**
  - Measure `SPOTIFY_SKIP_LATENCY_MS` (n ≥ 10, median and spread) and write it into the constant's comment. Leave it 0 if the user does not want to do this now; the spec says it is not a blocker.
  - Then walk through:
    - Mix now in each style
    - Echo and Filter held, and released
    - each kill
    - an AI handover with Filter grabbed during it
    - Review Focus 1 (skip in Spotify mid-outro)
    - Review Focus 2 (pause mid-outro)
    - Review Focus 4 (Esc with a kill latched)
    - a failed skip (network off): the song comes back

- [ ] **Step 3: Changelog.** Add `## X.Y.Z (prompt)` with notes for users, most important first.
  - Run `node scripts/release-notes.mjs --check`. Expected: pass.

- [ ] **Step 4: Run every check.** `npm run typecheck && npm run check:enhancer && npm run check:loudness-tap`. Expected: all pass.

- [ ] **Step 5: Commit.** Subject: `vX.Y.Z -- Note what X.Y.Z changes`. Follow the history's style for carrying earlier notes forward.

- [ ] **Step 6: Push without stepping on the other session.**
  1. `git fetch origin --tags`
  2. `git tag --sort=-v:refname | head -3`
  3. `git log --oneline HEAD..origin/main`

  - **If `origin/main` moved:** `git rebase origin/main`. On a conflict in `package.json` or `CHANGELOG.md`, keep theirs and re-apply ours on top.
  - **If our version is already tagged:** bump to the next one in `package.json` and the CHANGELOG heading, then rewrite our subjects:
    ```bash
    git filter-branch -f --msg-filter 'sed "s/^vOLD --/vNEW --/"' origin/main..HEAD
    ```
  - Re-run Step 4, then push:
    ```bash
    git push origin dj-mix-deck:main
    ```
  - **Do not tag.** Tagging releases the build. Ask the user first, and check that no other release run is in progress (`gh run list --workflow release.yml --limit 3`).

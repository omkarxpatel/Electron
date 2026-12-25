# VJ stage: design

Status: Phase 1 planned (2026-12-25). Later phases are only outlined here.

## Why

Omkar wants to DJ a real set in two or three years with this app doing everything:
the mix, the audio, and every visual generated live, lasers included. He has no
lighting or laser hardware yet, so the first need is to **see the show from the
crowd in software**: a 3D stage, stage designs he can build and keep, and visuals
that follow the music.

The look and the workflow were agreed on a mockup, the "Virtual laser stage"
artifact. A copy lives next to this file, `2026-12-25-vj-stage-mockup.html`, and
it is the reference for every phase: the scene, the fixture maths, the auto cue
rules, the plan view and the copy. Its `Saving` section uses the artifact runtime
(`window.claude`) and does not apply to the app.

The whole feature is **v2.0.0**. It is built in phases, and each phase must be
usable on its own.

## Roadmap

1. **Stage window, live** (this design, Phase 1). A separate window with the 3D
   stage, the stage builder and presets, and a show that follows whatever is
   playing right now.
2. **Song map.** Learn each track's beat grid and sections from the captured audio
   as it plays, and keep them in track memory. Spotify's audio-analysis API is
   gone (withdrawn Nov 2024), so the map has to come from our own capture.
3. **Cue timeline and song memory.** Auto cues from the song map, tuned per song
   and remembered, synced to the heard playback position. The timeline from the
   mockup, in the stage window.
4. **Set lists.** Plan sets, preview a set at speed, and cue across the DJ mix
   deck's transitions.
5. **Output.** Full screen on a second display or projector, and screen content as
   its own outputs. Then hardware: DMX over Art-Net or sACN, and ILDA lasers,
   behind safety interlocks.
6. **v2.0.0.** A launcher card in the spaces redesign, docs, demo media, release.

## Phase 1 goals

- Window › Stage opens one Stage window. Opening it again focuses it.
- The window shows the mockup's 3D stage from the crowd, from six camera views, in
  any of the four built-in stages (festival main stage, club box, warehouse in the
  round, laser hall).
- A side panel builds stages exactly as the mockup's "Build the stage" tab does:
  plan view, add equipment, item list, per-item settings, mirror, duplicate,
  delete, undo, room size, built-in presets, and your own saved stages.
- The show follows the music playing in the app: lights, lasers, screens, strobes
  and effects move on the beat, and their looks change with the energy of the
  song (intro, groove, build, drop, breakdown) using the mockup's auto rules.
- Toggles as in the mockup: Freeze movement, Blinder, Blackout (hold), Safety
  zone, Haze, Full-speed strobes.
- Output mode: the window goes full screen with no panel, for a projector or a
  second display. Esc leaves it.

## Non-goals for Phase 1

- No timeline, set lists, song memory or tuned cues (Phases 3 and 4).
- No song map: live sections are guessed from energy and will sometimes be wrong.
- No hardware output.
- No launcher card: the spaces redesign is being built in another session and
  the VJ card belongs to v2.0.0.
- No covered-window detection for the Stage window (see D9).

## Anti-goals

- The main window must not get slower or less stable. The audio graph, the
  visualizers and the UI keep their frame budget whether the Stage window is open
  or not.
- No unsafe flashing by default (D8).
- A release cut from `main` before v2.0.0 must not change anything a user can see
  (D7).

## Approaches considered for where the stage lives

- **A. A separate window (picked).** The real use is a show: the stage goes on a
  projector or LED wall while the DJ works on the laptop. Every VJ tool works this
  way, with an output window. A separate renderer process also keeps three.js and
  its GPU load away from the renderer that owns the audio graph and the
  visualizers. And it does not collide with the spaces redesign under way in the
  main window. Costs: a second renderer process (about 150 MB), a feed of audio
  features between windows, and presence handling for a second window.
- **B. A space inside the main window.** Simplest wiring, since the analysers are
  in the same page. But it cannot go to a second display while the laptop shows
  the mixer, three.js would share a main thread with the audio UI, and it would
  land in the middle of the spaces rewrite. Rejected.
- **C. Both: a space for building and a window for output.** Two surfaces to keep
  in sync for no gain in Phase 1. A later phase can add a small builder space if
  wanted.

## Decisions

**D1. Separate window.** `electron/stageWindow.ts` owns one `BrowserWindow`
loading `stage.html`, a third Vite entry like `notch.html`. It has normal chrome,
a minimum size of 960×600, and its bounds are remembered in
`<userData>/stage-window.json`.

**D2. The feed is a MessagePort pair.** Main creates a `MessageChannelMain`
whenever both windows have finished loading, and again after either reloads. It
posts one port to each window. The preload relays the transferred port into the
page with `window.postMessage`, because a port cannot cross `contextBridge`. The
main window publishes only while it holds a port, so a closed Stage window costs
nothing. When the Stage window closes, main sends `stage:closed` to the main
window so its publisher drops the port at once, without waiting for a close event.

**D3. The main window must keep feeding when it is minimized or hidden.**
Chromium throttles timers in a hidden page to 1 Hz, which would freeze a stage on
a projector the moment the laptop window is minimized. While the Stage window is
open, main turns background throttling off on the main window, and restores it on
close. The Learn run's keep-awake hold already toggles the same flag, so both go
through one rule: throttling is off if either holds it.

**D4. Show logic is pure and checked.** Features, beat clock, live sections, the
director that turns sections into looks, the strobe cap, palettes and the stage
model are import-free modules under `src/stage/`, compiled standalone by
`npm run check:stage` and run under plain node, the same way `check:enhancer`
works. Only `import type` is allowed in them.

**D5. three.js from npm**, version 0.188, imported only by the stage entry so the
main bundle does not grow. Colour management is turned off, with linear output,
to match the mockup's r128 look:
`THREE.ColorManagement.enabled = false` and
`renderer.outputColorSpace = THREE.LinearSRGBColorSpace`.

**D6. Persistence** is the Stage window's `localStorage`, key `av.stage.v1`. It is
the same origin as the main window. Built-in stages live in code and are never
stored. Anything read back goes through `sanitizeStore`, so a bad value never
crashes the window.

**D7. Dev-only until v2.0.0.** Window › Stage (⌘⇧L) appears only when
`!isPackagedBuild()`. A release from `main` before v2 then changes nothing
visible. v2.0.0 removes the gate.

**D8. Strobe safety.** Strobes and blinders flash at most **3 times per second**,
the WCAG 2.3.1 general flash threshold, unless Full-speed strobes is on. The cap
lives in the pure director, and `check:stage` asserts it. Full-speed strobes is
off by default and is not persisted, so it is off at every launch.

**D9. Presence.** The Stage window draws only while `document.visibilityState`
is `visible`, capped at 60 fps. A covered Stage window still draws: the same
occlusion blindness described in CLAUDE.md, with no helper yet. This is accepted
for Phase 1 because the window is opened on purpose, for a show.

**D10. Hardware-ready: one fixture frame, many outputs.** Omkar asked, while
Phase 1 was being built, that hardware can be connected later with additions
rather than rewrites. So the show is computed once, per frame, into a
**`FixtureFrame`**, a plain data snapshot of what every fixture should be doing.
The 3D preview draws only from that frame. It never reads lanes, cues or
features for anything a real fixture would do. A DMX or laser output added later
is one more consumer of the same frame, through the same `ShowOutput` interface
the preview uses. The frame's units are what hardware speaks:

| Fixture | State per unit |
|---|---|
| Laser | a list of beams: `pan` and `tilt` in degrees in the fixture's own frame, linear RGB from 0 to 1, `dimmer` from 0 to 1 |
| Moving heads | `pan`, `tilt`, `zoom` in degrees, RGB, `dimmer` |
| Light tubes | RGB per pixel, 16 pixels per tube |
| Strobes and blinders | `dimmer`, RGB |
| CO2, flames, sparks | `firing` (a request, not a command) and the seconds since the last fire began |
| Screens | content id, `dimmer`, palette, edge colour |

The rules that make this hold:
- **Item ids are stable.** They are kept with the stage and never re-issued
  except to fix duplicates. A hardware patch maps an item id to DMX addresses.
- **Geometry is pure too.** Where a beam starts and points in the room, and
  whether it dips below 3 m over a crowd area, live in the same import-free
  module. A laser output can blank audience-scanning beams with the same maths
  the Safety zone toggle draws.
- **Effects are requests.** `firing` is what the show wants. A hardware phase must
  add an arming step and interlocks before any real CO2, flame or spark machine
  acts on it. The preview needs neither.
- **The strobe cap (D8) is asserted on the fixture frame itself**, the thing
  hardware would receive, not only on the cue maths.

## How the live show works

**Features**, in the main window, from the visual analysers (`visualAnalyserL/R`).
Those are compensated for the Mac's volume and sit on a leaf off the sound path,
so the stage sees the music at its real level. Each frame gives five values from
0 to 1:

| Feature | Source |
|---|---|
| `kick` | positive spectral flux in 40–120 Hz |
| `bass` | level in 40–250 Hz |
| `hats` | positive spectral flux in 6–16 kHz |
| `vocals` | level in 300 Hz–3 kHz |
| `level` | level over 40 Hz–16 kHz |

Each is scaled by an adaptive peak: instant attack, release halving every 4 s.
A gate at -70 dBFS keeps silence at 0 rather than amplifying the noise floor.

**Tempo**: `estimateTempo(onsetTap.envelope(), onsetTap.envelopeHz)` at 2 Hz in the
main window. This is the calibrated estimator `useAiEnhancer` already uses, run
here too so the stage works with AI Enhance off.

**Beat clock**, in the Stage window: a phase-locked loop. The predicted beat is
nudged toward kick onsets that land within ±25% of a beat of it, by 15% of the
error each time. Until it is locked (at least 4 matched onsets in the last 8 beats), an onset outside the window re-phases the clock by its full error, once. This is acquisition: a clock that starts a third of a beat off would otherwise never see an onset inside its window. With no onsets it freewheels at the last tempo. It never runs
backwards, and the beat count only increases. A bar is 4 beats. The true downbeat
is unknown in Phase 1, so bars count from the lock.

**Live sections**: two moving averages of `level` and `bass`, short (2 s) and long
(16 s), plus whether kicks are present. The first 8 bars after music starts are
`intro`. After that:
- `break`: no kick for 2 bars and short energy under the long average;
- `build`: rising short energy, hats up, bass down;
- `drop`: kick and bass back with short energy above 1.15× the long average,
  after a `build` or `break`;
- `groove` otherwise.

Changes happen only on a bar boundary, and each section lasts at least 4 bars,
except a `drop` arriving from a `build` or `break`.

**Director**: section and beat give each lane a look (level, pattern, palette
slot, content), using the mockup's auto rules (`autoCues`, mockup lines 592–641).
Effects:
- CO2 fires once when a drop starts, at most once per 32 beats.
- Flames fire every bar for the first 8 bars of the first drop of a track.
- Sparks fire for the first 8 bars of later drops.
- Blackout overrides everything, and Blinder overrides everything but Blackout.

**Fixtures**: lanes, features, beat and palette go through `computeFixtures` into
the `FixtureFrame` (D10). The fixture behaviour is the mockup's: patterns, colour
modes, drivers and movement, mockup L942–L1099, minus the drawing.

**Palette**: from the live key when AI Enhance reports one (the mockup's Camelot
mapping, `keyInfo` and `songPal`). Otherwise from the album palette the main
window already derives. Otherwise the stage's own palette.

**No music**: when no frame has arrived for 1 s, or `level` has been under 0.02
for 2 s, the lights fade to an idle look: a slow sweep at 15% with no strobes and
no effects. The HUD then says "Waiting for music. Play something in Audio
Visualizer."

## Verification

- `npm run typecheck`.
- `npm run check:stage`. It covers the pure modules, and runs `stageWindow.ts`
  against a stubbed electron, as `check:notch` does: single window, ports
  relinked after either reload, the throttling rule, and `stage:closed`.
- A browser harness in the scratchpad (the recipe in memory,
  `browser-harness-testing`). It renders each built-in stage from each view,
  drives the builder, and has no console errors.
- End to end in the capture harness: the real App publishing into the real Stage
  window, muted and off screen. Run it with the capture recipe, never with
  `npm run dev`, which kills running instances.
- Nothing here is audible, so no check needs the room quiet.

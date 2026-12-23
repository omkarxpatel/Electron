# DJ mix deck: key wheel, handover view, and hand controls

Date: 2026-12-23. Target release: the next unreleased version (v1.5.21 at the
time of writing; check `git tag` before using it). Update class: `prompt`.

## Intent

Concept 05 from the reactive-concepts canvas, made real in the DJ view. Omkar
liked both halves of it: the Camelot key wheel, and the transition picture on
the right. He then asked for "buttons that DJs have, like sync", and wants a
mix of the two ways of working: **he presses along when he wants to, and the
AI does it if he doesn't.**

So this is three things, shipped together because they explain each other:

1. **Hand controls**: Mix now, Echo, Filter, and Low / Mid / High kills.
2. **Handover view**: what is actually going to happen to the sound at the
   changeover, drawn on a time axis, between the Now playing and Up next decks.
3. **Key wheel**: the playing song, the pick and the runners-up placed on the
   Camelot wheel, beside the "Also in the running" list.

The DJ view today explains the AI's choice in words, scores and an EQ plot.
None of it can be touched except the pick itself, and none of it shows the
changeover as an event in time. This makes the view something you can play,
and makes the AI's handover visible as moves on the same controls you have.

## Decided in conversation

- **Layout A, "between the decks"** (see Approaches). Nothing existing is
  removed.
- **Button set for this release**: Mix now, Echo, Filter, Low kill, Mid kill,
  High kill. Loop / beat roll is the next step, not this one.
- **Who acts when**:
  - The AI acts only at the handover, as Auto DJ does today. It never fires an
    effect or a kill mid-song.
  - Mix now, pressed before the AI's handover, replaces it.
  - If nobody presses, the AI hands over at the end of the song exactly as it
    does now.
  - During the AI's handover, the buttons light and move with what the AI is
    doing, so the AI is seen "pressing" Filter or Echo.
  - Taking hold of a control mid-handover makes that one control the user's
    for the rest of the handover. The AI keeps the ones not touched.
  - With Auto DJ off, every control still works; Mix now goes to the
    "Best next" pick.
- **No beat grid** in the handover view. BPM is measured, beat phase is not.

## Goals

- Every control does something audible within one render quantum of the
  press (latency of the press itself aside), and shows that it did. The one
  exception is Mix now when its pick still has to be queued: it shows a
  pending state and starts once Spotify has taken the pick (see Mix now).
- The handover view draws the automation that is really scheduled, from the
  same numbers the audio is scheduled from. It cannot drift from the sound.
- The wheel shows the same harmonic judgement as the rung ladder in the
  runners-up list, as positions instead of a sort order.
- The full-window DJ view still fits one screen with no scrolling.

## Non-goals

- **Sync, tempo fader, beatmatching, key shift.** Spotify plays one song at a
  time, its API has no playback-rate control, and a live capture cannot be
  played faster than it arrives. See `src/dj/transitions.ts` header.
- **Loop / beat roll / slip.** Next release. It needs a ring buffer of recent
  audio and is its own piece of work.
- **Hot cues.** Spotify's seek round trip is too slow and too variable to land
  a cue on a beat.
- **Beat-quantised presses.** No beat-phase tracker exists. Building one is a
  DSP project with its own calibration against Apple Loops.
- **Keyboard shortcuts / MIDI.** Possibly later; not asked for.
- **The palette morph** from concept 05 (app colours shifting from one cover
  to the next at the changeover). It re-themes the whole app and falls under
  `check:contrast`; not asked for in this round.
- **AI mid-song effects.** Decided against (above).

## Anti-goals

These would make it a failure even if every button "worked":

- **A song left faded, filtered or killed with nothing on screen to say why.**
  The same class of failure as the presence system freezing visuals. A failed
  skip, a latched kill on a hidden view, or a hand-held control lost to an
  unmount must all end with the sound back at rest.
- **Any control that lies.** A beat grid with invented phase, an Echo that
  repeats at a guessed tempo while claiming the song's, a crossfade drawing
  between two songs that never overlap.
- **Effects folded into what the app learns about a song.** If a kill reached
  the loudness tap, track memory would record a quieter, darker song and
  level matching and AI Enhance would "correct" for it on every later play.
- **A second Spotify command racing the first.** Queue then skip sent
  concurrently is exactly the out-of-order class fixed in 1.5.16.

## Constraints

- **Spotify** plays one song at a time. The only overlap between songs is the
  echo tail (`transitions.ts` header). Spotify moves on ~2.1 s before
  `progress_ms` reaches the duration (`SPOTIFY_EARLY_MS`). Songs queued by
  hand play before the pick (`AutoStatus` `blocked`).
- **Measurement isolation.** Everything new on the sound path goes inside the
  transition stage built by `createTransitionStage` in `src/dj/seam.ts`. That
  stage is downstream of every measurement tap (loudness, onset, key, tempo,
  enhancer analysers) and upstream of the limiter, the meters and the
  visualizer. Keep it there: what you hear and see changes, what the app
  learns does not.
- **`check:loudness-tap` renders the real builder.** It must keep rendering
  `createTransitionStage` itself, not a copy.
- **Import-free modules.** `src/dj/transitions.ts` and anything else under
  `src/dj/` that `check:enhancer` compiles must stay import-free
  (`import type` is fine). New pure logic that needs testing goes there or in
  a new import-free module the check also compiles.
- **Presence.** Canvases draw only while `AtWorkSources.activeRef` is true,
  capped at 30 fps like `DjAtWork`'s plot (`PLOT_FRAME_MS`). The paused-visuals
  CSS rule does not stop a rAF loop.
- **Cost.** No `shadowBlur` and no per-frame layout. Glows are opacity on
  pre-drawn shapes.
- **Full-window layout.** `.dj-wrap[data-stage='true']` is "one screen, never
  a scroll" down to a 982 px tall window at ≥ 1050 px wide (comment in
  `App.css`). Below 1050 px it stacks and may scroll.
- **Honest controls**, per CLAUDE.md: a control labelled as doing something
  does exactly that, with no hidden limiter downstream.

## Approaches

Sound and logic had one sensible way (extend the existing transition stage;
see Design). The open choice was where it goes on screen.

- **A. Between the decks (picked).** The handover view replaces the "64 fit
  →" arrow between Now playing and Up next. The control row sits under that
  strip. The wheel sits at the left of the "Also in the running" list.
  Nothing is removed; the AI's EQ plot gives up about 90 px of height, and it
  is already built to give height up (`minmax(0, 1fr)`). Picked because it
  loses nothing, and because the handover view is placed between the two
  songs it connects.
- **B. A Mix tab.** Explain | Mix tabs on the stage; Mix is concept 05's
  layout at full size. Rejected: the AI's EQ plot and the controls are never
  on screen together.
- **C. Replace the AI plot.** Wheel, handover view and controls take over
  "What the AI is doing". Rejected: removes the most reactive thing the DJ
  view has today.

## Design

### 1. Controls

| Control | Gesture | What it does | Disabled when |
|---|---|---|---|
| Mix now | click | Starts the handover to the pick now (below) | no pick; not playing; Auto DJ blocked by songs queued by hand; Learn playlists running; a queue request in flight; < 300 ms to the switch |
| Echo | hold | Opens the echo send while held, repeating at one beat of the measured tempo. Release closes the send; the tail rings out at `ECHO_FEEDBACK` | tempo not measured (title says so). *My call*: Auto's 0.5 s fallback is fine hidden inside a handover, but a pad that claims the song's beat must not guess it |
| Filter | hold | Sweeps the high-pass from `FILTER_REST_HZ` up toward `FILTER_SWEPT_HZ` while held; release sweeps back | — |
| Low / Mid / High kill | click to latch, click again to release | Removes that band (below) | — |

All six are disabled while there is no transition stage (`transitionRef`
null: no audio graph, Live off).

**Ownership.** Each controllable parameter has one owner at a time: `idle`,
`ai` or `hand`. Modelled as a discriminated union per control, not booleans.

- The AI takes `idle` controls when its handover is scheduled (today's
  `scheduleSeam`). It skips any control that is `hand`.
- A hand press on an `ai` control `hold()`s that parameter at now (the
  existing `cancelAndHoldAtTime` path in `seam.ts`) and makes it `hand` until
  the switch has passed and the intro has finished. On release the control
  returns to rest; the AI does not retake it.
- After the intro, every AI-owned control goes back to `idle`. A pad still
  physically held stays `hand` until it is released.
- **Kills belong to the song.** *My call*: any song change releases every
  kill, whatever caused it: an AI handover, Mix now, a skip from Spotify or
  the player bar, or Spotify moving on with Auto DJ off. On a real mixer the
  next song comes in on a clean channel; here there is one channel, so a kill
  carried over would start the next song with a band missing. It also bounds
  the anti-goal: a forgotten kill lasts at most the rest of one song.
- **Kills and held pads also release when the DJ view is left, and when the
  panel unmounts for any reason.** Kills are not persisted.
- **The Spotify overlay stays open while any kill is latched or any pad is
  held** (decided by Omkar). Today it closes 300 ms after the pointer leaves
  unless Auto DJ is on with the DJ view showing, or the view is full-window
  (`requestOverlayClose` in `SpotifySection.tsx`). A latched control joins
  those as a reason to stay open. A closed overlay keeps the panel mounted but
  hidden, so release on unmount alone would have missed it. Releasing on
  close was rejected: moving the pointer away would quietly restore the band.
- A covered or minimised window, or one on another Space, does **not**
  release anything. The effect is still audible, it was the user's own
  action, and the next song change clears it.

**Mix now** in detail:

1. **Queue first, then sound.** *My call*: if the pick is already queued (the
   usual case with Auto DJ on, status `queued`), the outro starts on the
   press. If not, the button shows a pending state. The pick is queued through
   the existing path, including the 1.5.13 / 1.5.16 wait (`untilQueued`) for
   Spotify to list it. The outro starts only once that succeeds. A failed or
   timed-out queue shows its error and has changed nothing audible.
   Starting on the press and rolling back on failure was rejected: it is a
   dip and a recovery for no reason, close to the "song left faded"
   anti-goal.
2. Never send the skip until the queue request has resolved.
3. The style is the one the DJ view already names ("Hands over with …"). A
   straight cut (`off`) skips immediately.
4. Otherwise schedule **the outro half only**, ending at
   `outroEnd = now + outroMs`. Do not schedule the intro at a fixed time.
   `scheduleSeam` today schedules the intro 1 ms after the switch. Under
   Mix now that would bring the old song back up while the skip is still in
   flight: about −1.2 dB on echo and −4.6 dB on fade if the new song lands
   1 s late. A split (an outro-only schedule, or an option on
   `scheduleSeam`) is needed.
5. Send Spotify `next` at `outroEnd − SPOTIFY_SKIP_LATENCY_MS`.
6. **The intro starts when `next` resolves successfully** (`startIntroNow`),
   not when the 1.5 s poll notices the new song. The intro's ramp (1.5 to
   3 s) covers the remaining audio latency. The existing "new song arrived"
   effect then only has to clear the seam.
7. **If `next` fails or times out**, call `resetSeam` to bring the song back to
   rest and show the error. If `next` succeeded but the poll still shows the
   same song after `SKIP_GRACE_MS`, the intro has already restored the sound;
   show the error only.
8. Pressed while the AI's outro is already running: send `next` now. The
   intro starts on its success, as in step 6.
9. The spoken line plays only if it is already rendered and fits before
   `outroEnd`, as the pause-resume path already does. Mix now never waits for
   the voice.

`SPOTIFY_SKIP_LATENCY_MS` starts at 0. With step 6 that is safe: the worst
case is the outro's end state (silence on fade, thin on filter, the tail on
echo) held for as long as the skip takes. **Measuring it is not a release
blocker.** It only lets the skip be sent early so that gap closes. Measure it
the way `SPOTIFY_EARLY_MS` was measured:

- on the desktop client
- from the `POST /me/player/next` call to the new song's audio arriving at
  the capture
- n ≥ 10, reporting the median and the spread
- recorded in the constant's comment.

### 2. Sound

- **Isolator.** A three-band split inside `createTransitionStage`, at the
  stage's input so a kill also governs what feeds the echo while tails already
  ringing keep their content. At rest it must be magnitude-flat within
  ±0.1 dB from 20 Hz to 20 kHz. A low or high kill must take its band at
  least 40 dB down at the band's centre, and a mid kill at least 30 dB. Either
  way the other two bands' centres stay within 1 dB. The mid figure is lower
  because a fourth-order split leaves two −40 dB skirts that can add at the
  mid centre. Kill and release ramp over about 10 ms so there is no click.
- **Pads** reuse the stage's existing `filter`, `send`, `delay` and
  `feedback` nodes. No new effect nodes beyond the isolator.
- **One source of curve shapes.** The outro / intro gain and cutoff curves
  move into a pure, import-free function (in `transitions.ts`) that both
  `scheduleSeam` and the handover view call, so the drawn plan is the
  scheduled plan. `check:enhancer` asserts it.

### 3. Handover view

A canvas in the strip between the two decks. Time runs left to right with a
"now" line a little left of centre, about 20 s of past and 25 s of future.

- **Outgoing song**, left of now: its short-term loudness
  (`meter.shortTermLufs()` from the loudness tap, sampled each quarter block)
  as a filled shape. The history resets on track change.
- **Automation lanes** under it: Volume (the stage's `dry` gain), Filter
  (cutoff, log scale), Echo (send, plus the measured `echoTap` level so the
  real tail shows). The past is drawn from sampled `AudioParam` values, so a
  hand move shows exactly as it happened. The future is drawn from the shared
  curve function and the scheduled plan.
- **The switch** is a vertical line at the predicted switch (`switchInMs`).
  Beyond the window it is a label at the right edge: "switch in 2:14".
- **Incoming song**, right of the switch: its key chip, BPM, its measured
  loudness as a level line on the same axis, and its stored tone (`shape10`
  from the track profile) as a small ten-bar silhouette. Values never measured
  draw hollow, as `KeyChip` does today.
- **Scale bar**: "8 beats" at the measured BPM, only when BPM is known. It
  shows a length and claims no phase.
- No pick: the outgoing trace and "No pick yet".
- **Prefers-reduced-motion**: data still updates; decorative easing and
  onset pulses stop.

### 4. Key wheel

- 24 positions: inner ring A (minor), outer ring B (major), Camelot
  convention, built from `camelotFor`.
- **Playing song**: the live key (`LiveMeasurement`) when confident, else the
  stored profile key. Lit, and pulsing on the onset envelope (`onsetTap`), not
  on a BPM clock. No phase is invented.
- The same / relative / neighbour positions around it are shaded.
- **Pick**: highlighted, with a path round the wheel from the playing song.
- **Runners-up** (the `RUNNERS_UP` list): dots in the rung colours of their
  relation. Songs sharing a key stack with a count.
- Songs whose key was never measured are not placed; a caption counts them.
- Hovering a dot highlights its row, and the other way round. *My call*:
  clicking a dot does what that row's Pick button does, under the same rules
  (only before a pick is queued).

### 5. Layout

- **Full window** (≥ 1050 px wide): the top strip becomes Now deck | handover
  view | Up next deck | AI DJ card. The decks give up width to the handover
  view rather than the strip growing much. The control row goes under the
  strip, ≤ 44 px tall. The AI plot absorbs the height. The wheel sits left of
  the runners-up rows inside "Also in the running", diameter = the box's
  height, minimum 120 px. It must still fit a 982 px tall window without
  scrolling.
- **Panel and stacked** (< 1050 px): decks, handover view full width, control
  row, then the existing content. Wheel at 120 px beside the list.
- **DJ colours**, not the album accent, for AI-owned state: cyan
  `rgba(73, 214, 255, …)` as `DjAtWork` uses. Hand-owned state uses the album
  accent, so whose move it is reads at a glance.

## Verification

There is no test suite. In order:

1. `npm run typecheck`, clean.
2. `npm run check:enhancer`: the shared curve function (endpoints, monotonic,
   equal-power midpoint), the ownership rules as pure functions if they live
   in an import-free module, and Mix now's timing arithmetic.
3. `npm run check:loudness-tap`: the isolator is flat at rest; each kill's
   depth and its neighbours' flatness; **a kill does not reach the measurement
   tap** (measured loudness unchanged with a kill on) but does reach the
   visual analyser and the destination; the echo still lands on the beat.
4. The renderer harness (scratchpad Vite + playwright-core, as in earlier
   sessions) for the wheel, the handover view's states, the disabled states
   and the ownership lighting, against fixtures.
5. `npm run capture -- --only dj-stage --out <scratch dir>` at 1600×1000 and
   at 1050×982 for the no-scroll rule. **Audible: ask before running.**
6. On hardware, with Omkar: measure `SPOTIFY_SKIP_LATENCY_MS`, then a live run
   of Mix now in each style, the pads, the kills, an AI handover with a hand
   takeover, and a failed skip (network off). **Audible: ask before running.**

## Release

- Work in a worktree off `origin/main`; push the branch to `main`. No PR.
- Bump `package.json` to the next untagged version in the same commit as the
  work. Commit subjects `v1.5.21 -- …` (or whatever version is next).
- `CHANGELOG.md` heading classed `(prompt)`: new UI and new behaviour.
- No Claude attribution in commits.

## Left to the builder

- Crossover frequencies and the isolator topology, within the flatness and
  depth limits above.
- Filter pad sweep speed (about two beats, or ~1.5 s with no tempo).
- Visual styling of the wheel, the handover view's axes and ranges, and the
  control row.
- Component and file split. A new `DjMixDeck` / `DjKeyWheel` /
  `DjHandover` set is a reasonable default.
- Where the ownership state lives: `useDjSession` already owns the seam, so
  it is the natural home.

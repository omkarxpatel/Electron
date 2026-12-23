# Stems: separate what's playing into vocals, drums, bass and other

**Date:** 2026-12-23
**Status:** Approved by the user 2026-12-23. Nothing built yet.
**Written for:** a builder picking this up cold.

---

## Intent

A full-window **Stems screen** that splits whatever Spotify is playing into four
parts (vocals, drums, bass and other), shows each part scrolling past on its own lane,
and lets you solo, mute and set the level of each part while you listen.

It is for exploring songs: seeing the separate parts and hearing how a song comes
apart. It is not a karaoke mode, a DJ tool or an export tool.

## Why it has to be built this way

The app cannot get Spotify's audio ahead of time. No Spotify API returns PCM; the Web
Playback SDK is Widevine-protected and would silence the Web Audio graph entirely
(see `spotify-replacement-constraints` in memory). The only audio the app ever has is
what the Mac is playing *right now*, captured through BlackHole or the System Audio
tap, which is the same stream the EQ already processes.

So separation runs on the live capture, with no lookahead. The model needs several
seconds of audio around each moment it separates, and every second of context it
needs becomes delay on what you hear. The user accepted a delay of a few seconds on
one condition: **everything timed to the song is shifted to match what you hear.**

---

## Goals

1. A Stems screen, opened from a new **Stems** button next to the full-screen button,
   showing: four lanes with 30 s of history, a layered spectrum, the current lyric
   line, the player bar, and a pill saying how far behind live you are hearing.
2. While the screen is open, what you hear is the **stem mix**, about 3.5 s behind
   live. With all four parts on at unity it sounds like the original.
3. **Everything timed to the song follows what you hear:** lyrics, the progress bar,
   the notch HUD, the track title, artwork and album palette, the tray title, level
   matching and the AI Enhance curve recalled for the track.
4. Transport controls (play, pause, skip, seek) still reach Spotify immediately.
5. Leaving the screen returns to live audio with no leftover delay anywhere.
6. It runs on Apple Silicon without dropouts in the sound or the UI.

## Non-goals

- **Saving or exporting stems.** That is recording Spotify, which its terms forbid.
- DJ-style stem mixing between two tracks. Spotify plays one track at a time and the
  app only hears the mixed result.
- Separating local files offline. That is a different pipeline and could come later.
- Separation outside the Stems screen, such as karaoke while browsing.
- Six-part separation (guitar and piano). HT-Demucs's own authors say its piano stem
  does not work well.
- Any change to the existing visualizers. Visualizers are additive in this repo.
- Intel Macs, and macOS before 15 (see Constraints).

## Anti-goals: what makes this a failure even if it ships working

1. **A delay that leaks out of the screen.** After leaving Stems, nothing may still be
   offset: not the sound, not the lyrics, not level matching.
2. **Drift while the screen is open.** Lyrics running ahead of the singing, or level
   matching switching during the last seconds of the previous song, is exactly what
   the user ruled out.
3. **Dropouts.** If separation falls behind, the sound must not stutter or go silent
   unannounced. A glitch is worse than delay.
4. **Spotify audio on disk.** No cache of captured audio or stems, ever, not even in
   a temp directory.
5. **Controls that lie.** All four parts on at unity must reconstruct the original
   within the model's own error, and a level control is a literal gain. Per
   CLAUDE.md, no protective limiter downstream that makes a label false.
6. **Breaking measurement.** Track memory (loudness, key, tempo) must keep attributing
   audio to the track it actually came from.

---

## Constraints

- **Live only.** Audio arrives as it plays; nothing is ever available early.
- **The model's input is fixed:** stereo, 44.1 kHz, 7.8 s (343,980 samples), output
  8 channels (drums, bass, other, vocals; each L/R). The AudioContext runs at the
  output device's rate, usually 48 kHz, so audio must be resampled both ways.
- **The model is big.** The Core ML conversion is FP32, 287 MB zipped and about
  405 MB unpacked. FP16 is not an option: its converter reports that FP16 destroys
  the spectral reconstruction. It cannot reasonably ship inside the app.
- **Apple Silicon with macOS 15 or later only.** The model is Core ML specification
  version 9, which needs macOS 15; the app itself runs on older systems. Helpers are
  universal binaries (`scripts/build-helper.sh`) and Core ML exists on both
  architectures, but Intel was not measured, and CPU-only speed on an M5 is already
  1.27 to 1.29 s per window. Only an M5 on macOS 26.4.1 has actually been measured.
- **The audio graph lives in the renderer** (`src/audio/useAudioEngine.ts`). Worklets
  load from `blob:` URLs, which the page CSP allows; approach A needs no CSP change.
- **No test suite.** Verification means the check scripts listed in CLAUDE.md, plus
  a new one (see Verification).
- **License.** HT-Demucs (Meta) and the Core ML conversion are both MIT. Attribution
  must ship with the app.

---

## Approaches considered

| | How | For | Against |
|---|---|---|---|
| **A. Native helper + Core ML (chosen)** | New Swift helper `avstems`, spawned by main like `avtap`, runs HT-Demucs through Core ML. The renderer streams PCM to it through main and gets four stems back. | Fastest. Runs outside the renderer and outside Chromium's GPU process, which draws the whole UI. Follows the existing helper pattern. | Apple Silicon only. Relies on a community Core ML conversion, now verified (below). Audio crosses processes, which is harmless at seconds of delay. |
| B. ONNX Runtime Web on WebGPU | `onnxruntime-web` in a renderer worker. | No native code; identical on every Mac. | Speed unknown. Uploaders of WebGPU builds report ops that fail. Shares Chromium's GPU process with the UI. Needs `'wasm-unsafe-eval'` in the CSP. |
| C. `onnxruntime-node` + Core ML provider | Utility process. | Native speed without Swift. | Large native module per architecture. The provider can silently run parts of the graph on CPU. |

The user picked A. A throwaway benchmark then confirmed it before anything was
designed further.

### Benchmark (2026-12-23, Apple M5, macOS 26.4.1)

Model: `slaughters85j/htdemucs-coreml` on Hugging Face (MIT), pinned at commit
`a914c0702e346a969b1099991f93b3fceb1d38fd`: `htdemucs.mlpackage.zip`, 287,214,824
bytes, sha256 `753276a6bfe2013cf3b03ab33fd038cb6138e0d933ce985724d7cf385df66a98`.

The test mixes are built from Apple Loops, so the true parts are known exactly. All
loops are under `/Library/Audio/Apple Loops/Apple/`:

| Part | Loop | Gain |
|---|---|---|
| Drums | `09 Disco Funk/Down With It Beat 01.caf` | 0.8 |
| Bass | `09 Disco Funk/Down With It Slap Bass 01.caf` | 0.9 |
| Other | `09 Disco Funk/Down With It Funk Guitar 01.caf` plus `09 Disco Funk/Down With It Synth Clav.caf` | 0.6 and 0.5 |
| Vocals, first mix | `09 Disco Funk/Down With It Vox Synth.caf`: talkbox-style, 116 BPM, E minor, same song as the parts above | 0.9 |
| Vocals, second mix | `Apple Loops for GarageBand/Gospel Improv 01.caf`: sung, 123 BPM, D♭ minor | 0.9 |

Each loop is decoded with `afconvert -f WAVE -d LEF32@44100 -c 2` and tiled to 40 s.
The parts are then scaled by one common factor so the mix peaks at 0.9. Scores are
plain SDR in dB against the true parts, over the whole mix except its first and last
7.8 s. Windows go into the model raw. Normalizing each window by its mean and
standard deviation, as demucs's command line does for a whole track, changed no
score by more than 0.01 dB, which fits HT-Demucs normalizing inside the network.

The spike is kept, gitignored, in `CLAUDE_CHANGES/stems-spike/`: the benchmark
(`bench.swift`), the Apple Loops metadata readers used to pick the loops, and
`make-audio.sh`, which rebuilds the input WAVs. The AAC loops do not decode
bit-identically twice (sample differences up to 6e-7), so anything compared against
these numbers needs a tolerance.

Speed per 7.8 s window, over two runs:

| Compute units | Mean | p95 | Note |
|---|---|---|---|
| `.all` | 0.49 to 0.55 s | 0.53 to 0.62 s | 90 windows a run. Same as `.cpuAndGPU`: the Neural Engine is not used |
| `.cpuOnly` | 1.27 to 1.29 s | 1.31 to 1.38 s | |
| First window after loading | 0.8 to 1.7 s | | 12.9 s the very first time, while GPU kernels compile |

Quality on the sung-vocal mix. All scores are in dB. "Match" is the streamed stems
scored against the offline stems, averaged over the four parts:

| Layout | Delay before compute | Drums | Bass | Other | Vocals | Match |
|---|---|---|---|---|---|---|
| Offline reference (demucs, 25% overlap) | n/a | 11.71 | 9.74 | 5.14 | 13.14 | |
| **Hop 2 s, region 1.5 s before window end (chosen)** | **2.75 s** | **11.64** | **9.87** | **4.99** | **13.16** | **21.6** |
| Hop 2 s, region centred in window | 5.15 s | 11.65 | 9.87 | 5.03 | 13.21 | 21.5 |
| Hop 1 s, region 2.5 s before window end | 3.12 s | 11.65 | 9.87 | 4.97 | 13.20 | 21.5 |
| Hop 1 s, region 1.5 s before window end | 2.12 s | 11.65 | 9.87 | 4.96 | 13.16 | 21.4 |
| Hop 1 s, region 0.75 s before window end | 1.37 s | 11.63 | 9.84 | 4.98 | 13.14 | 21.4 |

On the talkbox mix the chosen layout scores drums 11.88, bass 9.70, other 0.78 and
vocals 0.08, with a match of 15.0.

What this settles:

- Streaming costs no quality against offline, to within 0.2 dB, and the chosen
  layout is as good as the others. Hop boundaries leave no seams: the streamed
  output matches the offline output to 15 to 22 dB.
- Real singing separates well (13 dB).
- **Heavily processed vocals do not count as vocals.** The talkbox-style vocal in
  the first mix scored about 0 dB in the vocals stem and landed in "other". The
  screen will show this honestly; it is the model's behaviour, not a bug to hide.
- Quality barely depends on how close to the window's end the region sits. **Caveat:**
  loops repeat, so the past predicts the future perfectly. Real songs change section,
  and the future context matters more there. That is why the chosen layout keeps
  1.5 s of future context instead of 0.75 s.
- Compute time moved by about 0.1 s between two runs on the same Mac, so D is
  measured each time the screen opens (see Audio path), not fixed in code.

---

## Design

### The screen

Modelled on the existing visuals-only mode (`settings.immersive`, `ImmersiveLyrics`,
`.immersive-controls` in `App.tsx`). The approved mockup, top to bottom:

```
 STEMS  (● 3.6 s behind live)                              [Settings] [Exit stems]
 ● Vocals  [S][M] ▁▃▅▇▅▃▁   ▂▅▇▆▃▁   ▃▆▇▅▂            ▂▅▇▆▄▂      │
 ● Drums   [S][M] ▇▁▅▁▇▁▅▁▇▁▅▁▇▁▅▁▇▁▅▁   · · · ·   ▇▁▅▁▇▁▅▁▇▁▅▁  │
 ● Bass    [S][M] ▅▅▃▅▅▃▅▅▃▅▅▃▅▅▃           ▅▅▃▅▅▃▅▅▃▅▅▃▅▅▃▅▅▃  │
 ● Other   [S][M] ▃▃▃▄▄▅▅▆▆▆▅▅▄▄▃▃▃▃▄▄▄▅▅▅▅▅▅▄▄▄▄▃▃▃▃▄▄▄▅▅▅▅▅▅  │ now
                  −30 s    −25 s    −20 s    −15 s    −10 s    −5 s
 SPECTRUM   (four stacked, coloured layers over 20 Hz – 20 kHz, current moment)
                         Let the evening take its time
 [art] Title / Artist         ⏮  ⏯  ⏭    1:39 ━━━━━━━━──────── 3:22      ━━━━ 68%
```

- **Lanes:** one row per part, a mirrored level envelope scrolling right to left,
  30 s wide, playhead at the right edge. Per row: name, solo (S), mute (M), a level
  meter and a level control from 0 to 100%. The level is a literal gain and only
  cuts. Above unity, the limiter that already protects the output would squash the
  boost, and the label would be false.
- **Spectrum:** the four parts' spectra stacked as coloured layers on a log-frequency
  axis, like the EQ graph. A silent part draws nothing. In the first mockup a silent
  part's outline sat on top of the stack and read as present.
- **Pill:** shows this session's D, measured when the screen opens (see Audio path).
  It turns amber when separation falls behind.
- **Getting there:** a new **Stems** button beside the full-screen button, shown only
  on Apple Silicon with macOS 15 or later. Opening the screen turns separation on.
- **Leaving:** Esc or "Exit stems" turns separation off and returns to live.
- The open state is **transient**, never persisted: a relaunch never starts delayed.
  Per-part levels reset to "all on, unity" each time the screen opens.

### Audio path

```
  capture (MediaStreamSource) ─► inputGain (device compensation, as today)
                                     │
      ┌──────────────────────────────┴──── Stems closed: on into the graph, exactly as today
      │ Stems open
      ▼
  stemTap worklet ──PCM blocks──► main ──stdin──► avstems (resample 48k→44.1k,
                                                   window, Core ML, resample back)
  stemPlayer worklet ◄──stems + start index── main ◄──stdout──┘
      │  (also holds a D-delayed copy of the raw input)
      ├─ output 0: Σ gainᵢ · stemᵢ, delayed by D ──► sound path: autoLevel ─► preamp ─► EQ ─► … ─► destination
      ├─ output 1: raw input, delayed by D ────────► measurement: measureTap, preEqTap
      └─ outputs 2–5: each stem ──► its own AnalyserNode (spectrum), no route out
```

- **Two feeds, one timeline.** While Stems is open, the **sound path** gets the stem
  mix: everything from `autoLevel` on, including the A/B raw branch (so a solo
  survives an A/B toggle), and the OUT meter and `visualTap`, which hang off the
  limiter. The **measurement taps** get the raw mix, delayed by the same D:
  `measureTap` (loudness and onset worklets) directly, and `preEqTap` (AI Enhance's
  pre-EQ and chroma analysers) through copies of the `autoLevel` and preamp gains it
  sits behind today. Measuring the stem mix would record a soloed vocal's loudness,
  key and AI Enhance curve as the whole track's (anti-goal 6). Measuring the live
  capture would credit the first D seconds of each song to the song before
  (anti-goal 2).
- **Capture compensation** (`captureCompensationDb`) still applies to all three taps,
  but a change is scheduled D later, because the audio it corrects was captured D
  ago. Applied at once, a slider move would put a D-long step into the loudness
  reading.
- **Sample clock.** Every block carries its start index in context-rate frames.
  `avstems` returns stems against the same indices; it resamples internally. The
  player outputs input-frame `n − D` at frame `n`.
- **Layout (chosen):** hop H = 2 s, output region centred 1.5 s before each window's
  end, crossfade 0.5 s. The algorithmic delay is 1.5 + H/2 + 0.25 = 2.75 s.
- **D is measured, then fixed.** When the screen opens, the helper times a few
  warm-up windows and reports them; the first is excluded because it includes GPU
  compile. D = 2.75 s + the slowest warm-up window + 0.25 s safety, rounded up to a
  whole block. It stays fixed until the screen closes, and the pill shows it. On the
  M5 that is about 3.5 to 3.6 s, with the GPU busy 25 to 30% of the time. If the
  slowest window takes more than 1.5 s (75% of a hop), the Mac could not keep up:
  the screen says "This Mac can't separate in real time" and does not start. So D
  never exceeds about 4.5 s.
- **When stems are late** (the helper is slow or has died), the player never outputs a
  gap. If every part is on at unity it plays the D-delayed original, which is the same
  sound. Otherwise it plays silence. Either way the pill turns amber and says
  separation fell behind. If the helper exits, the screen shows an error with "Exit
  stems"; nothing restarts silently.
- **Lane data.** The player computes a peak envelope per part every 10 ms, posts it
  to the UI, and the UI keeps 30 s ring buffers. Spectrum data comes from the four
  AnalyserNodes on outputs 2 to 5.

### Opening and closing

1. **Open:** spawn `avstems` and load the model. On the very first open the model
   must first be downloaded (below). Audio **stays live** while the model loads and
   warms up, which takes up to 15 s the first time and a few seconds after. The
   lanes say "Preparing separation…". Warm-up also measures D (above), and a Mac
   that is too slow stops here with that message.
2. When the helper reports ready, the player starts: about D seconds of silence
   while separation fills up, as agreed with the user, then the stem mix. The lanes
   say "Separating…" until the first stems arrive.
3. **Close:** reconnect the graph as it is today immediately (`inputGain` straight
   into `autoLevel`, the A/B raw branch and `measureTap`), stop the player, SIGTERM
   the helper (stdin EOF also ends it), set the heard offset back to 0, and set
   capture compensation to its current value at once, cancelling any delayed change.

### Timing: "heard" playback

One new state module (in `src/state/`, per convention) exposes **heard playback**:
the Spotify playback snapshot as of `now − D`, with its position extrapolated. When
Stems is closed, D = 0 and it is identical to today's playback.

| Follows **heard** playback (shift by D) | Stays **live** |
|---|---|
| `NowPlayingBar` (progress, title, art) | `useTransportShortcuts` and every transport command |
| `LyricsPane`, `ImmersiveLyrics` | `DjPanel`, `useDjSession`, `autoDj`, `useUpNextHandoff` (Auto DJ itself cannot run during Stems; see Conflicts) |
| `NotchBridge` (notch HUD) | `useOvernightLearner` |
| `TrayBridge` (tray title) | Spotify polling itself |
| `App.tsx`: album palette, `autoLevelDb` (track memory recall) | |
| `EqSection`: AI Enhance curve recalled for the track | |
| Track memory **writes** (loudness, key and tempo attributed to the heard track) | |

Snapshots arrive from a 1.5 s poll plus optimistic updates, so the heard track change
inherits today's ±1.5 s uncertainty, no worse.

### Transport while open

- Play, pause, skip and seek go to Spotify at once; you hear the result D later.
- **No flush (the user's choice).** After a skip or seek, the old spot plays out for
  D seconds, then the new one starts. It cannot start sooner: the app hears the new
  spot only when Spotify plays it, and separation needs D after that. A flush would
  only swap the end of the old spot for silence, and could let a fraction of a
  second of the old spot through just before the new one, because Spotify takes a
  moment to switch. An earlier draft promised "a short gap" from flushing; that was
  wrong. Lyrics and progress follow heard playback throughout, so they stay matched
  to the sound.
- **After an in-app seek** the progress bar marks the target until it is heard.
  Otherwise the thumb would seem to snap back on release and invite a second seek.

### Volume while open

- The app's own volume knob (`masterGain`) sits after the player and acts at once.
- Spotify's volume (the player bar's slider, `PUT /me/player/volume`) and, in
  BlackHole mode, the macOS volume slider act before capture, so you hear them D
  later, like every other Spotify control. This is accepted. Correcting for it in
  the graph would mean undoing BlackHole's attenuation on the sound path, which
  CLAUDE.md rules out.

### Conflicts

- The **overnight learner** plays slices through Spotify and measures the live
  capture. Stems and the learner cannot run together: the Stems button is disabled,
  with a reason, while a learner run is active, and a learner run cannot start while
  Stems is open.
- **Auto DJ** cannot run with Stems either (the user's choice). Its transitions and
  voice are scheduled from live playback (`useDjSession.ts`, `ctx.currentTime +
  switchIn`), so with Stems open they would land D before the song change you hear.
  The same rule as the learner applies: the Stems button is disabled, with a reason,
  while Auto DJ is on, and Auto DJ cannot start while Stems is open.

### The helper: `avstems`

- Swift, built universal by `build-helper.sh` like the others, and refuses to run on
  x86_64 or before macOS 15. Spawned by main when the screen opens, stopped on close
  or quit. It creates no OS-level state (unlike `avtap`), so no crash record is
  needed.
- On start it loads the model, runs the warm-up windows on silence, and reports
  their timings with ready.
- **Protocol:** length-prefixed binary frames on stdin and stdout, each with a type
  byte: audio in (start index plus interleaved float32 at context rate), stems out
  (start index plus 4 × 2 float32), and status (JSON: ready with warm-up timings,
  error, per-window timing).
- Windows go in raw, with no normalization (see the benchmark).
- Compute units `.all`. The `.mlpackage` is compiled once with
  `MLModel.compileModel(at:)` into the model's directory and reused.

### Model delivery

- Not in the app bundle. Downloaded the first time Stems opens, with progress shown
  in the screen, into `userData/models/htdemucs/`.
- Source: a pinned URL (my call: mirror the MIT-licensed zip as an asset on a release
  of this repo, so it cannot disappear upstream). The file is the one pinned in the
  benchmark section: 287,214,824 bytes, sha256 `753276a6…6a98`. Verified by sha256;
  a mismatch is discarded, never unpacked, the same rule as `updateInstaller.ts`.
- The model is **not** Spotify content, so caching it is fine. Anti-goal 4 is about
  audio.

### Release

New UI, a new download and changed audio behaviour: the release is **`prompt`**.
It ships as v1.5.21.

---

## Verification

1. `npm run typecheck`.
2. **New `npm run check:stems`**, two halves:
   - *Separation:* drive `avstems` with an Apple Loops mix whose parts are known
     (the benchmark's construction, rebuilt by the spike's `make-audio.sh`). Assert
     per-part SDR stays within 1 dB of the chosen layout's benchmark row, that
     streamed output matches the offline reference (no seams), and that the measured
     delay equals D to within one block. It is silent and touches no audio device.
   - *Player:* in a hidden Electron window (the `check:loudness-tap` pattern, using
     the test-window recipe from CLAUDE.md), feed known stems to `stemPlayer`. Assert
     output 0 = Σ gainᵢ · stemᵢ delayed by exactly D, output 1 = the raw input
     delayed by exactly D, solo and mute are exact, unity reconstructs the input, and
     a late block falls back as specified with no gap.
3. **Heard playback** as an import-free module covered by `check:enhancer`'s
   standalone-compile pattern: the snapshot at `now − D`, extrapolated position,
   and a track change landing D later.
4. `npm run check:loudness-tap`, because the graph changes.
5. Run the app and look at it: real songs, the lyrics lining up with the singing,
   leaving the screen and finding nothing offset. Listen for whether 1.5 s of future
   context is enough at section changes; if not, move the region back.

---

## Left to the builder

- The exact framing protocol and block size.
- How lanes are drawn: bar density, and whether part colours are fixed or come from
  the palette.
- Where the release asset lives and how its download progress looks.
- Where `check:stems` gets the 287 MB model. It must fail loudly, never skip, when
  the model is missing.
- How many warm-up windows to time.

## My calls, for the user to check

- Stems is Apple Silicon with macOS 15 or later only.
- Hop 2 s and region 1.5 s from the window end, giving D of about 3.5 s on an M5,
  instead of a lower delay that would cost twice the GPU time.
- D is measured each time the screen opens and then fixed. A Mac too slow to keep
  up is told so, and the screen does not start.
- What you hear is the stem mix, but loudness, key, tempo and AI Enhance measure the
  full song, delayed to match. Soloing a part never teaches the app anything wrong
  about the track.
- Part levels only cut (0 to 100%); there is no boost.
- Spotify's volume and, with BlackHole, the macOS slider take effect D late, like
  every other Spotify control. The app's own volume knob is instant.
- After an in-app seek, the progress bar marks the spot you picked until you hear it.
- Audio stays live while the model loads, so silence is limited to the agreed few
  seconds of fill.
- Late stems: the original plays if the mix is "all on at unity", otherwise silence,
  and the pill says so.
- The open state and per-part levels are not persisted.
- The model is mirrored to a release of this repo and downloaded on first use.
- Stems and the overnight learner exclude each other.

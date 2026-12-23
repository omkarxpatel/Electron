# Demo media: one command that re-shoots the README and the site

Date: 2026-12-23. Agreed in conversation with Omkar; built autonomously the
same night while he was offline, so every call marked **(builder's call)**
was made without him and is open to change.

## Why

People decide whether to install from the README and the product site
(`docs/index.html`, served by GitHub Pages). They should see the app as it
actually looks running, without installing anything. Today the media goes
stale whenever a showcased page changes, because re-shooting it is manual
work nobody remembers to do: the README and site described nothing from
v1.4.13 to v1.5.11.

Success: a session that changes a showcased screen finds out, runs one
command, and commits fresh media with its work. The media looks good enough
that a made-up library could replace the hand-recorded hero.

## Goals

- One command, `npm run demos`, regenerates every showcased still and the
  tour video from a fixed **demo preset**: 31-band EQ, a playlist open, a song
  with synced lyrics playing, AI Enhance holding a curve, a good palette.
- The made-up library looks like a real one: real album-like covers, real
  music driving the visuals.
- One ~45 s captioned **tour video** of the whole app, in the style of the
  final-project tour (caption pill per chapter, a pointer driving the UI).
  Not DJ-led. Replaces `docs/media/app-tour.mp4`.
- Sessions learn the workflow exists and are reminded to run it when their
  change touches a showcased screen.
- A guided **real** track for the shots only a real session can produce.

## Non-goals

- Writing README or site prose. The reminder tells the session to check the
  copy; it does not write it.
- `dj-mix.mp4`. It stays hand-made and untouched.
- Video in the README. GitHub only plays videos uploaded as attachments; the
  README keeps stills and links to the site.

## Anti-goals (failure even if it works)

- Making a sound. Omkar often has music on. Every automatic run is muted.
- Touching the machine: output devices, volume, Core Audio taps, the running
  dev instance. The automatic track never runs the app's real main process.
- Putting Omkar's real library on a public page from the automatic track.
- Re-encoding media nobody's change affected. Every binary committed stays in
  git history forever, and GitHub Pages cannot serve Git LFS.

## Approaches considered

1. **Extend `npm run capture` (chosen).** Same off-screen harness
   (`scripts/capture/harness.cjs`), same fixture Spotify, gains real audio,
   real covers, the preset, a full-window video recorder, a shot manifest and
   a reminder hook. Safe by construction: no real main process.
2. **The real app in a throwaway profile.** Truer, but its main process pins
   the output device to 100%, starts a Core Audio tap, needs BlackHole, and in
   dev kills the running copy. Not safe unattended.
3. **Playwright on the Vite build.** Low-quality ~25 fps video, and a second
   copy of the IPC stubs the harness already has. No gain.

The real track (approach 3 of the conversation's "both") attaches to the
user's own running app over DevTools, saves its settings, applies the
preset's display settings, shoots a burst, and restores. Stills only.

## Design

### Two tracks, one preset

`scripts/demos/preset.mjs` is the single place the demo state lives: band
count, palette and visual style, which playlist and track, enhancer state,
the audio arrangement. The automatic track seeds it into storage before the
app's first render; the real track applies its display subset to the live
app.

### Automatic track

- **Audio.** A ~60 s arrangement mixed at run time from Apple Loops
  (`/Library/Audio/Apple Loops`, on every Mac): drums, bass, chords and a lead
  in one key and tempo, in intro / full / break / full sections. Built by
  `scripts/demos/audio.mjs` with `afconvert`, cached outside the repo, never
  committed (the loops' licence covers use in music, not redistributing the
  raw files). Real audio gives a natural spectrum and a real key and tempo,
  so AI Enhance and the DJ have something to show. The generated tone stays
  as the fallback for `npm run capture`'s check scenes.
- **Covers.** About 10 album-like images, committed once under
  `scripts/capture/covers/` with their source and licence recorded beside
  them. They reach the page as data URLs: the app samples artwork through a
  canvas to derive its palette, and a `file://` image would taint it.
- **Fixtures.** Per-playlist track lists, a player whose progress advances
  and whose current track changes when something is played, lyrics that span
  the song, and a seeded track memory so AI Enhance recalls a curve at once
  and the DJ has profiles to rank.
- **Muted.** `webContents.setAudioMuted(true)` on every harness window. The
  graph, analysers and meters still run; nothing reaches the speakers.
- **Video.** Full window, not just the canvas. Recorder chosen by a spike
  (see below). Frames resampled to a constant 30 fps and piped to `ffmpeg`
  (H.264, `+faststart`, target under 4 MB for 45 s).
- **Tour.** `scripts/demos/tour.mjs` is a list of steps: caption, pointer
  target, action, hold. The harness draws the pointer and the caption pill
  into the page; the app itself is unmodified. Chapters: main screen, switch
  playlists, AI Enhance, visual styles, full-screen visuals, the DJ, the
  notch panel.

### Manifest and the reminder

`scripts/demos/manifest.mjs` lists every showcased file: where it is used
(README, site), which track makes it, which capture scene, and the source
globs it shows. `npm run demos:check` compares the session's changes with
`origin/main` and prints the affected shots and the command to run.
`npm run demos` with no arguments re-shoots only those; `--all` does
everything; `--only a,b` picks.

Sessions learn about it from a section in the local `CLAUDE.md`, which every
session in this repo reads, including those in `.claude/worktrees/`, and
from a user-level `Stop` hook that runs the check and reminds the session
once. The hook exits silently in any checkout without `scripts/demos/`, so
it is safe before this lands on `main`. It also exits silently for any
checkout outside this repo's own path. Otherwise a user-level hook would run
a `scripts/demos/` file from any repo a session is opened in, without the
trust prompt that project hooks get.

### Real track

`npm run demos:real` connects to the app on `--remote-debugging-port=9222`,
snapshots the two display keys it changes (`av.settings.v3`, `av.eq.v2`),
applies the preset's values for them, reloads, opens the expanded DJ view,
shoots a burst of window frames, restores the snapshot and reloads again. Omkar picks the frames. It
never relaunches the app itself.

It snapshots only those two keys, not every `av.*` key. Snapshotting
everything would capture `av.spotify.tokens.v1` and put it back afterwards.
Spotify rotates the refresh token whenever the app refreshes, so a token
saved before the run may be retired by the time it is restored, and the
app would be signed out.

## Risks to prove first

1. Full-window video at a smooth rate with the worker-drawn visualiser in the
   frame. `capturePage` in a loop managed 7 fps; `canvas.captureStream`
   records only the canvas.
2. AAC decodes in the harness, and the loudness/onset worklets measure it, so
   the key, tempo and enhancer actually move.
3. Seeded storage shapes (`av.eq.v2`, `av.enhancer.v2`, `av.trackMemory.v1`)
   validate, or the app silently falls back to defaults.

## Left to the builder

Exact chapter timings, encoder settings, cover choice (Omkar approves the
sheet), how the notch chapter is composited, and the hook's wording.

## What was built, and what it measured

Built while Omkar was offline, from the approved design. The calls marked
*builder's call* were made without him and are listed so he can check them.

**Risks.**

1. Off-screen rendering (`webPreferences.offscreen`, `paint` events) records
   the whole window, including the worker-drawn visualiser. 1920×1200 at
   30 fps: on the final run, 1598 frames were written, 30 fps arrived
   from the compositor, and 2 frames were repeated to keep time. Two traps had
   to be fixed first. Frames arrive at the display's scale factor whatever
   `force-device-scale-factor` says, so the window is sized in DIPs and
   zoomed. And frames are written against the wall clock, otherwise a busy
   compositor makes the video play fast.
2. The AAC mix decodes in the harness and the worklets measure it. Key
   detection reads 12B · E, which matches the E major loops the mix is made
   from.
3. Seeded `av.eq.v2` and `av.trackMemory.v1` both validate. The app shows 31
   bands, and the DJ view fills in: fit 92, with "Next up — 12B, same key,
   and one BPM down" and its runners-up. `av.enhancer.v2` is not seeded; the
   app's own defaults are used.

**Output.** The tour is 63 s, 4.2 MB at 1600 px wide (CRF 30), plus a
140 kB poster. A full re-shoot rewrites about 7 MB under `docs/media/`. The
videos have no audio track, so none of the Apple Loops material is ever
committed or published. The mix is cached in `node_modules/.cache/av-demos/`.

**Builder's calls.**

- Soundtrack. Apple Loops from "07 Chillwave": the Chill Melody family in
  E major at 100 BPM, with Solid Structure drums. 28 bars, 67.2 s. Mixed
  at −14.3 LUFS; mastered to −9.0 since (see answer 1 below).
- Covers. Ten NASA public-domain and Commons CC0 images, plus two spares,
  credited in `scripts/capture/covers/SOURCES.md`.
- Tour. The notch chapter is shot as its own scene over a blurred last frame
  of the main tour, then joined on with ffmpeg's concat demuxer. Captions and
  the pointer are drawn in the page. The notch chapter shows the track the
  tour left playing, with the accent `extractPalette.ts` derives from its
  cover, so the two halves agree.
- `main` was a full-window still shot from the demo state, offered as a
  candidate hero. Omkar took it: it is now the `hero` scene (see below).
- The Stop hook blocks a session's stop once and never again. A session that
  stops mid-task, or whose change cannot affect how a screen looks, pays one
  extra turn, and is never stuck in a loop.

**Verified.** Typecheck is clean. The hook was pipe-tested in seven cases:
stale, repeat, `stop_hook_active`, outside the repo, a lowercase path,
garbage input, and nothing stale. `demos:real` ran against a stand-in page
that saves `av.eq.v2` every 250 ms the way the app does, and that rotated a
fake token during the run. The preset applied during the burst, both keys
came back byte-identical, the token was left at its rotated value, and
`--restore` ignored a stale token in a crafted snapshot. `demos:real` has
not been run against the real app.

**Omkar's answers, and what they changed.**

1. *Flat curve:* he wants to see AI Enhance moving the bands. The diagnosis
   was not that the mix was balanced. Dumping the enhancer's band levels
   from a capture showed 2 kHz and up sitting under its activity floor
   (-72 dBFS a band): the loops at -14 LUFS are too quiet and dark for a
   gate tuned on loud masters, so those bands were skipped. The mix is now
   shelved up at the top, +9 dB at the bottom, and driven 8 dB into a
   look-ahead limiter: -9.0 LUFS, a normal master (`AUDIO.tone` and
   `AUDIO.master` in `preset.mjs`). With the enhancer fix below, the curve
   cuts the boomy lows 2-5 dB and lifts 630 Hz-1.25 kHz about 2 dB. That is
   near the enhancer's ±3 dB cap, so the tour
   chapter turns Enhance off and on again with the camera pushed in (a new
   `zoom` action) rather than exaggerating anything in the app. The
   track-memory seed now carries the shape and loudness this mix actually
   measures, since a recalled shape seeds the faders when Enhance comes on.
   Every visual sensitivity was scaled by 1/1.84 for the 5.3 dB louder mix;
   unscaled, the particles over-drove and the DJ chapter fell to about
   10 fps.
2. *Hero:* yes. The `hero` scene makes `hero.png`, and `npm run demos`
   derives the site's 2000×1250 `hero.jpg` from it. It cannot include the
   notch in the macOS menu bar, which is drawn outside the app's window;
   the tour shows the notch instead. `demos:real` now makes only the DJ
   stills.
3. *Covers:* he asked where `SOURCES.md` was; it sat in the uncommitted
   worktree. No objection raised.
4. *Length:* 60 s is fine. The tour is now 63 s with the longer AI chapter.
5. *DevTools port:* fine.
6. *Version:* ship it as 1.6.0.

Found on the way: the matcher subtracts a mean taken over active bands only, but its
target curve is mean-zeroed over all ten. With only the top octave gated,
which the code says is every Spotify stream, the other nine read about 3 dB
under the Reference target on average, so at strength 0.5 a band that
already matches is lifted about 1.5 dB. Omkar asked for it fixed:
`matchCorrection` in `enhanceProfiles.ts` now levels the target over the same
active bands, and `check:enhancer` pins it (the gated case measured a 1.497 dB
lift before the fix, 0 after). On the demo mix, the curve went from lifting
every band to cutting the lows and lifting the mids.

The tour recorder also changed: it records with x264 `ultrafast` and makes
the small file afterwards. Encoding the final file live repeated 1374 of
1613 frames on a busy machine.

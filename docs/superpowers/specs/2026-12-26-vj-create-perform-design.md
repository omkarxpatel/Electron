# VJ stage, Phase 2: create and perform

Follows `2026-12-25-vj-stage-design.md` (Phase 1), which stays binding: its
decisions D1–D10, anti-goals and verification rules apply here unchanged.

## Why

Omkar's request (2026-12-25, written before going offline for the night, so the
calls below are the controller's, recorded as rulings for him to check):

> a deep dive on the creation aspect … an intricate place where you have lots of
> customization and options for creating your dj venue and all the different
> types of visuals … maybe even add things like speaker placement and how it
> affects the audio you receive in your place in the concert … a very nice
> friendly but intricate and very customizable gui that allows users to add all
> sorts of different visual elements … and allows triggers for each (also allow
> users to tie different visual cues to keybinds so pressing a key will trigger
> that cue in real time) … record your real time cues and then save that so it
> plays next time … adjustable … modify timings from an editor like the
> timestamp thing … can be produced by humans or generated in real time by the
> ai (or a mix of both!!)

## What this changes in the roadmap

Phase 2 becomes **create and perform**. It pulls forward the cue timeline and
song memory (old Phase 3) and a light song map (old Phase 2: sections and tempo
learned while a track plays), and adds three things the old roadmap did not
have: live performance from pads and keys, the sound of the room, and a deeper
builder. Set lists stay Phase 4, output and hardware stay Phase 5, release
stays Phase 6.

## Goals (each usable on its own, in this order)

1. **Who runs the show.** Three sources of cues:
   - **AI**: the Phase 1 director, live from the music.
   - **Live**: you, now, from pads and keys.
   - **Recorded**: your takes, replayed by song.

   Each lane has a mode: **AI**, **You** or **Mix**. Mix is the default. In Mix
   the AI runs, and any cue of yours on that lane wins for as long as it is
   active, then the AI takes the lane back on the next beat. A one-click
   "Autopilot" (all AI) and "Hands on" (all You: the AI is silent, only your cues
   light anything) sit above the per-lane modes.
2. **Perform: pads and keybinds.** A pad grid where every pad is a cue you
   design:
   - **Target**: a lane (every fixture of a kind), a group you named, or one
     item.
   - **Look**: pattern, palette, level, speed, and screen content.
   - **Trigger**:
     - **Tap** runs for a length in beats;
     - **Hold** stays on while held;
     - **Toggle** stays on until pressed again;
     - **Shot** is one hit, for CO2, flame, sparks and confetti.
   - **Quantize**: off, next beat, or next bar.
   - **Key**: any key you bind by pressing it. Conflicts are shown. B, X, F,
     Esc and the arrow keys stay reserved, and keys never fire while you type
     in a field.

   A built-in bank of 16 pads covers every element type. You can add, edit,
   duplicate, reorder and delete pads, across 4 banks.
3. **Where are we in the song.** The stage knows the playing track and its
   position in milliseconds, from the main window's heard playback, and shows
   it in the HUD.
4. **Record and replay.** A Record button (and key) arms recording for the
   current track. Every pad press and release while armed is saved with its
   track time and beat. Takes are kept per track: a new take replaces or
   overdubs. When that track plays again, the active take replays at its times,
   under the lane modes above.
5. **Timeline editor.** The mockup's timeline (mockup L1354–L1572, Timeline and
   Inspector), for the current or any remembered track:
   - one row per lane;
   - section bands and a beat grid where learned;
   - your events as blocks: taps with their length, holds with their duration,
     shots as ticks.

   You can:
   - drag to move, snapping to beat, bar or off (Alt), and drag edges to
     resize;
   - double-click to add from a pad, and Delete to remove;
   - edit exact times in an inspector, as mm:ss.mmm and bar.beat;
   - zoom and scroll, and undo up to 50 steps.

   The playhead follows real playback. While paused, clicking previews the
   show at that time in the stage only.
6. **AI you can edit.** "Learn while it plays" saves the section changes, BPM
   and beat phase of each track as it plays: a light song map. The timeline
   shows them. "Write AI cues" bakes the director's auto cues for those
   sections into editable events, marked as AI, so a person can start from the
   AI's show and change it.
7. **More to build with.** New visual elements, each a real fixture kind in the
   fixture frame so hardware can follow later:
   - mirror ball with pin spots;
   - LED pixel bar;
   - PAR wash;
   - followspot on the DJ;
   - confetti cannon;
   - low fog.

   New structure: riser, catwalk, tower. Every item gets a name and an optional
   group. The item list can filter, collapse groups, and solo or mute an item
   in the preview.
8. **Sound in the room.** Speakers gain:
   - kinds: line array, sub, front fill, and delay tower;
   - per-speaker settings: aim, coverage, level, delay and (subs) polarity.

   A pure acoustic model estimates, for any spot:
   - level per band (sub, low, mid, high);
   - arrival times and which speaker arrives first;
   - the left/right image;
   - a clarity score with plain-language notes, for example "the delay towers
     arrive 22 ms late: set them to 31 ms".

   The plan view gets a heatmap (level or clarity) and a listener pin you drag,
   or one that follows the camera view. A "What you hear here" card shows the
   result. "Align delays" sets the tower delays from the geometry.
9. **End to end.** The capture harness drives perform, record, replay and edit.

## Non-goals for Phase 2

- No change to the app's real audio. The acoustic model is visual. Hearing the
  room (auralization) is a later phase.
- No Spotify seeking from the timeline.
- No set lists, no cueing across DJ transitions (Phase 4).
- No hardware output (Phase 5).

## Anti-goals (in addition to Phase 1's)

- No pad, take or AI cue can flash faster than the D8 cap unless Full-speed
  strobes is on.
- A corrupt or oversized store never crashes the stage. It loads defaults and
  says so, and a failed save says "Couldn't save: storage is full" rather than
  failing silently.
- A key bound to a cue never fires while focus is in a text field, select or
  slider.
- The main window does no new per-frame work. Position messages are a few per
  second.

## Decisions

**D11. Mixing is pure and sits before the fixture frame.** A new import-free
`src/stage/mixer.ts` takes the director's lanes, the active human cues (live and
replayed) and the lane modes, and returns the lanes plus per-item overrides.
`computeFixtures` gains an optional `overrides` input (item id → LaneLook). The
change is additive, so the frame's shape is unchanged and a hardware output
needs nothing new.

**D12. Targets.** `lane | group | item`. Groups are a free-text `group` field on
items. Targets resolve to item ids when a cue starts, so a renamed or deleted
item drops out cleanly.

**D13. A pad is data.**

```
PadCue {
  id, name, color,
  key: string | null,
  target,
  look: { pat, pal, lvl, content, speed },
  trigger: 'tap' | 'hold' | 'toggle' | 'shot',
  lengthBeats,
  quantize: 'off' | 'beat' | 'bar',
}
```

Stored in `av.stage.perform.v1` (banks of pads, and the lane modes).

**D14. A take copies its cues.** Each event is `{ tMs, beat, kind: 'on' | 'off'
| 'shot', cue: snapshot of the pad's target and look }`. Editing or deleting a
pad never breaks a recorded take. A song is:

```
SongDoc {
  v: 1, trackId, title, artist, durationMs, bpm, beatPhaseMs,
  sections: { tMs, id }[],
  takes: { id, name, source: 'human' | 'ai' | 'mix', events, createdAt }[],
  activeTakeId,
}
```

**D15. Track clock.** A new feed message:

```
{ kind: 'position', trackId, positionMs, atMs, isPlaying, durationMs }
```

It is sent on every heard-playback change and at 2 Hz. The stage
extrapolates from `atMs`.
- A jump of more than 1.5 s from the extrapolation is a seek. Events between the
  old and new positions do not fire. Holds active at the new position start.
- Paused fires nothing.
- A track id change in the last 3 s of a track is the early switch Spotify makes
  (see memory "spotify-moves-on-early"), not a seek.

**D16. Storage.**
- `av.stage.songs.v1` is one map keyed by track id, capped at 300 songs
  (least-recently-played dropped) and 4000 events per take.
- Everything is sanitized on load.
- Saves are debounced 500 ms and flushed on pagehide.
- A failed `setItem` shows a visible notice.

**D17. Acoustics is pure and checked.** `src/stage/acoustics.ts` is
import-free. Its checks are hand calculations:
- inverse square: −6.02 dB per doubling of distance;
- speed of sound 343 m/s, so 2.915 ms/m;
- coverage edge at −6 dB;
- air absorption on the high band only;
- band sums of uncorrelated sources add in power.

**D18. Layout.** The side panel becomes tabs: **Build | Perform | Sound**. The
timeline is a bottom dock across the canvas, opened from a Timeline button and
the T key. Output mode hides all of it.

**D19. New fixture kinds in the frame.**
- `mirrorball { rotDeg, spots: BeamState[] }`
- `pixelbar { pixels: Rgb[] }`
- `par { color, dimmer }`
- `followspot { beam: BeamState & { iris } }`
- `confetti { firing, ageS }[]`
- `lowfog { output }`

The scene draws them. The director gives each one sensible auto looks, so the
AI uses them too.

## Verification

Phase 1's rules apply:
- **Pure modules:** every pure module (`mixer`, `perform` timing,
  `trackClock`, `songs`/replay scheduling, `acoustics`) gets `check:stage`
  cases, written first and seen failing.
- **UI tasks:** every UI task runs the scratchpad browser harness (headless,
  muted, nothing audible). Zero console errors, with screenshots.
- **Each task:** each task ends with typecheck, `check:stage`, `vite build`,
  and the grep showing no three.js in the index chunk.
- **Phase end:** the phase ends with the capture e2e scene extended to perform,
  record and replay, then a whole-branch review.

# Spaces and settings: one home for every tool

**Date:** 2026-12-25
**Status:** Direction approved by the user on 2026-12-25: option C (one Tools button
opens a launcher, with ⌘K search), every setting with a visible description, and
restyled controls. This document was approved and built for v1.7.0, with one
recorded deviation: `useDjSession` was not lifted out of `SpotifySection`. The DJ
screen is portalled from `SpotifySection` (`createPortal`) into a host App renders
for the DJ space instead. Same outcome, one session and the DJ screen under the top
bar, with no session moved: its inputs come from contexts only `SpotifySection`
reads, and a second instance would drive Spotify against the first.
**Written for:** a builder picking this up cold.
**Mockups:** the design canvas "Electron — spaces & settings redesign" on claude.ai
(https://claude.ai/artifact/ReyQkvFBYgRgZ3nLoM7zCp). It has these boards: the home
screen (click Tools), Settings (click the categories), Controls, the three options,
and the file-by-file changes. Where this document and the mockups disagree, this
document wins.

---

## Intent

The app keeps gaining tools that could each be their own piece of software: the DJ,
Stems, and next a set of VJ tools being built in a separate session. So far each one
has added an icon to the top bar or a button inside another panel. The user wants
all of them in this one Electron app, sharing its audio engine, without their
buttons filling the home screen.

So each tool becomes a **space**: a full-window screen under the same top bar. A
single **Tools** button opens a launcher with one card per tool. The home screen
becomes the **Listen** card and stays as it is. The settings drawer, today a single
scroll of twelve folding sections, becomes a sheet with categories. Every setting in
it says what it does in a line under its name, and the controls are drawn as one
consistent set.

## Why now

Stems added a top-bar icon in 1.6.2. To reach the DJ today, you hover the library
button, find "What should follow this?", and widen the panel to a stage. VJ is next,
and every tool after it would repeat one of those two patterns. Settings have grown
the same way: many rows carry no explanation, and some explanations exist only as a
tooltip.

## Goals

1. Every tool is two clicks, or one shortcut, from anywhere. None of them puts a
   button on the Listen screen.
2. The top bar stays quiet: one Tools button, however many tools arrive.
3. Adding a tool later means adding one space entry and its screen. It gets a card
   in Tools. Nothing on Listen changes.
4. Settings are grouped by what they are about, one page at a time, with the
   visualizer still in view while you tune it.
5. Every setting says what it does, in a visible line under its name.
6. Toggles, sliders, choices and buttons look and behave as one set, in every state.
7. Nothing anyone relies on today goes missing or behaves differently, apart from
   where it is found.

## Non-goals

- Any change to the audio graph, the EQ, AI Enhance, the effects, the visualizers or
  the Stems separation itself. This is layout, navigation and settings copy only.
- The VJ screen. The VJ session adds its own space entry when its screen exists.
- A plugin system, lazy-loaded spaces, or spaces in separate windows.
- New settings, apart from the one that hides cards (Settings › Launcher).
- Renaming settings. Titles stay; descriptions are added under them.

## Anti-goals: what makes this a failure even if it ships working

- **A tool stops running because you looked away from it.** Auto DJ, Learn playlists
  and AI Enhance must keep going when you switch spaces. Their state lives in
  components on the Listen screen today (see Constraints), so unmounting Listen would
  stop them silently.
- **A control that was unreachable during Stems becomes reachable.** Today the whole
  top bar is hidden while Stems is open. Changing the input device, bypassing the
  chain or entering visuals-only mid-separation is a path nothing was built or
  tested for.
- **A warning disappears into a popover.** The closed pickers show a capture error,
  a busy System Audio button and "— disconnected" on a missing output. Folding them
  into one pill must not move any of those behind a click.
- **Tools so hidden that nobody finds them.** The Tools button carries the word
  "Tools", not only an icon, and is always in the top bar. Each card says what its
  tool does, and a running tool shows on the button.
- **A description that is wrong, or drifts.** A description that overstates or
  understates what a control does is worse than none; the repo's rule is that a
  control's label is honest. The rows and Tools search read one list of titles and
  descriptions, so they cannot disagree.
- **Settings change behaviour while moving.** Every row keeps its behaviour, title
  and stored key. The grouping, the frame, the controls' look and the descriptions
  change, and nothing else.

---

## Constraints

Things in the code that shape this, found while writing it (main at b20beba, 1.6.5).

- **Listen must stay mounted in every space.** `EqSection` hosts `useAiEnhancer`.
  `SpotifySection` hosts `useDjSession` (Auto DJ, Mix now, kills), the lyrics
  prefetch and the library overlay. The Stems screen already handles this by hiding
  `.main-area` with `display: none` (`App.css`, "Stems screen" section) rather than
  unmounting it, and passing `active={false}` so its loops stop drawing. Every
  non-Listen space must do the same.
- **The DJ view lives inside the library overlay today.** `SpotifyOverlay` has a
  `'dj'` view that renders `DjPanel`. The full-window stage is the same overlay panel
  with `wide` set (`HoverOverlayPanel`), the top bar tucked by `useChromePeek`, and
  the player bar not rendered. `djSession` is created in `SpotifySection` and passed
  down, so a DJ screen outside the overlay cannot reach it without lifting it.
- **Mix controls let go when the DJ view stops showing.** `handleDjShowing` and the
  `overlayOpen` effect in `SpotifySection` call `releaseMix()`. A kill latched on a
  screen you can't see is a band missing with nothing to say why. Keep that rule.
- **Stems gating already exists.** `stemsButtonState` in `audio/stemsMachine.ts`
  returns hidden (no Apple Silicon or macOS 15), disabled with a reason (no input,
  Live off, Learn running, Auto DJ on, a Mix now in progress) or ready. Reuse it; do
  not rewrite it.
- **Stems hides the top bar today.** `.app[data-stems='true'] .topbar` is
  `display: none`, so the device pickers, the wordmark's raw bypass, the logo's
  reload, visuals-only and the gear are all out of reach while Stems is open. The
  Stems screen has its own "Visual settings" and "Exit stems" chips. The player bar
  stays.
- **Visual profiles follow the screen.** `updateVisual` in `state/settings.ts` writes
  to `profiles.immersive` when `settings.immersive` is on and to `profiles.banner`
  otherwise. There is no way to edit the other profile without switching modes.
- **"Reset to defaults" resets more than visuals, but not everything.** `reset` in
  `state/settings.ts` is `setSettings(DEFAULT_SETTINGS)`. It puts back both visual
  profiles, the palette and custom colours, auto-tint, lyrics, kinetic lyrics, the
  album backdrop, track memory's two switches and background visuals. It also
  clears `systemCapture`, which `resolveSystemCapture` then reads as
  `'displayMedia'`, so a user on Auto goes back to Screen share. It does not touch
  the quality tier (kept by main's device profile), the queue mode
  (`av.queueMode.v1`), the menu bar options, auto-install, the Spotify sign-in, or
  what track memory has learned. Its tooltip ("Restores every visualizer setting")
  understates it. The separate "Reset" on `StageNotice` calls `resetActiveProfile`,
  which resets only the profile being edited.
- **Auto DJ and Learn can only be stopped from the DJ view.** `auto.setOn` is called
  only in `DjPanel`, and the Learn run's Stop lives in `LearnStatus` inside it. The
  app-wide `LearnPausedBanner` appears only once a run is paused.
- **The DJ session exists only while signed in.** `SpotifySection` mounts only after
  Spotify sign-in (`needsOnboarding` in `App.tsx` shows `SpotifyOnboarding`
  instead), so signing out tears down Auto DJ and the mix today. The top bar, and
  with it the Stems button, shows on the onboarding screen.
- **The pickers' notes live inside their menus on purpose.** The feedback warning,
  the 100% pin note, "Grant microphone access" and "No input devices" appear only
  with a dropdown open. A comment in `OutputDeviceSelector.tsx` records why: under
  the button they were "a lot of standing furniture".
- **Some explanations exist only as tooltips.** Most rows pass a `hint` that shows
  under the title, but Reconnect, Sign out, Hide to menu bar, Report a bug, Send
  feedback, the Auto level button and Reset to defaults explain themselves only in a
  `title` attribute. Sliders (Glow, Motion trail, Sensitivity, Smoothing, Density,
  Size, Width, Gap, Ambience) have no explanation at all.
- **Adding a setting needs no migration.** `av.settings.v3` is merged over
  `DEFAULT_SETTINGS` on load, with a validator per field that needs one (see
  `isBackgroundVisuals`). A new key needs a default and a validator, not a version
  bump.
- **`formatStateSummary` in `SettingsPanel.tsx` is the exhaustive switch** that fails
  the build when `UpdateState` gains a kind. It moves with the About page and must
  stay exhaustive, with no `default`.
- **The accent comes from one CSS variable.** `App.tsx` sets `--accent` from the
  palette, after the contrast floor in `shared/contrast.ts`. Controls that use it
  follow the palette for free; controls that hard-code amber would not.
- **⌘K and ⌘1 to ⌘4 are free.** The app's own shortcuts are ⌘, (Settings), ⌘Q, ⌘F
  in the track list, ⌘⇧P (perf overlay) and the View menu's zoom and full-screen
  roles.
- **The tour script finds elements by aria-label, class and visible text**
  (`scripts/demos/tour.mjs`): `[aria-label="Settings"]`, a style button by its name,
  `[aria-label="Close settings"]`, `[aria-label="Visuals only"]`,
  `[aria-label="Open DJ suggestions"]`. Keeping those labels where they still make
  sense keeps most of the tour working.

---

## Approaches considered

Shown side by side on the canvas, in the row "Three ways to reach the tools".

- **A. Tabs in the top bar.** Tabs beside the wordmark, folded behind the current
  space's name until hovered (the user's first refinement). Cheapest to build, and
  switching is one click. But the tabs are a row of names to keep tidy as tools are
  added, and they hold about six before needing a More menu. Not picked.
- **B. Left rail.** Holds any number of tools with room for status. But it takes 66
  px from every screen, mostly from a 31-band EQ that is already tight, and it
  changes a layout the user is happy with. Not picked.
- **C. Tools launcher plus ⌘K (picked).** One button, however many tools. Each card
  has room to say what its tool does and what it is doing, and ⌘K reaches any tool
  or setting by name. Browsing takes two clicks, but ⌘1 to ⌘4 jump straight to a
  tool, so switching mid-set is one keystroke. The user picked the button as drawn:
  on the right of the bar, with no space name beside it.

---

## Design

### The spaces

| Space | Screen | Ships in this work |
|---|---|---|
| Listen | Today's home screen, unchanged | yes |
| DJ | Today's DJ stage | yes |
| Stems | Today's Stems screen | yes |
| VJ | Built by the VJ session | no: added with its screen |

No VJ card ships until there is a VJ screen. The mockup draws it greyed, "Not
available yet", only to show where it will go.

**Visuals only** also gets a card, but it is not a space. It is today's
visuals-only mode over Listen, entered as the Expand button enters it.

**State.** One discriminated union in `App.tsx` replaces `djStage` and the chrome
peek:

```ts
type Space = { kind: 'listen' } | { kind: 'dj' } | { kind: 'stems' };
```

The repo's convention is `kind` unions, not booleans. The VJ work adds its own
member.

**A small list of spaces** (for example `src/spaces/index.ts`) is the one place the
launcher, the shortcuts and Settings › Launcher read from. Each entry has:

- an id and a label;
- a one-line description for its card;
- an optional status line ("Auto DJ on");
- an availability: `{ kind: 'ready' }`, `{ kind: 'disabled'; reason }` or
  `{ kind: 'hidden' }`.

Listen is always ready. DJ is ready while signed in to Spotify, and otherwise
disabled with "Connect Spotify to use the DJ". Stems maps straight from
`stemsButtonState`. Keep it a plain array: it is not a plugin system.

**Before sign-in and after sign-out.** The Tools button shows on the onboarding
screen, because the Stems button does today. The DJ session is created only while
signed in, as now. Signing out ends Auto DJ and the mix, and if you are on DJ it
returns you to Listen.

**Entering and leaving.**

- Entering Stems calls `stemsSession.open()`, exactly what the Stems button does now.
  That call also drops the DJ stage first; with DJ as a space, that happens by
  leaving DJ. Leaving Stems calls `stemsSession.close()`, exactly what Exit stems
  does.
- **The Stems card is current exactly while the Stems machine is open.** If the
  machine closes itself (the separation can't keep up, or the model fails to load),
  the space returns to Listen. Derive this from `isStemsOpen(stems)` rather than
  keeping a second copy that can disagree.
- Leaving DJ calls `releaseMix()`, the same rule as closing the DJ view today. Auto
  DJ and Learn carry on.
- Every non-Listen space hides `.main-area` with `display: none` and passes
  `active={false}` to `EqSection`'s visuals, as Stems does today. Listen's
  components stay mounted throughout.
- Picking **Visuals only** from DJ goes to Listen (releasing the mix), then enters
  visuals-only. During Stems its card is disabled with "Leave Stems first", because
  visuals-only is out of reach during Stems today.

### The Tools launcher

**The button.** It sits on the right of the top bar, before the routing pill: a
four-square icon and the word "Tools", with `aria-label="Tools"` and
`aria-expanded`. It is always visible. While Auto DJ is on and you are not on DJ, a
small green dot shows on it, so a running DJ is never invisible.

**The popover.** Clicking the button opens a popover anchored under it, about 580 px
wide.

- At the top is a search field, "Search tools and settings", with a ⌘K hint.
- Under it is a two-column grid with one card per visible tool, in this order:
  Listen, DJ, Stems, Visuals only, then VJ when it ships.
- A card shows an icon, the tool's name, its one-line description and a status line.
  The status says what the tool is doing ("Auto DJ on", "Ready · sound runs about
  3 s late"), or why it can't open (the availability's reason, the same text the
  Stems button's tooltip uses today).
- The current space's card is marked "Current". Each card shows its shortcut.
- A disabled card is greyed and does nothing when picked. Its reason stays readable
  on the card.
- Hidden spaces get no card.

**Opening and closing.**

- Click the Tools button, or press ⌘K. ⌘K opens the popover with the search field
  focused.
- Picking a card switches to it and closes the popover. Esc, a click outside, the
  Tools button again, or ⌘K again close it.
- Arrow keys move between cards and results, and Enter opens the focused one.
- It opens with no animation beyond a short fade under Reduce Motion.

**Shortcuts.** ⌘1 to ⌘n pick the visible cards in order, wherever you are except in
visuals-only. A shortcut to a disabled card opens the launcher with that card
focused, so its reason can be read, and does nothing else.

**Search.** Typing filters the cards by name and description. Under them, it lists
matching settings, each shown as its category and title ("Visuals › Glow"). The
match runs on each setting's title and description. Picking a setting opens
Settings at its category, scrolls to the row, and highlights it briefly. The
settings come from the same catalogue the rows read (see Descriptions), so search
can never find a description the sheet doesn't show.

**Getting home.** Use the Listen card, ⌘1, or Esc (see Esc below).

### Each space's screen

**Listen.** Unchanged, apart from the strip controls below.

**DJ.**

- `DjPanel`'s stage layout fills the main area under the top bar. The visualizer
  strip stays below it. The player bar is not rendered, because its controls live
  in the Now playing deck, as on today's stage.
- The top bar no longer tucks away. Remove `useChromePeek`, `data-chrome-peek` and
  the `.app[data-dj-stage='true'] .topbar` rules. The screen loses the 56 px the
  tuck gave it; the user accepted that.
- `DjPanel` loses its narrow layout, its Shrink button and its `stage`/`onStage`
  props.
- **Lift `useDjSession` out of `SpotifySection`** to `AppContent`, or to a small
  provider beneath it, so the DJ screen and `SpotifySection` read one session.
  - All its inputs are already available in `AppContent`: the playlists and
    playback from the Spotify contexts, and everything else from `djBridge`.
  - Make one instance only. A second would drive Spotify against the first.
  - It must exist only while signed in (see "Before sign-in and after sign-out"
    above), not from launch.
- The DJ view's polling is gated by `whileShown(atWork, overlayOpenRef)` today. Gate
  it on the DJ space being visible instead.

**The library overlay** keeps library, search, queue, stats, albums and artists.
Remove its `'dj'` view, the "What should follow this?" button (`onOpenDj` in
`SpotifyLibrary`), the jump to the DJ view when the overlay opens with Auto DJ on,
and the DJ cases in `overlayMayClose`.

**Stems.**

- `StemsScreen` draws under the top bar. Its header goes: the "STEMS" title, the
  "Visual settings" chip and the "Exit stems" chip. Tools, the gear and Esc do those
  jobs. The delay pill stays. The player bar stays, as today.
- **While Stems is open, every top-bar control except Tools and the gear is
  inert.** That is the routing pill, the wordmark's raw bypass and the logo's
  reload. Each is shown dimmed and does not respond to clicks, with the tooltip
  "Leave Stems to change this". This keeps what you can reach during separation the
  same as today.

### The top bar

Left to right: the logo (reload on hover, unchanged), the wordmark (raw bypass,
unchanged), empty space, the Tools button, the routing pill, the gear.

Removed: the Stems icon button and the visuals-only button.

### The routing pill

The System Audio button, the input picker and the output picker become one pill:
`● BlackHole 2ch → Studio Display Speakers ▾`. Clicking it opens a popover holding
`AudioSourceSelector` and `OutputDeviceSelector` as they are, one above the other,
each with its own lists and rules (feedback conflict, the 100% pin, permission).

- **The pill's face shows what the pickers' faces show today, and nothing more:**
  - the capture error (today's `⚠ {error}`, as text on the pill or straight under
    it);
  - busy, while a capture starts;
  - "— disconnected", when the saved output is gone.

  The feedback warning, the 100% pin note, "Grant microphone access" and "No input
  devices" stay inside the popover, where they were put on purpose (see
  Constraints).
- The pill needs the two device names while the popover is closed. The pickers list
  devices only while mounted (`enumerateDevices` plus `devicechange` in an effect).
  So either keep both pickers mounted inside a closed popover, or give the pill its
  own small listing. This is the builder's choice.
- The dot's colour follows the capture state (live, idle, error).
- The pill and the Tools popover close each other: only one is open at a time.

### The visualizer strip

On hover the strip shows two small buttons at its top right:

- **Tune** opens Settings at Visuals.
- **Expand** enters visuals-only mode, replacing the top-bar button. It keeps
  `aria-label="Visuals only"`.

Both fade with the pointer, using the same cursor-idle flag that hides the
immersive chips (`cursorIdle` in `App.tsx`). Both show when focused from the
keyboard.

### The settings sheet

A sheet docked to the right of the window, about 780 px wide, inset 12 px from the
edges, over whatever is behind it. The left part of the window, including the
visualizer strip, stays visible. A rail of categories runs down its left edge, and
one page at a time shows on its right. Under the page's title, a line says what the
page is for. The page scrolls; the rail and the title stay put.

- **Opening:** the gear, ⌘, and the macOS app menu (`appEvents.onPreferences`, as
  today) open it at the last category viewed this session, or at Visuals the first
  time. Tune, the Settings chip in visuals-only mode and a setting picked in Tools
  search open it at their own category.
- **Closing:** the × button (keeps `aria-label="Close settings"`), Esc, or the gear
  again. The gear keeps `aria-label="Settings"`.
- **Categories and what moves into them:**

| Category | Rows, all reused as they are |
|---|---|
| General | Notch HUD, Launch at login, Hide to menu bar (`MenuBarSection`) |
| Audio | System audio capture (`SystemCaptureRow`); Remember how tracks sound, Level-match tracks, Forget everything (Track memory) |
| Visuals | Strip / Full screen switch with Reset this look; Style; the style's own knobs (Particles, Scope, Bar shape); Motion; Palette; Auto-tint |
| Lyrics & display | Album art backdrop, Lyrics pane, Kinetic lyrics |
| Performance | `PerformanceSection`, `BackgroundVisualsRow` |
| Spotify | `QueueModeRow`; Reconnect, Sign out |
| Launcher | New: one switch per tool card |
| About | `AboutSection` (version, status, auto-install, check, report a bug, feedback); Reset to defaults |

  The rail groups them under small headings:
  - App: General, Audio, Visuals, Lyrics & display, Performance.
  - Connections: Spotify.
  - Tools: Launcher. Each tool can add its own page under this heading later.
  - Then About, on its own.

- **Visuals page.**
  - At the top, an **Editing: Strip | Full screen** switch replaces `StageNotice`.
    It starts on the profile that is on screen. Picking the other one edits that
    profile without changing modes. `updateVisual` and `resetActiveProfile` gain an
    explicit stage argument, and the page resolves the chosen profile for display.
  - **Reset this look** sits under that switch, as `StageNotice`'s Reset does
    today. It resets only the profile the switch names (`resetActiveProfile`).
  - Style becomes a grid of tiles. Each tile is a `<button>` with a small preview
    and the style's name as its visible text (the tour clicks styles by name).
  - Knobs that belong to one style still show only for that style, as today. Their
    group is headed with the style's name.
  - The palette becomes a grid of swatches, each with its name under it. Custom's
    three colours show only while Custom is picked, as today.
- **Reset to defaults** moves to About, under its own Reset heading. It keeps its
  label, today's behaviour (`reset`, which also restores `hiddenSpaces`) and
  today's two-step confirm. Only its explanation changes, from a tooltip that
  undersells it to a description of what it resets and what it keeps (text below).
  It is not relabelled "Reset all settings", because it leaves the quality tier,
  queue mode, menu bar options and auto-install alone.
- **Launcher page.** One switch per tool. Listen is shown locked on ("Always
  there"). Visuals only is always shown and has no switch. VJ gets its switch when
  it ships.
  - This is stored as a new setting, for example `hiddenSpaces: SpaceId[]`. Its
    default is empty, and it is validated against the known ids on load (unknown
    ids are dropped).
  - Hiding the space you are in returns you to Listen.
  - **DJ cannot be hidden while Auto DJ or a Learn run is on.** Their only off
    switches are on the DJ screen, a Learn run mutes the app, and the Stems card's
    reason "Turn off Auto DJ to use Stems" must point at something reachable. While
    either runs, DJ's switch is locked, and its description gives the reason ("Turn
    off Auto DJ first", "Stop the Learn run first"). Neither can start while DJ is
    hidden, since both start from the DJ screen.
- `av.settings.sectionsOpen` (the folding sections' memory) is no longer read.

### Descriptions

Every setting row shows a description under its title, always visible, never only
in a tooltip.

**Rules for writing one:**

- Say what changes for the listener, not how the code does it.
- Name any cost: GPU, battery, a delay in the sound.
- Say when it applies, if not at once ("Applies the next time capture starts", "Full
  screen only").
- Don't repeat the title.
- A locked control gives its reason in its description.

**Where they live.** Keep one catalogue of every setting's id, category, title and
description, for example `src/settings/catalog.ts`. The rows read their title and
description from it, and so does Tools search.

- Existing `hint` texts move into the catalogue word for word.
- Tooltips that held the only explanation become descriptions, and the duplicate
  `title` attribute goes.
- Some rows already change their hint with the choice: System audio capture,
  Background visuals, Add to queue and Install updates automatically. They keep that
  behaviour: the description is an optional lead sentence followed by the existing
  per-option hint. The catalogue holds a general line for search.

**The texts.** The mockup carries all of them; these are the new or changed ones.
Rows not listed keep their current hint as their description.

| Row | Description |
|---|---|
| Editing: Strip / Full screen | The strip under the EQ and the full-screen visuals each keep their own look. Pick which one the controls below change. |
| Reset this look | Puts only the strip (or full-screen) look back to its defaults. The other look and every other setting stay. |
| Style | How the music is drawn. Some styles add their own controls below. |
| Density (Particles) | How many particles, as a multiple of what fits the screen. |
| Size (Particles) | How big each particle is, without changing how many. |
| Density (Scope, Expanse) | How much of the waveform is plotted. Lower is sparser and lighter on the GPU. |
| Resolution (Bloom, Nova) | How smooth the outline is: faceted at the low end, smooth at the high end. |
| Ambience | How bright the glow around the edges of the window is. 100% is the tuned level; 0 turns it off. Full screen only. |
| Width | How wide each bar is. |
| Gap | The space between bars. |
| Glow | How much the shapes glow. The higher it goes, the more GPU it costs. |
| Motion trail | How long movement leaves a trail behind it. 0 is no trail. |
| Sensitivity | How strongly the visuals react to the music, as a straight multiplier. |
| Sensitivity (trim), Auto level on | How strongly the visuals react. Auto level evens loudness out song to song first, and this trims on top. |
| Smoothing | How calm the motion is. Higher is smoother and slower to react. |
| Palette | The colours the visualizer and the app's accents use. |
| Custom colours | The three colours of the Custom palette, from bass to treble. Click one to change it. |
| Auto-tint from album art | Takes colours from the playing song's cover instead of the palette above. |
| System audio capture | How the app listens to what your Mac plays. + the existing per-option hint |
| Remember how tracks sound | Keeps each song's tone, so AI Enhance corrects it from the first second next time. Stores no audio. + the existing count and size |
| Level-match tracks | Evens out loudness between songs it has heard in full. Needs Remember how tracks sound. |
| Forget everything | Clears what track memory has learned. Songs are measured again for their first 20 s. |
| Quality | How sharp and smooth the visualizer draws. Lower saves battery and GPU. + the existing effect and origin lines |
| Hide to menu bar | Hides the window and the dock icon. Audio, EQ and Spotify keep running. |
| Reconnect | Sign in again if playlists stop loading. |
| Sign out | Disconnects this account and clears its sign-in from this Mac. |
| Report a bug | Opens a pre-filled GitHub issue in your browser, with your app version already in it. |
| Send feedback | Opens a pre-filled GitHub issue to suggest an idea. |
| Reset to defaults | Puts both looks, the palette, lyrics and display, track memory's switches, background visuals, system audio capture and which tools show in Tools back to their defaults. Quality, the menu bar, Spotify and update choices stay, and so does what track memory has learned. |

If the builder finds a row whose real behaviour differs from its text here, the code
wins and the text is corrected. That check is part of the work, not an afterthought.

### Controls

One set of controls, used by the sheet and the launcher, drawn on the Controls board
with every state. They live together, for example in `src/components/settings/`.

- **Setting row.** Title, description, optional meta line (Quality's effect and
  origin), control on the right. Rows sit in a rounded group card, with hairlines
  between them, a small heading above and an optional footnote below.
- **Switch** (40 × 24). Off, hover, on, focus and locked states. The whole row toggles
  it, not only the switch.
- **Slider.** A value pill shows the number with its real unit (px, %, ×), as the
  code formats it today. Min and max sit under the track. Arrow keys step,
  Shift+arrow steps ten, Home and End jump to the ends. Dragging enlarges the thumb.
  A slider labelled × stays a literal multiplier.
- **Segmented choice**, for two or three short options. The picked one is filled
  with the accent. Four or more options, or long labels, use radio rows instead.
- **Buttons.**
  - Secondary is the default.
  - Primary is used at most once in view.
  - Danger is for anything that throws something away (Forget everything, Sign out,
    Reset to defaults). Reset to defaults keeps its second click, shown as Cancel
    plus a filled Reset.
  - Busy and icon-only variants also exist.
- **Style tiles and palette swatches.** A preview plus a name, so a choice never
  relies on colour alone. The picked one has an accent ring.
- **Launcher cards** share the tiles' hover and focus states.

For every control:

- Focus is a visible 2 px ring (`:focus-visible`).
- Colours come from `--accent`, so they follow the palette and its contrast floor
  as the accents do today.
- Danger red and running green are fixed colours.
- Nothing animates under Reduce Motion beyond a fade.

### Esc

One Esc undoes one thing, in this order:

1. Close the Tools popover or the routing popover.
2. Close Settings.
3. Leave visuals-only.
4. Go back to Listen from any other space. From Stems this closes the separation,
   as Exit stems does.

On Listen with nothing open, Esc does nothing new.

### What does not change

- `EqSection` and everything in it (curve, bands, tone target, enhancer, meters,
  the effects bar).
- The right column (playlist, tracks, lyrics, collapse).
- `NowPlayingBar` and `ImmersiveLyrics`.
- Visuals-only mode itself.
- The notch HUD and the tray.
- The update banner, dialog and notice.
- The audio graph.
- Every stored setting except the one added.

---

## Release

- A `prompt` release: new UI, a new place for every control a user reaches for, and
  one new stored setting.
- Changelog, in the user's words:
  - One Tools button opens every tool; ⌘K searches tools and settings; ⌘1 to ⌘4
    jump straight to one.
  - Devices are one pill.
  - Visuals-only and Tune are on the visualizer strip.
  - Settings has categories, and every setting says what it does.
  - Hide tools you don't use in Settings › Launcher.
  - Reset to defaults is in About.

### Demo media

- **Automatic shots go stale:** hero, app-tour and the visualizer shots. Run
  `npm run demos:check`, then `npm run demos`. In `tour.mjs`:
  - The DJ chapter opens the library and clicks `[aria-label="Open DJ suggestions"]`.
    It must click `[aria-label="Tools"]`, then the DJ card by its visible text.
  - The full-screen chapter clicks `[aria-label="Visuals only"]`. It must hover the
    strip first.
  - The visualizers chapter should keep working if the labels above are kept, since
    style tiles keep their names as visible text.
  - Read the run's output for `✗ … FAILED` lines.
- **Real-session shots** (`dj-stage`, `dj-ai`) show the DJ stage's old chrome. Never
  run `npm run demos:real`; tell the user they are stale.
- README and `docs/index.html` copy that says "the Stems button", or explains
  reaching the DJ through the library, needs rewording.

## Verification

There is no test suite.

1. `npm run typecheck`.
2. `npm run check:devices`: the pickers move into a popover.
3. `npm run check:contrast` if any accent or lyrics rule in `App.css` moves.
4. `npm run capture -- --out <scratch dir>` and look at: Listen, DJ, Stems, the
   Tools popover (with and without a search), the routing popover, and each
   settings page.
5. Check that every catalogue entry has a non-empty description. A one-line
   assertion in the catalogue module is enough.
6. Run the app and walk through:
   - Turn Auto DJ on and go to Listen: the music carries on, the dot shows on
     Tools, the DJ card says Auto DJ is on, and ⌘2 goes back to DJ.
   - With Auto DJ on, the Stems card is greyed with today's reason, and ⌘3 opens the
     launcher on that card without entering Stems.
   - Enter Stems: the delay pill shows; the routing pill, wordmark and logo are
     inert; the player bar is there; the Visuals only card says "Leave Stems
     first". Esc brings normal sound straight back.
   - Latch a kill on DJ, then switch to Listen: the kill is released.
   - ⌘K, type "glow": Visuals › Glow is listed; picking it opens Settings at Visuals
     with the row highlighted.
   - Make the capture fail, and unplug the chosen output: the error and
     "— disconnected" show on the pill without opening anything.
   - With Auto DJ on, DJ's switch in Settings › Launcher is locked with its reason.
     With Auto DJ off, hiding DJ while on DJ goes back to Listen, and DJ's card
     leaves Tools.
   - Sign out of Spotify while on DJ with Auto DJ on: Auto DJ ends, you are back on
     Listen, and the DJ card reads "Connect Spotify to use the DJ".
   - Reset to defaults, from About, resets exactly what its description lists.
     Reset this look resets only the profile the switch names.
   - Each setting still changes what it did. The Strip / Full screen switch edits
     the profile it names.
   - Tab through a settings page: every control shows a focus ring, and sliders
     answer the arrow keys.
   - Reduce Motion on: the popovers fade without sliding.

## Left to the builder

- Whether the pill keeps the pickers mounted or lists devices itself.
- Exact widths, spacing, card icons and the popover's placement.
- How search ranks matches, beyond tools before settings.
- Whether `useDjSession` moves into `AppContent` or a provider under it.
- File names. `ToolsLauncher.tsx`, `RoutingPill.tsx`, `src/spaces/`,
  `src/settings/catalog.ts`, `src/components/settings/` and `SettingsSheet.tsx`
  with its pages are suggestions.
- Whether `SettingsPanel.tsx` is reshaped in place or replaced by a new file.
- The inert-control styling in Stems.
- What the DJ card's status line shows beyond "Auto DJ on" (the next track, if the
  session exposes it cheaply).

## My calls, for the user to check

- Visuals only is a card in Tools as well as Expand on the strip. From DJ it goes to
  Listen first; during Stems it is disabled with "Leave Stems first".
- ⌘1 to ⌘n follow the visible cards in order. A shortcut to a disabled card opens
  the launcher on that card.
- Tools search covers tools and settings from one shared catalogue, so the rows and
  the search can't drift.
- The DJ card's status and the dot on Tools are how a running Auto DJ stays
  visible.
- The narrow DJ view inside the library overlay is removed; DJ lives only in its
  own space (the user agreed).
- Visuals-only stays its own mode for now. Whether it joins VJ is decided when VJ
  exists (the user agreed).
- The VJ card ships with the VJ screen, not before.
- During Stems, the routing pill, the raw bypass and the reload are inert rather than
  hidden, so the bar does not jump when you enter Stems.
- The DJ screen keeps the top bar and loses the tuck-away.
- Settings opens at the last category viewed, not always at the top.
- The settings page for hiding tools is called Launcher, under a Tools heading in
  the rail.
- DJ cannot be hidden while Auto DJ or a Learn run is on, because their only off
  switches are on the DJ screen.
- The routing pill's face shows what the pickers' faces show today (capture error,
  busy, disconnected output). The feedback, pin and permission notes stay inside the
  popover, as an earlier change deliberately put them there.
- "Reset to defaults" keeps its label and behaviour and moves to About. Its
  description says exactly what it resets, including the system-capture choice,
  and what it keeps. It is not called "Reset all settings", because it isn't.
- "Reset this look" stays with the Strip / Full screen switch.
- Before sign-in, Tools still shows (Stems is reachable there today) and the DJ card
  is disabled with "Connect Spotify to use the DJ". Signing out ends Auto DJ, as it
  does now.
- Every description in the table above is mine, written from the code. Rows with an
  existing hint keep it word for word.

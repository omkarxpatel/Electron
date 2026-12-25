# Spaces and Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn DJ and Stems into spaces reached from one Tools launcher (⌘K, ⌘1–4), fold the device pickers into one routing pill, and rebuild Settings as a categorised sheet where every setting shows a description.

**Architecture:** Pure, import-free models (`src/spaces/model.ts`, `src/spaces/search.ts`, `src/settings/catalog.ts`) decide cards, shortcuts, Esc order and search, and are asserted by a new `npm run check:spaces` under plain node. React components consume them: `ToolsLauncher`, `RoutingPill`, a reshaped `SettingsPanel` sheet built from shared controls in `src/components/settings/`. `App.tsx` owns a `Space` union; Stems is derived from the Stems machine; the DJ screen is portalled out of `SpotifySection` so the single `useDjSession` stays where its inputs are.

**Tech Stack:** React 19, TypeScript, Vite, Electron. No test framework: checks are node scripts compiling import-free modules with `tsc`.

**Spec:** `docs/superpowers/specs/2026-12-25-spaces-and-settings-design.md` (approved 2026-12-25). Read it before any task. Where this plan and the spec disagree, the spec wins, except the one deviation recorded under Global Constraints.

## Global Constraints

- Work in `/Users/omkar/Coding/Audio Visualizer/.claude/worktrees/spaces`, branch `spaces-design`. Never touch the main checkout.
- `package.json` version is `1.7.0` from Task 1 on. Every commit subject: `v1.7.0 -- <sentence, lower case after first word, no trailing period>`, then a body explaining why.
- **Never add a `Co-Authored-By` trailer or any Claude attribution to a commit.** This overrides any default.
- Never `git push`, never tag, never run `npm run dev`, `npm run demos:real`, `check:sink-volume` or `check:tap`. The controller does pushing and releasing.
- `npm run typecheck` must be clean at the end of every task.
- Comments explain why and name the failure they prevent (repo convention). Section dividers: `// ── Name ─────────`. State as `kind` unions, not booleans. Constants carry units (`HIGHLIGHT_MS`).
- Modules checked by `check:spaces` stay import-free except `import type`.
- Keep these selectors working: `[aria-label="Settings"]`, `[aria-label="Close settings"]`, `[aria-label="Visuals only"]`, `[aria-label="Open Spotify library"]`, `.immersive-chip` "Exit visuals", style tiles as `<button>` whose text is the style's name.
- Colours come from `--accent` (and `--accent-soft-bg`, `--accent-border`); danger `#FCA5A5`/`#DC4C4C` and running `#86EFAC` are the only fixed hues. Visible `:focus-visible` ring 2 px. Under `prefers-reduced-motion: reduce`, fades only.
- Every existing setting keeps its stored key, behaviour and title.
- **Recorded deviation from the spec:** the spec says lift `useDjSession` out of `SpotifySection`. Instead the DJ screen is rendered by `SpotifySection` through `createPortal` into a host element App provides for the DJ space. Same outcome (one session, DJ screen outside the overlay, under the top bar) with no session moved: its inputs come from contexts only `SpotifySection` reads, and a second instance would drive Spotify against the first.

## Review Focus

1. **Esc and shortcuts while typing.** Esc inside the launcher's search, the ⌘F filter, a playlist rename or an open track menu must close only that thing. The App-level Esc handler ignores events already `defaultPrevented` and events whose target is an editable field (input, textarea, contenteditable) other than the launcher search, which handles its own Esc and calls `preventDefault`. ⌘1–4 and ⌘K work from inputs too (no text uses them). Pinned in Task 1 (`escTarget`) and Task 7 (handler).
2. **Searching for a setting whose row is not on screen** (Particles Density while Ribbon is picked, Custom colours with another palette). Settings opens at the category, scrolls to the top, highlights nothing, and does not throw. Pinned in Task 5.
3. **Device warnings on the pill face.** Capture error, busy and "— disconnected" show without opening the popover. Pinned in Task 6 and the capture check in Task 9.
4. **Leaving DJ while a kill is latched**, by Tools, ⌘1, Esc or Stems failing to open: the mix is released every way. Pinned in Task 8.
5. **A narrow window.** The sheet is `min(780px, 100vw - 24px)` wide and the launcher `min(580px, 100vw - 24px)`; nothing overflows the window at the app's minimum width. Pinned in Tasks 4 and 6.

---

### Task 1: Pure models and `check:spaces`

**Files:**
- Create: `src/spaces/model.ts`, `src/spaces/search.ts`, `src/settings/catalog.ts`, `scripts/check-spaces.mjs`
- Modify: `package.json` (script `"check:spaces": "node scripts/check-spaces.mjs"` after `check:contrast`; the version is already `1.7.0`)

**Interfaces — Produces:**

```ts
// src/spaces/model.ts
export type SpaceId = 'listen' | 'dj' | 'stems';
export type HideableSpace = 'dj' | 'stems';
export type ToolId = SpaceId | 'visuals';
export type Availability =
  | { kind: 'ready' }
  | { kind: 'disabled'; reason: string }
  | { kind: 'hidden' };
export interface ToolInputs {
  space: SpaceId;
  signedIn: boolean;
  stems: Availability;          // mapped by the caller from stemsButtonState ('enabled' -> 'ready')
  autoDjOn: boolean;
  hidden: readonly HideableSpace[];
}
export interface ToolCard {
  id: ToolId; label: string; description: string;
  status: string;               // what it is doing, or the disabled reason
  availability: Availability;   // never 'hidden' in the returned list
  current: boolean;
  shortcut: number | null;      // 1-based, visible cards in order
}
export const TOOL_ORDER: readonly ToolId[];   // ['listen', 'dj', 'stems', 'visuals']
export function toolCards(i: ToolInputs): ToolCard[];
export function cardForShortcut(cards: readonly ToolCard[], n: number): ToolCard | null;
export function sanitizeHiddenSpaces(v: unknown): HideableSpace[];
export function djHideLock(i: { autoDjOn: boolean; learnerActive: boolean }): { kind: 'free' } | { kind: 'locked'; reason: string };
export type EscTarget = 'launcher' | 'routing' | 'settings' | 'visuals' | 'space' | 'none';
export function escTarget(s: { launcherOpen: boolean; routingOpen: boolean; settingsOpen: boolean; immersive: boolean; space: SpaceId }): EscTarget;

// src/settings/catalog.ts
export type CategoryId = 'general' | 'audio' | 'visuals' | 'display' | 'performance' | 'spotify' | 'launcher' | 'about';
export const CATEGORY_LABELS: Record<CategoryId, string>;   // 'General','Audio','Visuals','Lyrics & display','Performance','Spotify','Launcher','About'
export interface SettingEntry { id: string; category: CategoryId; title: string; context?: string; description: string }
export const SETTINGS: readonly SettingEntry[];
export function settingById(id: string): SettingEntry;      // throws on unknown id: a typo must fail loudly in dev

// src/spaces/search.ts
export function searchTools(query: string, cards: readonly { label: string; description: string }[]): number[];   // indices, best first
export function searchSettings(query: string, entries: readonly SettingEntry[], labels: Record<string, string>): SettingEntry[];
```

Card copy (exact): Listen — "Home: the EQ, AI Enhance, effects, your library and lyrics.", status "Where you start". DJ — "Picks what plays next, says why, and mixes it in.", status `autoDjOn ? 'Auto DJ on' : 'Suggests what plays next'`, disabled when `!signedIn` with reason "Connect Spotify to use the DJ". Stems — "Splits the song into vocals, drums, bass and other as it plays.", status "Ready · sound runs a few seconds late" or the disabled reason. Visuals only — "The visualizer fills the window, with the lyric line.", status "Esc comes back", disabled with "Leave Stems first" when `space === 'stems'`. A current card's status is "Open now". `stems.kind === 'hidden'` removes the Stems card; `hidden` removes DJ/Stems cards; Listen and Visuals only are never removed.

Catalog ids, in order (category, title[, context]); descriptions are the spec's Descriptions table where listed, otherwise today's `hint` in `SettingsPanel.tsx` word for word, otherwise the Settings mockup's text:
`notchHud`, `launchAtLogin`, `hideToMenuBar` (general) · `systemCapture`, `rememberTracks`, `autoLevel`, `forgetTracks` (audio) · `visualStage` "Editing", `resetLook`, `waveformStyle` "Style", `particleDensity` "Density"/Particles, `particleSize` "Size"/Particles, `scopeDensity` "Density"/Scope, `scopeResolution` "Resolution"/Bloom, `scopeAmbience` "Ambience", `barWidth` "Width"/Bars, `barGap` "Gap"/Bars, `glow`, `trail` "Motion trail", `sensitivity`, `autoGain` "Auto level", `smoothing`, `spectralPosition` "Spatial spectrum", `palette`, `customColors` "Custom colours", `autoTint` "Auto-tint from album art" (visuals) · `albumArtBackdrop`, `showLyrics` "Lyrics pane", `kineticLyrics` (display) · `qualityTier` "Quality", `backgroundVisuals` "While you’re in another app" (performance) · `queueMode` "Add to queue", `spotifyReconnect` "Reconnect", `spotifySignOut` "Sign out" (spotify) · `hideDj` "DJ", `hideStems` "Stems" (launcher) · `checkUpdates` "Check for updates", `autoInstall` "Install updates automatically", `reportBug`, `sendFeedback`, `resetDefaults` "Reset to defaults" (about). Choice rows (`systemCapture`, `backgroundVisuals`, `queueMode`, `autoInstall`) hold a general line here; their per-option hints stay in the row.

- [ ] **Step 1: Write `scripts/check-spaces.mjs`** in the shape of `scripts/check-contrast.mjs` (tsc the three modules to a temp dir, import, `check(label, ok, detail)`, exit 1 on any failure). Assertions:
  - `toolCards` default (listen, signed in, stems ready, no hidden): ids `['listen','dj','stems','visuals']`, shortcuts `[1,2,3,4]`, Listen `current` with status "Open now".
  - `hidden: ['dj']` → ids `['listen','stems','visuals']`, shortcuts `[1,2,3]`; `cardForShortcut(cards, 2).id === 'stems'`; `cardForShortcut(cards, 9) === null`.
  - `stems: {kind:'hidden'}` → no Stems card. `stems: {kind:'disabled', reason:'Turn off Auto DJ to use Stems'}` → Stems card availability disabled and status equal to that reason.
  - `signedIn: false` → DJ disabled, reason "Connect Spotify to use the DJ".
  - `space: 'stems'` → Visuals only disabled "Leave Stems first"; Stems current.
  - `autoDjOn: true, space: 'listen'` → DJ status "Auto DJ on".
  - `sanitizeHiddenSpaces(['dj','dj','listen','vj',3,null])` deep-equals `['dj']`; non-array → `[]`.
  - `djHideLock`: Auto DJ on → locked "Turn off Auto DJ first"; learner active → locked "Stop the Learn run first"; neither → free.
  - `escTarget` order: launcher > routing > settings > visuals > space(non-listen) > none (one assertion per level, each with every lower level also true).
  - `searchSettings('glow', SETTINGS, CATEGORY_LABELS)[0].id === 'glow'`; `'resolution'` finds `scopeResolution`; `'  GLOW '` same as `'glow'`; `''` returns `[]`; a title match ranks above a description-only match (`'lyrics'` → `showLyrics` before `kineticLyrics`); multi-term `'auto tint'` finds `autoTint`.
  - `searchTools('dj', cards)` puts the DJ card first.
  - Catalog: ids unique; every `description.trim().length > 0`; every `category` in `CATEGORY_LABELS`; `settingById('nope')` throws.
- [ ] **Step 2: Run** `npm run check:spaces` → FAIL (modules missing).
- [ ] **Step 3: Implement the three modules** to the interfaces above. Search: lower-case, split on whitespace, every term must occur in `title + context + description + category label`; score title-prefix 3, title-contains 2, otherwise 1, summed over terms; ties keep catalog order.
- [ ] **Step 4: Run** `npm run check:spaces` → all `ok`, exit 0. Run `npm run typecheck` → clean.
- [ ] **Step 5: Commit** `v1.7.0 -- Add the spaces model, settings catalogue and check:spaces` (body: why the models are import-free and what the check guards).

### Task 2: Settings store — `hiddenSpaces` and editing either look

**Files:** Modify `src/state/settings.ts`.

**Interfaces:**
- Consumes: `sanitizeHiddenSpaces`, `HideableSpace` from Task 1.
- Produces: `SharedSettings.hiddenSpaces: HideableSpace[]` (default `[]` in `DEFAULT_SETTINGS`, validated in `load()` with `sanitizeHiddenSpaces`); `export type StageKey` exported; `updateVisual(key, value, stage?: StageKey)`, `resetActiveProfile(stage?: StageKey)` — `stage` omitted keeps today's behaviour (the on-screen profile); `resolveSettings` already exported — also return `resolveFor(stage: StageKey): ResolvedSettings` from `useSettings` (memo-free helper is fine).

- [ ] **Step 1:** Add the field, default, validator and optional `stage` parameters. A bad stored `hiddenSpaces` must not drop other settings (same pattern as `systemCapture`).
- [ ] **Step 2: Run** `npm run typecheck` → clean; `npm run check:spaces` → still ok.
- [ ] **Step 3: Commit** `v1.7.0 -- Store which tools are hidden, and let Settings edit either look`.

### Task 3: Shared settings controls

**Files:** Create `src/components/settings/controls.tsx`, `src/components/settings/settings.css` (imported by `controls.tsx`).

**Interfaces — Produces (all named exports):**

```ts
SettingGroup({ title?: string; foot?: string; children })                 // heading, rounded card, hairlines between rows, footnote
SettingRow({ id: string; title?: string; description?: ReactNode; meta?: string; locked?: boolean; control: ReactNode; highlighted?: boolean })
  // title/description default to settingById(id); renders data-setting-id={id}; whole row clickable when control is a Switch
Switch({ checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean })        // role="switch", 40×24
SettingSlider({ id: string; title?: string; description?: string; value: number; min: number; max: number; step: number;
  format?: (v: number) => string; onChange: (v: number) => void; trailing?: ReactNode; disabled?: boolean })
  // native <input type="range"> styled; value pill; min/max labels formatted with `format`
Segmented<T extends string>({ value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string })   // role="radiogroup"
SettingButton({ children; onClick; variant?: 'secondary' | 'primary' | 'danger'; busy?: boolean; title?: string })
ConfirmButton({ label: string; confirmLabel: string; onConfirm: () => void; armedDescription?: string })   // two-step danger: Cancel + filled confirm
StyleTiles<T extends string>({ value: T; options: { id: T; label: string }[]; onChange: (v: T) => void })  // <button role="radio">, preview + visible name
PaletteSwatches({ value: PaletteId; onChange: (v: PaletteId) => void })    // every PALETTE_IDS entry, gradient from PALETTES stops, name under it
```

Look and states: as the Controls board on the canvas and the spec's Controls section (row padding 14×18, group radius 14, control radius 9, value pill accent-soft, slider fill gradient to `--accent`, thumb white with accent ring, arrow/Shift+arrow/Home/End via the native range).

- [ ] **Step 1:** Implement the components and CSS. Style-tile previews may reuse the CSS-gradient thumbnails from the Settings mockup.
- [ ] **Step 2: Run** `npm run typecheck` → clean (components unused yet is fine).
- [ ] **Step 3: Commit** `v1.7.0 -- Add the settings controls: rows, switches, sliders, choices, buttons, tiles and swatches`.

### Task 4: Settings sheet shell and every page except Visuals

**Files:** Modify `src/components/SettingsPanel.tsx`, `src/App.css` (settings-panel rules), `src/App.tsx` (new props only).

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `SettingsPanel` props gain `category: CategoryId; onCategory: (c: CategoryId) => void; highlight: string | null; autoDjOn: boolean; learnerActive: boolean; resolveFor; activeStage` and keep the existing ones. The rail: headings App / Connections / Tools / (blank), items per spec. Header: page title, page description line (texts from the Settings mockup), × with `aria-label="Close settings"`. Content scrolls; rail and header do not.

- [ ] **Step 1:** Replace `Section`, `StageNotice`, `readOpenMap`/`SECTION_OPEN_KEY` with the rail + one page. Rebuild General, Audio, Lyrics & display, Performance, Spotify, Launcher, About from the controls, every row through `SettingRow`/`SettingSlider` with catalogue copy. Keep `MenuBarSection`, `AboutSection`, `formatStateSummary` (exhaustive, no `default`), `PerformanceSection`'s effect and origin lines (as `meta`), `QueueModeRow`'s own store, `CAPTURE_HINTS`/`BACKGROUND_HINTS`/`QUEUE_MODE_HINTS` as per-option descriptions after the catalogue lead line.
- [ ] **Step 2:** About ends with a "Reset" group: `resetDefaults` via `ConfirmButton` calling `reset`; description = the spec's text exactly. The old `title` tooltip goes.
- [ ] **Step 3:** Launcher page: Listen row locked on ("Always there"), `hideDj` and `hideStems` switches writing `hiddenSpaces` via `update`. DJ's switch is disabled while `djHideLock(...)` is locked, with the lock's reason as its description. Stems row absent when Stems is unsupported (`window.api.stems.supported === false`).
- [ ] **Step 4:** Sheet width `min(780px, calc(100vw - 24px))`, inset 12 px, radius 18. Opening lands on `category`; App holds `category` state (initial `'visuals'`, kept for the session).
- [ ] **Step 5:** When `highlight` names a row on the page: `scrollIntoView({ block: 'center' })` and `data-highlighted` for `HIGHLIGHT_MS = 1500`. When it names no rendered row: scroll the page to the top, highlight nothing.
- [ ] **Step 6: Run** `npm run typecheck` → clean; `npm run check:spaces` → ok.
- [ ] **Step 7: Commit** `v1.7.0 -- Turn Settings into a sheet with categories, and describe every setting`.

### Task 5: Visuals page

**Files:** Create `src/components/settings/VisualsPage.tsx`; modify `src/components/SettingsPanel.tsx` to use it.

**Interfaces:** Consumes `updateVisual(key, value, stage)`, `resetActiveProfile(stage)`, `resolveFor(stage)`, `activeStage` (Task 2); controls (Task 3).

- [ ] **Step 1:** Group "Look being edited": `visualStage` `Segmented` Strip (`banner`) / Full screen (`immersive`), starting at `activeStage` each time the sheet opens; `resetLook` button resetting only that stage, description naming it ("strip" / "full-screen").
- [ ] **Step 2:** Group "Style": `StyleTiles` over today's 14 styles and labels (keep ids, e.g. `lissajous` → "Scope", `crystal` → "Bloom"). Then the style's own group, headed with its tile name: Particles (Density, Size), `BAR_STYLES` (Width, Gap), `RADIAL_STYLES` (Density, or Resolution for `CURVE_STYLES`; Ambience only when editing Full screen). Keep today's ranges and `format`s exactly.
- [ ] **Step 3:** Group "Motion": Glow, Motion trail, Sensitivity (title "Sensitivity (trim)" and the trim description while `autoGain` is on; the Auto level toggle as the slider's `trailing` chip, `aria-pressed`), Smoothing, Spatial spectrum. Group "Colour": `PaletteSwatches`, Custom colours (today's pickers, only while palette is `custom`), Auto-tint.
- [ ] **Step 4:** Searching `particleDensity` while Ribbon is the style: the page opens at the top with no highlight and no error (Review Focus 2). Verify by reading the highlight path: it must look the row up in the DOM, never assume it exists.
- [ ] **Step 5: Run** `npm run typecheck` → clean.
- [ ] **Step 6: Commit** `v1.7.0 -- Edit either look from the Visuals page, with styles and palettes as tiles`.

### Task 6: Tools launcher and routing pill components

**Files:** Create `src/components/ToolsLauncher.tsx`, `src/components/RoutingPill.tsx`, `src/components/topbar.css` (imported by both).

**Interfaces — Produces:**

```ts
ToolsLauncher({ open: boolean; onOpenChange: (open: boolean, focusSearch?: boolean) => void; focusSearch: boolean;
  cards: ToolCard[]; dot: boolean; onPickTool: (id: ToolId) => void; onPickSetting: (entry: SettingEntry) => void })
  // button: four-square icon + "Tools", aria-label="Tools", aria-expanded; green dot when `dot`
  // popover: search input (placeholder "Search tools and settings", ⌘K hint), 2-column cards with data-tool={id},
  // name, description, status, "Current", ⌘n; disabled cards greyed, aria-disabled, not pickable;
  // typed query: cards filtered with searchTools, then up to 8 settings from searchSettings shown "Category › [Context ›] Title";
  // arrows move focus, Enter picks; Esc in the field closes and preventDefault()s; outside click closes.
  // width min(580px, calc(100vw - 24px)).
RoutingPill({ open: boolean; onOpenChange: (open: boolean) => void; inert: boolean; children: ReactNode; face: { input: string; output: string; state: 'live' | 'idle' | 'error'; error: string | null; busy: boolean; outputMissing: boolean } })
  // face "● {input} → {output} ▾"; error text, busy and " — disconnected" render on/under the pill, not in the popover;
  // inert: dimmed, disabled, title "Leave Stems to change this"; popover holds `children` (the two pickers).
```

- [ ] **Step 1:** Implement both. Pickers stay mounted while the popover is closed (render children in a hidden container) so `enumerateDevices` keeps the face's names current — record this choice in a comment.
- [ ] **Step 2: Run** `npm run typecheck` → clean.
- [ ] **Step 3: Commit** `v1.7.0 -- Add the Tools launcher and the routing pill`.

### Task 7: Spaces in App — top bar, Stems under it, keys

**Files:** Modify `src/App.tsx`, `src/components/ChromeBar.tsx`, `src/components/StemsScreen.tsx`, `src/App.css`; read `src/audio/AudioSourceSelector.tsx`, `src/components/OutputDeviceSelector.tsx` (unchanged inside).

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 6.
- Produces for Task 8: `space: Space` (`type Space = { kind: 'listen' } | { kind: 'dj' } | { kind: 'stems' }`, stored base `listen | dj`, Stems derived from `isStemsOpen(stems)`); `enterSpace(id: SpaceId)`; `data-space` on `.app`; `djHost` state (`HTMLElement | null`) set by a `<div className="dj-space">` rendered while `space.kind === 'dj'`.

- [ ] **Step 1:** ChromeBar: logo, wordmark, spacer, `ToolsLauncher`, `RoutingPill` (holding `AudioSourceSelector` and `OutputDeviceSelector`), gear. Remove the Stems and visuals-only buttons and `StemsIcon`/`ExpandIcon`. In Stems: wordmark, logo reload and pill inert with "Leave Stems to change this"; Tools and gear live.
- [ ] **Step 2:** App: `enterSpace` — to `stems`: set base `listen`, `stemsSession.open()`; from `stems` to anything: `stemsSession.close()`; `dj` requires signed in. Picking `visuals`: base `listen`, then `update('immersive', true)`. Hiding the current space via `hiddenSpaces` returns to Listen. Signing out returns to Listen. Stems card availability from `stemsButtonState` (`enabled` → `ready`). Launcher `dot` = `autoDjOn && space.kind !== 'dj'`. Picking a setting in search: close the launcher, set `category` and `highlight` (cleared when the sheet closes), open the sheet.
- [ ] **Step 3:** CSS: `.app[data-stems='true'] .topbar` is shown again (only `.main-area` and `.viz-banner` stay hidden); `.app[data-space='dj'] .main-area { display: none }`; `.dj-space` fills the flex column like `.stems-screen`. StemsScreen loses its "STEMS" title, "Visual settings" and "Exit stems" chips; delay pill stays.
- [ ] **Step 4:** Keys, one window listener: ⌘K toggles the launcher with search focused; ⌘1–n → `cardForShortcut` (disabled → open launcher focused on that card; ignored in visuals-only); Esc → `escTarget` (skip if `defaultPrevented` or the target is an editable field). Remove the old Stems/immersive Esc effect. The launcher and the pill close each other.
- [ ] **Step 5: Run** `npm run typecheck` → clean; `npm run check:devices` → passes (pickers moved into a popover).
- [ ] **Step 6: Commit** `v1.7.0 -- Reach every tool from Tools, and keep the top bar on the Stems screen`.

### Task 8: DJ as a space

**Files:** Modify `src/components/SpotifySection.tsx`, `src/components/SpotifyOverlay.tsx`, `src/components/SpotifyLibrary.tsx`, `src/components/DjPanel.tsx`, `src/App.tsx`, `src/App.css`; delete `src/hooks/useChromePeek.ts`; find `overlayMayClose` and simplify it.

**Interfaces:** Consumes `djHost: HTMLElement | null` and `onLeaveDj: () => void` from App (Task 7). `SpotifySection` props lose `djStage`/`onDjStage`, gain `djHost`.

- [ ] **Step 1:** `SpotifySection` renders `createPortal(<DjPanel …/>, djHost)` while `djHost` is set; `DjPanel` always uses the stage layout (`data-stage="true"`), no Shrink button, no `stage`/`onStage`, no Esc capture listener, and its "← Library" back button is removed. Its `atWork` is gated on `whileShown(appAtWork, djVisibleRef)` where `djVisibleRef.current = djHost !== null`.
- [ ] **Step 2:** `releaseMix()` runs whenever `djHost` goes from set to null (covers Tools, ⌘1, Esc, Stems, sign-out) — keep the existing Stems effect. Remove `handleDjShowing`, `djShowingRef`, the overlay-close DJ handling and the `stage`/`djShowing` inputs of `overlayMayClose` (keep `latched` if kills can no longer be latched in the overlay — they can't, so remove the latch guard if it only served the DJ view; read it first).
- [ ] **Step 3:** `SpotifyOverlay` loses the `'dj'` view, `onDjShowing`, `djStage`, `onDjStage`, the open-into-DJ jump and `handleOpenDj`; `SpotifyLibrary` loses `onOpenDj` and its "What should follow this?" button (`aria-label="Open DJ suggestions"`). `djSession`/`learner`/`atWork` props go from the overlay if nothing else there uses them.
- [ ] **Step 4:** App: remove `djStage`, `useChromePeek`, `data-dj-stage`, `data-chrome-peek`; the player bar is hidden while `space.kind === 'dj'`. CSS: delete the `.app[data-dj-stage='true']` and `[data-chrome-peek]` rules and `.hover-overlay-panel[data-wide='true']` if `wide` is gone; `.dj-wrap[data-stage='true'] .dj-topbar` loses the 60 px traffic-light padding.
- [ ] **Step 5: Run** `npm run typecheck` → clean. Read every remaining `releaseMix` call site and confirm Review Focus 4.
- [ ] **Step 6: Commit** `v1.7.0 -- Give the DJ its own space under the top bar`.

### Task 9: Strip controls, demos, docs and release notes

**Files:** Modify `src/components/VisualizerBanner.tsx`, `src/App.tsx`, `src/App.css`, `scripts/demos/tour.mjs`, `scripts/capture.mjs`, `scripts/demos/manifest.mjs` (only if a new shot is added — none planned), `README.md`, `docs/index.html`, `CHANGELOG.md`.

- [ ] **Step 1:** VisualizerBanner: top-right Tune (opens Settings at Visuals) and Expand (`aria-label="Visuals only"`, enters visuals-only), shown on hover and `:focus-within`, hidden with the banner's cursor-idle state. The immersive Settings chip also opens Settings at Visuals.
- [ ] **Step 2:** `tour.mjs`: the visuals-only chapter hovers `.viz-banner` before clicking `[aria-label="Visuals only"]`; the DJ chapter clicks `[aria-label="Tools"]` then `[data-tool="dj"]`; drop the library/"Open DJ suggestions" steps.
- [ ] **Step 3:** Add capture scenes `check-tools` (launcher open), `check-settings-visuals`, `check-settings-about`, `check-dj-space`, `check-pill-error` (capture error on the pill face), each with a `prepare` that clicks into the state. These are for `--out` checks only; keep them out of `manifest.mjs`.
- [ ] **Step 4:** README and `docs/index.html`: reword any mention of the Stems button, reaching the DJ through the library, or the settings drawer's sections.
- [ ] **Step 5:** `CHANGELOG.md`: `## 1.7.0 (prompt)` at the top, user-facing bullets from the spec's Release section, most important first; run `node scripts/release-notes.mjs --check` → passes.
- [ ] **Step 6: Run** `npm run typecheck`, `npm run check:spaces`, `npm run check:contrast` → all pass.
- [ ] **Step 7: Commit** `v1.7.0 -- Put Tune and Expand on the strip, and update the tour, docs and notes`.

### Controller steps after Task 9 (not delegated)

1. `npm run capture -- --only check-tools,check-settings-visuals,check-settings-about,check-dj-space,check-pill-error,hero --out <scratch>`; look at every image.
2. `npm run demos:check`, then `npm run demos` for the stale automatic shots; look at `docs/media/`; commit media `v1.7.0 -- Reshoot the tour and screenshots for Tools and the new Settings`.
3. Whole-branch review subagent.
4. Message the VJ session; `git fetch origin --tags`; confirm `v1.7.0` is untaken; rebase onto `origin/main`; re-run typecheck and checks; `git push origin spaces-design:main`; message again; tag `v1.7.0` once no other release run is in progress; `node scripts/verify-release.mjs v1.7.0 --remote-only` after the workflow finishes.

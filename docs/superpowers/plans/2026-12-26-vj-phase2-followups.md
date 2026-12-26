# VJ Phase 2 follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the small honesty and polish items the Phase 2 reviews deferred, without changing any behaviour the Phase 2 checks pin.

**Architecture:** One batched task. Copy and CSS in the Stage window, one state lift in `StageApp`, and three small fixes in the songs store. No new modules and no schema change.

**Tech Stack:** React 19, TypeScript, the Stage window's CSS, `scripts/check-stage.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-26-vj-create-perform-design.md` (Phase 2). The items come from the Phase 2 ledger's deferred minors and the final review's parked findings.

## Global Constraints

Phase 2's Global Constraints all still bind, unchanged. The most relevant:
- Copy is plain sentences in sentence case, and every control has a visible one-line description.
- The pure modules stay import-free (`import type` only).
- `av.stage.songs.v1` keeps its schema. Saves stay debounced 500 ms with a 2 s max-wait and a pagehide flush.
- The full-storage notice's first sentence stays exactly "Couldn't save: storage is full."
- Nothing is persisted that Phase 2 kept session-only. Solo, mute, the listener pin, the heat mode and Follow the camera are never saved.
- Commit subjects are `v2.0.0 -- <sentence>`, with no attribution trailer.
- Every task ends with the four Phase 2 gates: typecheck, `check:stage`, `vite build`, and three.js absent from the index chunk.

## Review Focus

1. **A take that is swapped in mid-song.** A person who presses Write AI cues while the song plays expects to be told when the new cues start. The copy must match what `replay.ts`'s take-swap rule actually does.
2. **Returning to the Sound tab.** A person who placed the listener pin, switched to Perform and came back expects the pin, the heat mode and Follow the camera where they left them. On a different stage they expect a fresh start.
3. **Two storage notices at once.** A person whose saved shows were cut on load, and whose takes were then evicted on the first save, expects to see both.

---

### Task 1: Close the deferred honesty and polish items

**Files:**
- Modify: `src/stage/timeline/Inspector.tsx`, `src/stage/perform/RecordBar.tsx`, `src/stage/perform/PadEditor.tsx`, `src/stage/stage.css`, `src/stage/StageApp.tsx`, `src/stage/sound/SoundPanel.tsx`, `src/stage/songs.ts`, `src/stage/songStore.ts`, `scripts/check-stage.mjs`
- Do NOT modify: `replay.ts`, `mixer.ts`, `trackClock.ts`, `director.ts`, `src/spotify/*`, `src/App.tsx`.

**Interfaces:**
- Consumes:
  - `replay.ts`'s take-swap behaviour (read it; do not change it).
  - `fitSongsBudget` and its notice in `songs.ts` / `songStore.ts` (fix wave 117c482).
  - `emptyTargetLine` / `targetWhy` in `usePerform.ts`.
  - `StageApp`'s session-only preview state pattern (`{ stageId, solo, mute }`, Task 8).
- Produces: no new exports beyond what a state lift needs.

The items:
1. **Write AI cues mid-song.** Read how `replay.ts` treats a take that becomes active while the song plays past some of its spans. Add one plain sentence to the `#write-ai` description that says, truthfully, when the new cues start, for example from the next cue after where the song is.
2. **The dashed ring.** `RecordBar.tsx`'s hint explains the solid ring ("Pads it is playing have a ring around them.") but not the dashed `rep-lane` ring. Extend it with one sentence saying a dashed ring means an AI cue in the take is lighting that pad's kind of light.
3. **The disclosure has no affordance.** `#lane-modes-more` (`.lane-more > summary`) and the builder's `.side details summary` show no open/closed marker. Add one CSS marker for both, closed `▸` and open `▾`, in the summary's muted colour. Don't change the existing summary text.
4. **The Find box.** `#item-find` renders as a lighter grey square box, unlike the panel's other navy, rounded text inputs. Make it use the same input style.
5. **A pad whose group is gone.** The pad editor shows "No groups yet. Name one in the Build tab." (`#pad-no-groups`) beside "Nothing on this stage is in {group}.", and the two read as contradictory. While the pad's target-why line is showing, hide `#pad-no-groups`.
6. **The Sound tab forgets.** The listener pin, the heat mode and Follow the camera reset whenever the Sound tab unmounts.
   - Lift them into `StageApp` session state keyed by stage id, the same way solo and mute are.
   - They survive switching tabs and reset on a different stage.
   - They are never persisted.
   - A listener position outside the current room is clamped into it.
7. **Whitespace.** In `songs.ts`, restore `isObj = (v` (one space).
8. **Double stringify.** `fitSongsBudget` must not stringify the store a second time when it evicted nothing. A store with only protected takes left over budget must not pay for two stringifies on every save.
9. **Notices replacing each other.** In `songStore.ts`, an evict notice must not replace a pending load notice ("saved shows were cleared or cut"). Show both, one line each, in the order they happened. Neither is lost.

- [ ] **Step 1: Add the failing cases**
  - `songs: fitSongsBudget returns the input's own serialization when nothing is evicted`. It is a cheap, observable proxy for item 8: e.g. the returned `json` is identical to `JSON.stringify(store)`, and the store is the same object.
  - `songs: an evict notice and a load notice are both kept`. Write it only if the notice logic lives in a pure module. If it lives in the React store, cover it in the harness instead.
- [ ] **Step 2: Run `npm run check:stage`.** Expected: the new cases FAIL.
- [ ] **Step 3: Implement items 1–9.**
- [ ] **Step 4: Harness.** Use the scratchpad stage harness and a new driver `drive-p2-followups.cjs`, with zero console errors and warnings. Put screenshots in `stage-shots/p2-followups/`.
  - Item 1: `#write-ai`'s description has two sentences.
  - Item 2: the record bar's hint names the dashed ring.
  - Item 3: the open and closed markers are visible on both kinds of summary.
  - Item 4: `#item-find`'s computed background and border radius equal another text input's in the panel.
  - Item 5: a pad targeting a deleted group shows the why line and no `#pad-no-groups`.
  - Item 6: place the pin, set Level, go to Perform and back, and the pin, Level and Follow are unchanged. Switch stage and they reset. Reload and they reset.
  - Item 9: seed a store that triggers both notices and see both lines.
- [ ] **Step 5: Run the four gates.**
- [ ] **Step 6: Commit** with subject `v2.0.0 -- Say when written cues start and what a dashed ring means, and keep the Sound tab's spot`. A second commit for the store items 7–9 is fine: `v2.0.0 -- Keep both storage notices, and stringify the songs store once`.

# Driverless System-Audio Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make System Audio capture use a Core Audio process tap on macOS 14.2+, automatically and with no new user-facing choice, keeping `getDisplayMedia` and BlackHole working untouched.

**Architecture:** `SourceMode` is unchanged. `'system'` gains an internal mechanism discriminator resolved at runtime — tap where supported, `getDisplayMedia` otherwise or on any failure. A new universal Swift helper (`avtap`) owns the tap and its tap-only aggregate; `electron/captureTap.ts` supervises it and owns the crash record; the renderer opens the aggregate through the existing unchanged `getUserMedia({ deviceId })` call. The BlackHole `'device'` path is not touched.

**Tech Stack:** Swift 6 / CoreAudio / AudioToolbox (helper), TypeScript (Electron main + React renderer), Node check scripts, electron-builder.

**Spec:** `docs/superpowers/specs/2026-12-11-coreaudio-tap-capture-design.md`

## Global Constraints

- Taps require **macOS 14.2+**. `package.json` `minimumSystemVersion` is `"11.0"`, so the `getDisplayMedia` fallback is mandatory and must never be removed.
- `build/helpers/avtap` must be a **universal binary** (arm64 + x64). `build.mac.target` ships both and extraResources are copied verbatim per arch.
- The aggregate is **tap-only**: `kAudioAggregateDeviceSubDeviceListKey: []`. Adding the output device as a clock anchor exposes two input streams and Chromium reads the silent stream 0.
- The aggregate must be **public** (`kAudioAggregateDeviceIsPrivateKey: false`) and the tap must be **public** (`desc.isPrivate = false`). Chromium reads audio in a separate process; a private tap delivers silence.
- Exclude our own audio **by bundle-id prefix** `com.omkar.audiovisualizer.` over `kAudioHardwarePropertyProcessObjectList`, never by pid, and never the Electron main process (it has no CoreAudio object).
- Tap names use the prefix `AV Capture` followed by the owning helper pid. Sweeps destroy only matching names whose owner process is **not alive**.
- **Never `app.isPackaged`.** Use `process.defaultApp !== true`.
- The preload bridge returns `unknown`; types are declared once in `src/types/api.d.ts`.
- State is modelled as discriminated unions (`kind: '...'`), not booleans. Section dividers are `// ── Name ─────────`. Constants carry units in the name.
- Comments name the failure they prevent, in the house style.
- Commit subjects: `v1.5.12 -- <subject>`, two hyphens, sentence case, no trailing period. **No `Co-Authored-By` trailer.**
- `CHANGELOG.md` heading for this release must be `## 1.5.12 (prompt)`.
- **Re-check the version before the first commit.** Another session ships from this
  repository concurrently: `v1.5.11` was tagged *during* the writing of this plan,
  which is why the target moved from 1.5.11 to 1.5.12. Run `git tag | sort -V | tail -3`
  before Task 1's commit and bump every `v1.5.12` here if it has been taken. Committing
  against a version that has already shipped publishes a release no client will ever see.
- There is no test suite. "Test" below means a `npm run check:*` assertion or `npm run typecheck`.

## Review Focus

- **A pending permission dialog must not trigger fallback.** Tap creation blocks on TCC; falling back on a timeout raises `getDisplayMedia`'s Screen Recording prompt on top of it — two dialogs from one button press. Covered in Task 4.
- **A tap that creates successfully and delivers silence must count as failure.** Byte counts, never callback counts: IOProcs fire at the correct rate with empty buffers. Covered in Task 2 and Task 7.
- **A second app instance must not sweep the first instance's live tap.** Running a second copy with `--user-data-dir` is routine here. Covered in Task 2.
- **macOS below 14.2 must never attempt a tap**, and System Audio must behave exactly as it does today. Covered in Task 4 and Task 7.
- **A SIGKILLed helper leaves a tap; the next launch must clear it before creating another.** This is the failure that silenced the machine on 2026-09-18. Covered in Task 3 and Task 7.

---

### Task 1: `check:tap` harness with failing assertions

**Files:**
- Create: `scripts/check-tap.mjs`
- Modify: `package.json` (add `"check:tap": "node scripts/check-tap.mjs"`)

**Interfaces:**
- Produces: a CLI that exits non-zero on any failed assertion, modelled on `scripts/check-sink-volume.mjs`.

- [ ] **Step 1: Write the harness with its assertion list, all failing**

Assertions, each printing `PASS`/`FAIL` with a one-line reason:
```
tap-1  helper binary exists at build/helpers/avtap and is universal
tap-2  create emits an aggregate UID and the device exposes exactly 1 input stream
tap-3  reading the aggregate for 2s yields > 0 bytes and nilData === 0
tap-4  our own bundle-id prefix is absent from the captured process set
tap-5  SIGTERM destroys both tap and aggregate (tap list clean)
tap-6  SIGKILL leaks a tap; a subsequent create sweeps it before creating
tap-7  a foreign tap named "Other App Tap" survives every sweep
tap-8  a live tap owned by a running helper is NOT swept by a second helper
tap-9  frame delivery stops within 2s of the helper being killed mid-read
tap-10 the default INPUT device is unchanged after the aggregate appears
```

`tap-10` pins a behaviour that was measured, not designed: on macOS 26.4.1 the new
public aggregate was **not** adopted as the system default input. If a future macOS
changes that, the app would silently hijack whatever another application is recording
with, and nothing else here would notice.
Print the audible/mute warning banner at the top, in the style of `check-sink-volume.mjs`.

- [ ] **Step 2: Run it and confirm every assertion fails for the right reason**

Run: `npm run check:tap`
Expected: FAIL at `tap-1`, "build/helpers/avtap not found".

- [ ] **Step 3: Document the check in `CLAUDE.md`**

Add an item 10 to the verification list naming what it covers and that **it creates taps and can briefly mute the machine**, next to the existing `check:sink-volume` warning.

- [ ] **Step 4: Commit**

```bash
git add scripts/check-tap.mjs package.json CLAUDE.md
git commit -m "v1.5.12 -- Add the tap check before the tap, with every assertion red"
```

---

### Task 2: `avtap` Swift helper

**Files:**
- Create: `build/helpers/avtap.swift`
- Modify: `scripts/build-helper.sh`
- Reference (do not modify): `tools/coreaudio-tap-spike/tapprobe.swift`, which already contains working versions of every CoreAudio call below.

**Interfaces:**
- Produces, on stdout, one JSON object per line:
  - `{"kind":"ready","aggregateUid":string,"tapName":string,"inputStreams":number}`
  - `{"kind":"error","message":string,"osStatus":number|null,"permission":boolean}`
  - `{"kind":"swept","taps":number,"aggregates":number}`
- Accepts: `avtap run --mute|--no-mute --exclude-prefix <string>`, `avtap sweep`.
- `permission: true` distinguishes a TCC refusal from any other failure. Task 4 depends on this field.

- [ ] **Step 1: Add `tap-1` to green — build a universal binary**

Extend `scripts/build-helper.sh` to compile `avtap.swift` for `arm64-apple-macos11` and `x86_64-apple-macos11` and `lipo` them, exactly as it already does for `avvolume` and `avwindow`.

- [ ] **Step 2: Implement `avtap run`**

Sweep strays, build `CATapDescription(stereoGlobalTapButExcludeProcesses:)` with the excluded object list resolved by bundle-id prefix, set `name` to `AV Capture <pid>`, `isPrivate = false`, `muteBehavior` from the flag. Create the tap, then the tap-only aggregate. Emit `ready`. Install SIGTERM/SIGINT handlers that destroy aggregate then tap. Run the loop until signalled.

- [ ] **Step 3: Implement `sweepStrayTaps()` with the liveness rule**

Destroy a tap only when its name starts with `AV Capture` **and** the pid embedded in the name is not a live process. Print what it leaves alone and why.

- [ ] **Step 4: Run assertions tap-1 through tap-8**

Run: `npm run check:tap`
Expected: `tap-1` through `tap-8` PASS; `tap-9` still FAIL (no liveness detector yet).

- [ ] **Step 5: Commit**

```bash
git add build/helpers/avtap.swift scripts/build-helper.sh
git commit -m "v1.5.12 -- Add a helper that owns one tap and always hands it back"
```

---

### Task 3: `electron/captureTap.ts` — supervision and crash recovery

**Files:**
- Create: `electron/captureTap.ts`
- Modify: `electron/main.ts` (register IPC, call `sweepStaleTaps()` at startup), `electron/preload.ts`, `src/types/api.d.ts`

**Interfaces:**
- Consumes: the helper's JSON line protocol from Task 2.
- Produces:
  ```ts
  type TapState =
    | { kind: 'idle' }
    | { kind: 'starting' }
    | { kind: 'ready'; aggregateUid: string }
    | { kind: 'unsupported'; reason: string }
    | { kind: 'denied' }
    | { kind: 'failed'; message: string };

  window.api.captureTap.start(opts: { muted: boolean }): Promise<TapState>
  window.api.captureTap.stop(): Promise<void>
  window.api.captureTap.onState(cb: (s: TapState) => void): () => void
  ```
- `'denied'` and `'failed'` are distinct kinds. Task 4 branches on that difference.

- [ ] **Step 1: Write the crash record, before the tap is created**

A JSON file under `userData` holding the tap name and helper pid, written **before** spawning the helper and deleted on clean teardown. Mirror the ordering discipline and comment style of `electron/deviceVolume.ts`'s `restoreStalePin()`; name the failure in the comment.

- [ ] **Step 2: Implement `sweepStaleTaps()` and call it from app startup**

Run `avtap sweep` once before any window exists. This is the layer that covers "the app crashed and the user reopened it".

- [ ] **Step 3: Supervise the helper**

Spawn on `start`, parse JSON lines, map to `TapState`, SIGTERM on `stop` and on `before-quit`. **Never SIGKILL.** On helper exit without a stop request, emit `{ kind: 'failed' }` and do not restart — the renderer falls back.

- [ ] **Step 4: Verify typecheck and the existing checks still pass**

Run: `npm run typecheck && npm run check:tap`
Expected: PASS, `tap-9` still failing.

- [ ] **Step 5: Commit**

```bash
git add electron/captureTap.ts electron/main.ts electron/preload.ts src/types/api.d.ts
git commit -m "v1.5.12 -- Supervise the tap helper, and write the record before touching anything"
```

---

### Task 4: Mechanism selection in the renderer

**Files:**
- Modify: `src/audio/useAudioSource.ts`

**Interfaces:**
- Consumes: `window.api.captureTap` from Task 3, `systemCapture` from Task 6.
- Produces:
  ```ts
  type SystemMechanism = { kind: 'tap'; aggregateDeviceId: string } | { kind: 'displayMedia' };
  ```
  exported alongside `SourceMode`, which is **unchanged**.

- [ ] **Step 1: Implement `resolveSystemMechanism()` in the documented order**

1. setting is `'displayMedia'` → `displayMedia`
2. macOS < 14.2 → `displayMedia`
3. `captureTap.start()` → on `'ready'`, resolve the aggregate's Chromium `deviceId` by label (the same name-matching `useCaptureCompensation` already does, since Chromium ids are per-origin salted hashes) → `tap`
4. `'denied'` or `'failed'` → `displayMedia`, reason logged

**`'starting'` is not a failure.** Do not time out into fallback while the TCC dialog is open, or the user gets a Screen Recording prompt stacked on top of the System Audio one. Only a terminal `'denied'`/`'failed'` falls back. Comment this with the failure it prevents.

- [ ] **Step 2: Open the tap aggregate through the existing call**

For `kind: 'tap'`, call the existing `getUserMedia({ audio: { deviceId: { exact } , echoCancellation:false, noiseSuppression:false, autoGainControl:false } })`. Do not introduce a second acquisition path. `mode` stays `'system'`, so `useCaptureCompensation` keeps returning 0 and `useSinkVolumePin` keeps skipping — both already correct for a tap.

- [ ] **Step 3: Recreate the tap on a Live toggle**

`useSystemAudio(mute)` destroys and recreates when the mechanism is `tap` and `mute` changed. Today the same toggle re-runs `getDisplayMedia` and can re-prompt, so recreation is not a regression.

- [ ] **Step 4: Verify**

Run: `npm run typecheck && npm run check:devices`
Expected: PASS. `check:devices` must stay green — it mounts the real hooks.

- [ ] **Step 5: Commit**

```bash
git add src/audio/useAudioSource.ts
git commit -m "v1.5.12 -- Pick the tap when the Mac has one, and fall back when it does not"
```

---

### Task 5: Frame-delivery liveness

**Files:**
- Create: `src/audio/useCaptureDelivery.ts`
- Modify: `src/audio/useAudioSource.ts`

**Interfaces:**
- Produces: `useCaptureDelivery(stream: MediaStream | null, enabled: boolean): boolean` — false when no frames have arrived for `DELIVERY_STALL_MS`.

- [ ] **Step 1: Write the detector against frame count, not amplitude**

Measured 2026-12-11: during real silence the aggregate delivered its full frame rate with peak exactly 0.00000. **Amplitude is useless as a liveness signal; frame count is content-independent.** Count frames on the existing analyser path; do not add a second AudioWorklet.

`const DELIVERY_STALL_MS = 3_000;`

- [ ] **Step 2: Route a stall into the existing re-acquire**

A tap-backed `'system'` capture can re-acquire with no picker, which is why this is worth having. Reuse the `RECOVERY_BACKOFF_MS` ladder already in `useAudioSource`; do not write a second one.

- [ ] **Step 3: Make `tap-9` pass**

Run: `npm run check:tap`
Expected: all of `tap-1` … `tap-9` PASS.

- [ ] **Step 4: Commit**

```bash
git add src/audio/useCaptureDelivery.ts src/audio/useAudioSource.ts
git commit -m "v1.5.12 -- Notice when the capture goes quiet in the way only a dead tap can"
```

---

### Task 6: The `systemCapture` setting and its control

**Files:**
- Modify: `src/state/settings.ts`, `src/components/SettingsPanel.tsx`

**Interfaces:**
- Produces: `systemCapture: 'auto' | 'displayMedia'`, **resolved at read time, default `'displayMedia'`, never written unless the user changes it.**

- [ ] **Step 1: Add the setting without persisting its default**

Writing `'displayMedia'` eagerly on first run would mean a later flip of the default to `'auto'` reaches nobody, because every existing user would hold a stored value. Comment that.

- [ ] **Step 2: Add the control to `SettingsPanel`**

The escape hatch has to be reachable **while audio is broken**, so it needs a real control, not just a key in `av.settings.v3`.

- [ ] **Step 3: Verify**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/state/settings.ts src/components/SettingsPanel.tsx
git commit -m "v1.5.12 -- Let the new capture be switched off from inside a broken session"
```

---

### Task 7: Ship it

**Files:**
- Modify: `package.json` (`build.extraResources` filter, version), `CHANGELOG.md`, `CLAUDE.md`

- [ ] **Step 1: Add `avtap` to the packaged helpers**

`build.extraResources` currently filters `["avvolume","avwindow"]` — an explicit list, so a new helper that is not added here is silently missing from every shipped build.

- [ ] **Step 2: Bump version to `1.5.12` and write the changelog section**

Heading must be `## 1.5.12 (prompt)` — new permission, changed behaviour of something that works, and something a user should be able to skip. Write it in the user's words, as the existing entries are. Do **not** claim the "No input devices after System Audio" bug is fixed; that is a hypothesis until observed.

- [ ] **Step 3: Full verification sweep**

Run: `npm run typecheck && npm run check:tap && npm run check:devices && npm run check:loudness-tap && node scripts/release-notes.mjs --check`
Expected: all PASS. `check:loudness-tap` proves the compensation path was not disturbed.

- [ ] **Step 4: Hardware walkthrough — not automatable, must be done by hand**

- Permission prompt appears once; grant persists across a restart.
- Force-quit the app mid-capture; confirm audio works again after relaunch.
- Wake from sleep with a tap running (untested in the spike).
- A sample-rate change (untested in the spike).
- Confirm the `displayMedia` fallback still works with `systemCapture: 'displayMedia'`.

- [ ] **Step 5: Commit**

```bash
git add package.json CHANGELOG.md CLAUDE.md
git commit -m "v1.5.12 -- Ship the tap behind a switch, off until it has been lived with"
```

---

## Not in this plan

- **The launchd watchdog.** Deferred by decision on 2026-12-11; it is a precondition for flipping the default to `'auto'`, not for shipping off by default.
- **Flipping the default.** Blocked on the hardware walkthrough and on measuring whether the TCC grant survives an update — which cannot be known until a packaged build exists.
- **Per-app sound profiles**, and removing BlackHole or `getDisplayMedia`.

# Driverless system-audio capture with a Core Audio process tap

**Date:** 2026-12-11
**Status:** Proposed. Not approved, nothing built.
**Written for:** a builder picking this up cold.

---

## Intent

Replace the *mechanism* behind the app's existing System Audio capture with a Core
Audio process tap, chosen automatically on the macOS versions that support it, and
leave both existing capture paths working exactly as they are.

The user-visible change is the absence of things: no Screen Recording prompt, no
re-prompt on every start, no screen-capture pipeline running to deliver audio.
There is no new button and no new choice.

## Why now

Audio reaches the app two ways today. Both work. Both have a tax.

| Mode | Mechanism | Install cost | Permission | Known problems |
|---|---|---|---|---|
| `'device'` | `getUserMedia({ deviceId })` on BlackHole | user installs BlackHole, re-points system output in System Settings | none | the macOS volume slider can no longer reach the sink, so `deviceVolume.ts` pins it and `useCaptureCompensation` adds back up to 64 dB — a whole family of landmines documented in CLAUDE.md |
| `'system'` | `getDisplayMedia` + Electron `loopbackWithMute` | none | **Screen Recording, re-asked every time capture starts** | "No input devices" after System Audio → Disconnect (open bug); no recovery path, because re-requesting pops the picker; needs `video: true` purely to get audio, and the video track is immediately thrown away |

A process tap is a third mechanism with the *same semantics* as `'system'` — capture
everything the OS plays, silence the captured sources, play our processed signal out
— and it is better on every axis that matters:

- One **System Audio Recording** grant instead of a Screen Recording prompt on every start.
- No ScreenCaptureKit video pipeline running to deliver audio.
- Re-acquirable without a picker, so it can use the device-return and stall-recovery
  machinery that `'system'` mode is currently locked out of.
- Exact process exclusion, by bundle ID on macOS 26+.

It is already proven in this repository. `tools/coreaudio-tap-spike/` verified, on
macOS 26.4.1 / Electron 33.4.11:

| Capability | Result |
|---|---|
| Tap creation, no driver, no reboot | works |
| Aggregate visible in Chromium `enumerateDevices()` | yes |
| Audio through `getUserMedia` | **peak 0.8545** — exact match for the 28000/32768 test tone, so bit-accurate |
| Mute sources while still capturing (`CATapMuted`) | yes, captures at 0.8545 while silencing output |
| Exclude a process | yes, excluded process absent at peak 3e-11 |
| Mute restored on clean teardown | yes |

The spike's own framing question was *"can a tap replace BlackHole through the app's
existing `getUserMedia({ deviceId })` path, unchanged?"* The answer it recorded is yes.

---

## Goals

1. System Audio capture works on macOS 14.2+ with no Screen Recording permission and
   no repeat prompts.
2. The BlackHole path is untouched — not its behaviour, not its code, not its tests.
3. `getDisplayMedia` remains the working fallback for macOS 11 through 14.1.
4. The user makes no new choice. Selection is automatic, and failure falls back
   silently to what works today.
5. A crash can never leave the machine silent for more than a few seconds, and never
   past the next login.

## Non-goals

- Removing BlackHole support, or reducing what it can do.
- Removing the `getDisplayMedia` path.
- Per-app sound profiles or per-process capture. Taps make these possible; they are a
  separate project.
- Any change to the audio graph, EQ, enhancer, effects, visualizer or DJ.
- Signing or notarizing the app. It stays unsigned, per the standing decision.

## Anti-goals — what makes this a failure even if it ships working

1. **Any path where a crash leaves the user's Mac silent with no self-recovery.**
   This is the entire risk of the project, and it has already happened once, on
   2026-09-18, during the spike.
2. **A capture path that reports healthy and delivers silence.** Two known shapes
   here: the stream-0 trap and the leaked aggregate. "The device enumerates" and
   "the track is live" are both things that stay true while nothing is delivered.
3. **Wrong levels.** If a tap-backed capture is ever classified as a `'device'`
   loopback, `useCaptureCompensation` adds back up to 64 dB of BlackHole attenuation
   that never happened. Nothing errors; the visuals, the EQ activity bars, the
   loudness tap and level matching are simply all wrong.
4. **Destroying another application's tap.** Zoom, Audio Hijack, Loopback and every
   screen recorder create taps now.

---

## Constraints

- **macOS 14.2+ for taps.** `package.json` sets `minimumSystemVersion: "11.0"`, so a
  real share of supported systems cannot use this. A fallback is mandatory, not a
  nicety.
- **CoreAudio needs native code.** This is a Swift helper under `build/helpers/`,
  alongside `avvolume.swift` and `avwindow.swift`, spawned by main. It must be a
  **universal binary** — `build.mac.target` ships x64 as well as arm64 and
  extraResources are copied verbatim per arch.
- **Tap-only aggregate.** Do not wire the output device in as a sub-device to anchor
  the clock, the way Apple's sample does. That produces two input streams; Chromium
  reads stream 0 and gets silence forever while handing back a `live`, unmuted track.
  The spike calls this *"the difference between the approach working and appearing
  impossible."*
- **TCC attribution.** A bare CLI has no bundle, so the permission is attributed to
  the parent process. In a shipped build the parent is the app bundle and this is
  correct; running the helper from a terminal during development attributes it to the
  terminal or IDE. Dev-only annoyance, but it will confuse someone.
- **Process exclusion needs the process to be playing.** `TranslatePIDToProcessObject`
  returns 0 for a silent process and tap creation fails with `'!obj'`. On macOS 26+
  use `CATapDescription.bundleIDs` with `processRestoreEnabled` and avoid PIDs.
- **CoreAudio publishes aggregates asynchronously.** The creating process may not see
  its own aggregate in an immediate enumeration. Poll.
- **Another session is active on branch `auto-dj`** in
  `.claude/worktrees/overnight-learner`. This work must not assume `main` is current.

---

## Approaches

Three were considered. The user asked for whichever is easiest for the user, and
suggested auto-detection — so the pick below is the author's call, made on that
steer, not a choice the user made between these.

### A — A fourth source mode, `'tap'`

`SourceMode` becomes `'none' | 'system' | 'device' | 'tap'`. The tap is its own
first-class source the user can select.

*For:* explicit. Every hook that branches on mode gets a visible new case, so the
compensation and pinning hazards become compile-time questions rather than silent
wrong answers. Matches the house convention of discriminated unions by `kind`.

*Against:* a fourth capture concept the user has to understand and choose between,
when the thing they want is "capture my Mac's sound." Three places branch on mode and
each needs a new arm. Against the explicit steer toward auto-detection.

### B — The tap becomes a second mechanism behind the existing `'system'` mode — **chosen**

`SourceMode` is unchanged. `'system'` gains an internal mechanism discriminator,
resolved at runtime: tap on macOS 14.2+, `getDisplayMedia` otherwise or on any
failure. BlackHole stays `'device'`, untouched.

*For:*
- No new user-facing concept. One System Audio button, as now.
- **The two dangerous hooks are already correct for a tap, with no new code.**
  `useCaptureCompensation` returns 0 unless mode is `'device'` — *"System Audio is
  captured from the apps themselves, ahead of any device's volume, so there is
  nothing to add back"* — which is exactly true of a tap. `useSinkVolumePin` likewise
  only pins for `'device'`, and a tap leaves the default output device alone. Anti-goal
  3 is structurally avoided rather than defended against.
- The semantics are identical, not merely similar: `loopbackWithMute` is already
  "capture everything, silence the captured sources, exclude ourselves." That is a
  global `.muted` tap excluding our own process, described in Electron's vocabulary.
- Fallback is natural, because the thing it falls back to is the current implementation.

*Against:* `'system'` means two mechanisms depending on macOS version, so a bug report
is ambiguous until the mechanism is known. Mitigated by recording the live mechanism
in state and in the presence log.

### C — Ship the tap, drop `getDisplayMedia`

*For:* one mechanism, no ambiguity.

*Against:* breaks the app outright on macOS 11 through 14.1, against a declared
`minimumSystemVersion` of 11.0. Rejected.

**Chosen: B**, with A's discipline applied internally — the mechanism is modelled as a
discriminated union even though it never reaches the UI, so exhaustiveness still
catches a missing arm.

---

## Design

### Mechanism selection

```ts
type SystemMechanism =
  | { kind: 'tap'; aggregateDeviceId: string }
  | { kind: 'displayMedia' };
```

Resolved when System Audio is switched on, in this order:

1. Setting `systemCapture` is `'displayMedia'` → `displayMedia`. (Escape hatch; see
   Release.)
2. macOS < 14.2 → `displayMedia`.
3. Ask main to create the tap. Success → `tap`, carrying the aggregate's Chromium
   device id.
4. Any failure — permission refused, creation error, aggregate never appears, no
   audio within the probe window → `displayMedia`, with the reason logged.

Step 4 is the one that matters. A tap that creates successfully and delivers silence
must be treated as failure, not success. **Verify by counting bytes, never callbacks:**
IOProcs fire at the correct rate with empty buffers, so "callbacks > 0" proves nothing.
The spike's `--selftest` reports buffers, bytes, nil-data and samples separately for
exactly this reason.

### Module layout

| File | Responsibility |
|---|---|
| `build/helpers/avtap.swift` | New. Universal binary. Creates and destroys the tap and its tap-only aggregate; holds them for its lifetime; sweeps strays by name before creating; destroys both on SIGTERM. Lifted from `tools/coreaudio-tap-spike/main.swift`, which already does all of this. |
| `electron/captureTap.ts` | New. Spawns and supervises the helper, exposes create/destroy over IPC, owns the crash record, reports state. Modelled on `electron/captureVolume.ts`. |
| `build/helpers/avtapwatch.swift` | New. The watchdog. See Safety. |
| `src/audio/useAudioSource.ts` | `useSystemAudio` resolves a mechanism and, for `tap`, opens the aggregate with the existing `getUserMedia({ deviceId })` call. Everything downstream is unchanged. |
| `src/types/api.d.ts` | The contract for the new IPC surface. |

Nothing in `src/audio/useCaptureCompensation.ts`, `useSinkVolumePin.ts`,
`useAudioEngine.ts`, `effectsGraph.ts` or anything under `src/dj/` changes. That is
the main argument for approach B and should stay true; if a change to one of them
becomes necessary, that is a signal the mechanism is being misclassified.

### Recovery, which `'system'` does not have today

`useAudioSource` currently says *"Only 'device' mode recovers. Re-requesting a
'system' capture would pop the picker."* A tap-backed capture has no picker, so it
**can** recover. Route a tap-backed `'system'` capture through the same stall
watchdog and device-return machinery `'device'` uses.

This is a real improvement and should be stated as such, not slipped in. It is also
the most likely resolution of the open *"No input devices after System Audio →
Disconnect"* bug, since that path stops involving `getDisplayMedia` entirely —
**a hypothesis to verify, not a promise to make in the changelog.**

### Lifecycle — keep the dangerous window small

The tap exists only while System Audio capture is running. Created when it starts,
destroyed when it stops, when Live goes off, and on app quit. Not for the app's
lifetime.

This is the cheapest risk reduction available: exposure drops from "the app is open"
to "the feature is in use," for no added complexity.

---

## Safety

A tap created `.muted` silences audio at the **process** level, upstream of every
output device. A leaked one keeps doing that after the creating process is gone.
Switching to AirPods or built-in speakers does not help; `osascript -e 'get volume
settings'` reads normal, because the mute is not on the device. It presents as
hardware failure.

This is not hypothetical. It happened on 2026-09-18, and the cleanup of the day swept
only aggregate devices and therefore reported *"0 leaked devices, output unmuted"*
while a muted tap was still live and the machine was still silent. Aggregates and taps
are separate object types with separate lifetimes; `AudioHardwareDestroyAggregateDevice`
does not touch taps.

The architecture requires `.muted` — silencing the original is the point — so this
cannot be designed away. Four layers instead.

**1. Sweep before create.** Enumerate `kAudioHardwarePropertyTapList`, destroy
anything matching our tap name, then create. Matched **by name**, so other apps' taps
survive. `destroyLeakedTaps(named:)` in the spike already does precisely this, and
cross-process destruction is proven — that function's whole purpose is cleaning up
after a previous, already-dead process. Sweep aggregates by UID too.

**2. A crash record on disk, written before the tap is created.** Same pattern and
same ordering discipline as `deviceVolume.ts` and `restoreStalePin()`: the record goes
down *before* the machine is touched, and is swept at next launch. Keep that order.

**3. A launchd watchdog — deferred past v1 (decided 2026-12-11).** Not built in the
first release. The app is unsigned, so `SMAppService.agent` will not take it and the
only route is writing a permanent plist into `~/Library/LaunchAgents` — a login item
with no uninstall path, since this app is removed by dragging it to the Trash. It
would also ship in a release where the feature is off by default, protecting against
nothing. Layers 1, 2 and 4, plus a sweep at every app launch, cover every crash case
except one: the app crashes and the user never reopens it. In v1 the feature is
off by default with a single user, so that gap is accepted knowingly. The watchdog
is a precondition for flipping the default on, not for shipping.

The design it would take, when it is built: `avtapwatch`, registered with `RunAtLoad`
and `KeepAlive` so launchd restarts it rather than us re-inventing a supervisor.

It holds one invariant:

> A tap named ours exists **if and only if** an `avtap` helper process is alive.

It polls every 5 seconds — a property read, negligible cost. If the invariant is
violated for two consecutive polls (the second poll removes the create/destroy race),
it sweeps our taps by name and logs it. It never creates a tap, holds no audio state,
and needs no permission, because destroying a tap requires none; only creating one
does. **Keeping it stupid is the design.** A watchdog that can fail the way the thing
it watches fails is not a watchdog.

*Refinement, optional:* it may exit itself once no tap and no helper have been seen
for several minutes, so it is not permanently resident, and be started again by the
app. Only if the resident process is judged a problem.

**4. Never SIGKILL anything holding a tap.** SIGTERM so teardown runs.
`killStaleInstances()` in `main.ts` already SIGTERMs — it must stay that way, and this
design is a second reason why. Add a comment there naming this, in the house style.

### What recovery covers

| Situation | Covered by |
|---|---|
| App or helper crashes, Mac still running | Watchdog, within ~10 s |
| App crashes and the user never reopens it | Watchdog. **The only layer that reaches this case**, and it is the case where the user has concluded the app broke their Mac |
| Watchdog itself dies | launchd `KeepAlive`; `RunAtLoad` sweeps at next login |
| User logs out and back in | `RunAtLoad` sweep |
| Kernel panic, power loss, hard reboot | Nothing runs, nothing needs to — taps live in `coreaudiod` and die with it |
| `coreaudiod` restarts on its own | Same |

The one scenario no watchdog can cover is the scenario that resolves itself.

### Cost to be honest about

A LaunchAgent is a login item. On macOS 13+ it appears in System Settings → General →
Login Items, and the user can switch it off — silently removing the protection. The
app should therefore not *depend* on the watchdog: layers 1, 2 and 4 must each stand
on their own.

---

## Verification

**`npm run check:tap`**, built in the shape of `check:sink-volume`, which exists for
the same reason — it is the only other code in the app that can leave the machine
worse than it found it.

It must assert:

1. A tap created, read and destroyed cleanly restores the mute state.
2. **Real samples arrive**, at the expected amplitude, through `getUserMedia` on the
   aggregate — not that a device enumerates, not that a track is `live`. Both of those
   lie here. The spike's 28000/32768 tone and its 0.8545 expected peak are the model.
3. The tap-only aggregate exposes exactly one input stream. This is the stream-0 trap,
   and it is invisible to every other kind of check.
4. A helper killed with SIGKILL leaves a tap, and sweep-before-create destroys it on
   the next run.
5. The watchdog destroys a stray within its poll window.
6. A tap belonging to another app — created under a different name by the harness —
   **survives** every sweep.
7. Mechanism fallback: with taps forced unavailable, System Audio still works via
   `getDisplayMedia`.

**It makes sound, and it mutes the machine while it runs.** Document that at the top
of the script and in CLAUDE.md's verification list, next to the existing warning on
`check:sink-volume`. Do not run it while anyone is listening.

Also required, per CLAUDE.md: `npm run typecheck`, and `npm run check:loudness-tap` if
anything in the capture compensation or the graph is touched (it should not be, but
the check is the proof).

### Hardware walkthrough, before default-on

Nothing automated covers any of these. The list grew as the work went on; each line
is here because a reviewer or a measurement found that no check could reach it.

**Blocking — these can silently disable the feature or make it harmful:**

1. **A muted tap's mute is restored on clean teardown.** `check:tap` drives every
   helper with `--no-mute`, deliberately, so it can run while people are listening.
   That means the single property which makes this failure catastrophic is proven by
   nothing automated. Create a muted tap, SIGTERM it, confirm sound returns.
2. **`enumerateDevices()` returns real `deviceId`s before any media grant.** If it
   returns blank ids the way plain Chromium can, the set-difference identification is
   degenerate and the tap silently never engages.
3. **`groupId` is shared between the `'default'` entry and the device's own id.** The
   volume-pin guard matches on it; if Chromium does not share it, the guard is
   **silently inert** and a tap-backed Live session pins the user's default output to
   100%. Note this is the opposite of "nothing gets worse" — the guard failing open
   leaves the bug live in the common case.
4. **The TCC grant survives an update.** The app is unsigned and `updateInstaller.ts`
   replaces the whole bundle. If the grant is keyed to something that changes per
   build, users are re-prompted every update — worse than the Screen Recording
   behaviour this replaces, and Goal 1 fails outright.
5. **A packaged build actually ships `build/helpers/avtap`** and it is executable at
   `Contents/Resources/helpers/avtap`. The `extraResources` filter is an explicit
   list; being absent from it is silent.

**Behavioural — correctness under real use:**

6. Reload mid-capture with Live on (the logo button, Cmd-R, and a forced renderer
   crash), then read the tap list back. This is the main-side hold's only real proof.
7. Live toggled twice quickly; Disconnect and a device pick while the TCC dialog is
   on screen; a deny on that dialog.
8. A fresh `--user-data-dir` with no prior microphone grant, whose first action is
   System Audio.
9. A real `MediaStreamTrackProcessor` on a live aggregate track — including whether it
   coexists with the graph's `createMediaStreamSource` on the same track, since it adds
   a second sink.
10. A Mac below 14.2 falls back and still works.
11. Force-quitting the app mid-capture leaves audio working within ~10 s.
12. Wake from sleep, and a sample-rate change, with a tap running.
13. Bluetooth output, since the HAL lies about dB there and this path should not care —
    confirm it genuinely does not.

**Assumption to re-confirm on every new macOS major:**

14. `tap-6` and `tap-9` both depend on the platform **leaking** a tap when its owner
    dies. A future macOS that reclaims it — a better platform — turns both red
    together. That is the correct loud signal, not a flake.
15. `tap-10` depends on macOS **not** adopting our public aggregate as the default
    input. It detects a hijack; it does not prevent one.

### Walkthrough results — measured 2026-12-12 on macOS 26.4.1, Electron 33

Run against the packaged build from `npm run build:unpack`, with Live OFF
throughout except where a muted tap is the point of the test — items 1, 6
and 7, each verified as `--mute` on the helper’s argv before proceeding.

**Status: 14 of 15 items settled.** Still open:

- **7, the dialog halves** — Disconnect and a device pick while the TCC
  dialog is up, and a deny on it. Both need a native dialog on screen, so
  neither can be driven over remote debugging or run unattended.
- **7, the device pick while a dialog is up** — could not be executed; see
  item 7 below.
- **10** — needs a Mac below 14.2; there is not one here.

**Regression pass, all green, same session:** `check:tap` 16/16, plus
`typecheck`, `check:enhancer`, `check:loudness-tap`, `check:contrast`,
`check:notch`, `check:quality`, `check:presence` and `check:devices`.
`check:sink-volume` and `capture` were skipped on purpose: both make sound.

**1 — PASS.** A tap created `--mute` by the real packaged helper silenced
the machine for the ~6 s it was held, and SIGTERM restored sound with no
intervention. `AV Capture 90417` and its aggregate were both gone when the
lists were read back from a separate process. This is the property that is
proven by nothing automated, deliberately, so that `check:tap` can run while
someone is listening — it has to be re-measured by hand.

**2 and 3 — PASS.** `enumerateDevices()` in a hidden Electron window, fresh
`--user-data-dir`, no media grant, returned real 64-hex `deviceId`s and
populated labels. Electron does not blank them the way plain Chromium does,
so the set-difference identification has ids to work with. The `audiooutput`
`default` entry and `MacBook Pro Speakers (Built-in)` shared a `groupId`, so
the volume-pin guard is live rather than inert. Note the built-in
*microphone* carries that same `groupId` — which is exactly what
`deviceConflict.ts` documents and depends on — but the pin guard filters
`kind === 'audiooutput'` on both sides, so it is unaffected.

**5 — PASS.** `avtap` ships at `Contents/Resources/helpers/avtap`, mode 755,
universal (`x86_64 arm64`), and runs from inside the bundle.

**4 — PASS, but not for the reason the design assumed.** A grant allowed on
one build was still held after replacing the bundle at the same path with a
differently-versioned build, with no re-prompt and no `replayd` involvement.
The reason is that the bundle's ad-hoc signature is **broken** —
`codesign --verify --deep --strict` reports `code has no resources but
signature indicates they must be present` — so the identity TCC keys on is
the cdhash of `Contents/MacOS/Electron`, the stock Electron binary.
`CDHash=233bded3262b0853b5e68fc749e8a4ed9af3f6ed` was unchanged across a
version bump that changed `Info.plist` and produced a new `app.asar`.

So the grant survives an ordinary update because our updates do not touch
that binary. **Bumping the Electron version will change that cdhash and
re-prompt every user**, and that is now the condition to watch — not the
app's own version. It also means the identity is coarse: any unsigned app
built on the same Electron binary presents the same cdhash.

**Goal 1 holds on first run — an earlier claim here that it did not was
wrong.** Measured directly: `tccutil reset` of Microphone, ScreenCapture
and AudioCapture against `com.omkar.audiovisualizer`, on a profile with
`systemCapture: "auto"` already set. The app raised **one** dialog,
Microphone, took the tap, and `replayd` was never touched.

The earlier two-dialog reading came from a `log show --last 8m` window that
spanned two launches. The 14 `replayd` rows in it belong to the *first*
launch, whose profile was fresh and still on the shipped `displayMedia`
default — asking for Screen Recording there is the correct behaviour, not a
defect. Two hypotheses raised to explain the non-bug are also dead, and are
recorded so nobody re-derives them: nothing calls `requestPermission()` on
mount (both call sites are `onClick`), and `useSettings` initialises with
`useState(load)`, a synchronous `localStorage` read, so there is no window
in which a restored capture can see a stale `systemCapture`.

What remains true is that the Microphone prompt arrives at startup, before
any click, because capture restores the remembered source. The tap path
needs Microphone for `getUserMedia` on the aggregate; that grant is not
avoidable and is a smaller ask than Screen Recording.

One real consequence stands: while the shipped default is `displayMedia`,
every user still gets the Screen Recording prompt. Goal 1 is only delivered
by flipping the default to `auto`.

**6 — PASS, both Live states.** A logo-button reload mid-capture leaves
**zero** taps and zero aggregates, measured immediately after the click,
with Live OFF (unmuted tap) and with Live ON (`--mute`, verified on the
helper’s argv before reloading). The muted case is the one that matters: the
mute was released and audio returned on its own after about half a second.
A forced renderer crash — SIGKILL of the `--type=renderer` process —
released the tap in **1 s**, likewise leaving nothing behind. Cmd-R does
nothing in a packaged build; the reload accelerator is a dev-only menu item,
which is expected.

Capture does **not** resume after a reload, and that is correct rather than
a defect: nothing restores it on mount. `useSystemAudio` runs only from a
click or from a Live toggle taken while already capturing, so a reloaded
page comes back with `mode: ‘none’`. The app shows the source off and, if
Live was on, leaves Live on with nothing feeding it.

An earlier revision of this file claimed the Live-OFF reload left one helper
alive and “restored capture by itself”, and read that as the proof the hold
had fired. Both halves were wrong — there is no restore path in the code,
and the helper measured then was left over from a click, not a reload. The
hold’s actual proof is the zero above.

**9 — PASS.** A real `MediaStreamTrackProcessor` on a live aggregate track,
coexisting with `createMediaStreamSource` on that same track: 950 frames /
121,600 samples in 2.5 s (128 per frame at 48 kHz, exact) while the
`AnalyserNode` hanging off the source node read peak 0.90873. The second
sink costs the first nothing.

**11 — PASS, unmuted AND muted. This closes the 2026-09-18 failure.**
The muted case is the one that mattered and the one nothing automated can
reach. A tap created `--mute` by the packaged app with Live ON, verified on
the helper’s argv, holding the machine’s audio; SIGKILL of the main process
at 14:50:40, so no `before-quit` and no `stopCaptureTapOnQuit()` ran. The
helper was gone **1 s** later, tap and aggregate both clear, nothing for
`sweep` to do — and sound returned on its own, confirmed by ear.

That pairing — a muted tap whose owner is SIGKILLed — is precisely what
silenced this Mac on 2026-09-18, and the only thing standing between it and
a repeat is the helper’s stdin reaching EOF when the dead parent’s file
descriptors close. **Do not remove that watcher, and do not remove the
first SIGTERM in `killStaleInstances()`.** Item 1 proved the mute is
released on SIGTERM, which runs cleanup; this proves it on the path that
runs none.

The unmuted half, for the record: SIGKILL of the main process while
capturing: the helper was gone **1 s** later, not the ~10 s the item allows,
with 0 taps and 0 aggregates read back. The real `--exclude-prefix
com.omkar.audiovisualizer` was in play. This is the stdin-EOF watcher doing
the only job that can save a force-quit, and it is why `killStaleInstances()`
escalating to SIGKILL is survivable. Run unmuted; the muted case is open.

**7 — PARTIAL PASS. Rapid Live toggles pass; the dialog cases are open.**
Four Live toggles at 180 ms intervals, driven through the renderer over
Chromium’s remote-debugging port rather than by hand, so the timing is real
rather than as fast as a person can click. Exactly **one** helper existed at
every sample — before, immediately after the four toggles, five seconds
later, and at rest — swapped once (97360 to 97380), with the final
`--no-mute` matching the final Live state. Nothing stacked and nothing
orphaned.

That is the epoch mechanism doing its job: the intermediate acquisitions
were overtaken and released their own taps via `releaseOwnTap()` instead of
each leaving one behind. Four toggles producing four helpers would have been
four muted taps on the machine at once.

**The deny case passes.** With Microphone and AudioCapture revoked and the
remembered mode forced to `system` so the launch-time prompt below could not
confuse the trace, clicking System Audio ran the tap path, failed on the
denied microphone, and **fell back to `displayMedia`** — `replayd` touched
11 times. Screen Recording was then denied too, and the app surfaced
*“Permission denied by system”*. **No tap, no aggregate, no strays**: both
paths failing leaves nothing behind, and the design’s “every failure ends at
`displayMedia`” holds.

macOS 26 adds a second dialog here that the design never anticipated:
*“Electron is requesting to bypass the system private window picker and
directly access your screen and audio.”* It is a broader grant than the old
Screen Recording permission, and it is another cost the `displayMedia`
default imposes and the tap path does not.

**Device pick while the dialog is up: NOT EXECUTED.** Driving it over CDP,
the Device menu opened but rendered no rows while the native dialog held
focus, so the click found nothing. That may mean the case is unreachable
through the UI for a person too, but that was not verified and should not
be assumed. Disconnect could not be tested either: no Disconnect control
renders while nothing is capturing.

**A note on method.** The remaining UI work was driven over
`--remote-debugging-port`, clicking real elements by selector and reading
`aria-pressed` back. It is more precise than screen coordinates and needs no
Accessibility grant. It cannot touch native permission dialogs, which are
not part of the page — those are exactly the cases left open above.

**8 — PASS, and it measures what the default costs.** A genuinely cold
profile (fresh `--user-data-dir`, `tccutil reset` of Microphone,
ScreenCapture and AudioCapture) whose first action is System Audio, on the
**shipped `displayMedia` default**:

1. Microphone dialog.
2. Screen Recording, in the *"Open System Settings"* form — macOS will not
   grant ScreenCaptureKit inline, so there is no Allow button to press.
3. **"Error starting capture"**. The feature does not work until the user
   leaves the app, finds Privacy & Security, and adds it by hand.

`replayd` was touched 28 times and no tap was made. None of this is caused
by this work — it is what the `displayMedia` path has always done on a cold
machine. Set beside the `auto` measurement above, where the same cold start
cost exactly one Microphone *Allow* and then worked, it is the clearest
argument for flipping the default: the tap does not make System Audio
better so much as it makes a first run succeed at all without a detour
through System Settings.

**12 — PASS.** One helper (`AV Capture 94952`) survived `pmset sleepnow`
and a wake two minutes later, still delivering audio, with the app process
unchanged and no strays. It then survived an output sample-rate change made
in Audio MIDI Setup while capturing, same helper and same aggregate
throughout — no rebuild, no reconnect. Checked by playing real audio and
confirming the visualiser reacted, not only that the process was alive: a
capture that stays `live` while delivering silence is the failure
`useCaptureStall` exists for, and process liveness would not have shown it.

**13 — PASS.** Switching the Mac to Bluetooth output mid-capture changed
nothing: audio audible, visualiser reacting, same helper, no strays. The tap
path is genuinely indifferent to the sink, which is what this feature needed
given that the HAL reports nominal dB on Bluetooth.

**10 — NOT TESTABLE HERE.** No Mac below 14.2 was available.

**14 and 15 — BOTH ASSUMPTIONS HOLD on macOS 26.4.1.** `npm run check:tap`,
16/16, run on this OS rather than inherited from the spike:

- `tap-6` passes, so the platform still **leaks** a tap when its owner is
  SIGKILLed, and `tap-9` passes, so a leaked tap keeps delivering. Item 14
  warned these turn red together on a macOS that reclaims taps — a better
  platform — and that this is the correct loud signal rather than a flake.
  They are green, so 26.4.1 is not that platform.
- `tap-10` passes: the default **input** device is unchanged after our
  public aggregate appears. macOS does not adopt it, which is what item 15
  depends on. It still only detects a hijack; it does not prevent one.

Re-run this on every new macOS major. That is the whole point of items 14
and 15, and it is cheap now: one command, no clicks, nothing audible.

**PRE-EXISTING DEFECT, found by this walkthrough, not caused by it: the
Microphone prompt fires at launch before the user clicks anything.**

`useAutoSelectDevices` guards its startup work with
`hasLabels = inputs.some(d => !!d.label) || outputs.some(...)`, under a
comment reading *“Without microphone permission, labels are empty — we
can’t match by name. Skip silently.”* **That premise is false in Electron.**
Item 2/3 above measured a fresh profile with no media grant returning fully
populated labels, so `hasLabels` is true with no permission and the guard
never fires.

With the guard inert and `readLastSourceMode() === ‘none’` — first launch,
or after an explicit Disconnect — the hook runs `pickBlackHole(inputs)` and
calls `onUseDevice` on mount. Traced directly by injecting a `getUserMedia`
recorder with `Page.addScriptToEvaluateOnNewDocument` and reloading with
`av.audioSource.mode` forced to `none`:

```
getUserMedia({audio:{deviceId:{exact:"6ef3596f…"},echoCancellation:false,…}})
```

No click, no System Audio, a Microphone dialog on screen. The same trace
with mode `system` records only `enumerateDevices` and prompts for nothing,
which is why this took three attempts to pin down.

This matters to the walkthrough beyond being a bug: it means a Microphone
dialog seen “after clicking System Audio” on a cold profile may belong to
this path instead, and an earlier reading of item 8 here did exactly that.
**Not fixed on this branch** — it predates the tap work and is outside its
scope.

**TCC attribution is a sharper trap than the constraint at line 106 says.**
A build launched from a shell inside an IDE is attributed to the IDE:
`responsible={identifier=com.microsoft.VSCode}`, with the app riding
VSCode's existing grants and showing no dialog at all. The first run of this
walkthrough measured nothing for that reason. Launch the packaged app with
`open -n -a <path>` so launchservices makes it its own responsible process.
A corollary: every `npm run check:tap` run grants `kTCCServiceAudioCapture`
to the terminal or IDE that ran it, not to the app.

---

## Release

**Classification: `prompt`.** It needs a new macOS permission, it changes the
behaviour of something that already works, and it is emphatically something a user
should be able to skip if it goes wrong. All three independently force `prompt` under
CLAUDE.md's rules.

**Ship off by default.** A setting — `systemCapture: 'auto' | 'displayMedia'` —
defaulting to `'displayMedia'` until `check:tap` is green and the hardware walkthrough
is done. Then flip the default to `'auto'` in a later release and say so in the notes.
The setting stays afterwards as the escape hatch, since the fallback path has to
remain maintained anyway.

Do not delete `tools/coreaudio-tap-spike/`. It is the only executable record of what
was measured, and its README is the source of three constraints above.

---

## What is left to the builder

Settled above: mechanism selection order, module layout, the four safety layers, the
watchdog invariant, what `check:tap` asserts, classification, and the default-off
rollout.

Open to the builder's judgement:

- The exact tap name and aggregate UID. They must be distinctive enough that
  name-matching can never hit another app's tap, and stable across versions so an old
  version's leak is swept by a new one.
- Probe duration and sample threshold for "the tap is actually delivering."
- Where the crash record lives under `userData`, and its format. Follow
  `deviceVolume.ts`.
- Whether `captureTap.ts` supervises the helper with a restart policy or simply
  reports failure and lets the mechanism fall back. Falling back is simpler and is
  the author's inclination.
- Whether to take the watchdog's self-exit refinement or leave it resident.

---

## Settled after builder check (2026-12-11) — author's calls

A fresh reviewer read this document cold and returned eight questions. Six are
settled here. The remaining three are gating unknowns and have their own section
below.

**Live toggles recreate the tap.** `App.tsx` re-calls `useSystemAudio(playthrough)`
on every Live transition, and mute is a creation-time property of
`CATapDescription`. If it proves immutable on a live tap, a toggle destroys and
recreates tap, aggregate and stream. That costs an audible gap — but today the same
toggle re-runs `getDisplayMedia` and can raise a Screen Recording prompt, so
recreation is still strictly better than what ships now. Live OFF stays tap-backed,
with an unmuted tap, mirroring today's `loopback` vs `loopbackWithMute` split.

**Continuous delivery monitoring is IN scope — reversed 2026-12-11 on measurement.**

This was first scoped out, on the builder check's reasoning that separating a dead tap
from a quiet passage needs a subsystem of its own. The endurance run shows that is
backwards. During real silence the aggregate delivered its **full** frame rate with
`peak` at exactly 0.00000; frame count is independent of what the music is doing.
So the liveness test is a frames-per-second floor on the IOProc — content-independent,
a handful of lines, no heuristics and no amplitude threshold to tune.

Implement it as a counter on the capture path, with "no frames for N seconds while the
capture is supposed to be running" routed into the same re-acquire the device path
already uses. A tap-backed capture can re-acquire without a picker, which is what makes
this worth having at all.

**What it actually detects — measured 2026-12-12, and narrower than first assumed.**

The original plan asserted that frame delivery stops when the tap's owner is killed,
and sized a 2 s deadline around it. That is false, and the assertion built on it could
never have passed:

- **A leaked tap keeps capturing.** SIGKILL the helper and the tap survives in
  `coreaudiod`, still published, still delivering to any reader. Observation windows of
  2.5 s, 6 s and 20 s all ended with frames still arriving (last growth at 2480, 5998
  and 19967 ms). It never stops.
- The old assertion was therefore **unsatisfiable at any bound**, because its
  observation window was defined as the bound plus a fixed margin — raising the bound
  raised the window by the same amount. It also directly contradicted `tap-6`, which
  asserts the leak. Only one of the two could ever have been green.
- Delivery stops only when the tap is **destroyed**: 35–88 ms after in-process
  teardown, 136–208 ms after an external sweep (n=8 each).

So the detector's meaning is precise, and not what the first draft implied: **a frame
stall means the tap is gone, not that the helper died.** A crashed helper goes on
delivering real audio, correctly, and the user notices nothing — which is why the
orphan is handled by the stdin-EOF watcher and the next launch's sweep instead, and not
by this detector at all. Wiring "helper died" to "audio stopped" would be wrong.

`check:tap`'s `tap-9` asserts exactly this triple: frames flow, killing the owner does
NOT stop them, and destroying the leak does within 750 ms.

One consequence to keep on the hardware walkthrough: `tap-9` and `tap-6` both now
depend on the platform leaking a tap on owner death. A future macOS that reclaims it —
a better platform — turns both red together. That is the correct loud signal that an
assumption under the whole design has changed.

**The `systemCapture` setting is resolved at read time and never persisted by
default.** Writing `'displayMedia'` eagerly on first run would mean the later flip
to `'auto'` reaches nobody, because every existing user holds a stored value. Only
an explicit user change is persisted. It gets a real control in `SettingsPanel`,
because the escape hatch has to be reachable *while audio is broken* — a key in
`av.settings.v3` with no UI is useless to the person it exists for.

**Tap naming: shared prefix plus a liveness check.** A single fixed name makes a
second instance sweep the first instance's live tap, and CLAUDE.md documents running
a second copy with `--user-data-dir` as routine. A per-instance name breaks
cross-version leak sweeping, which is safety layer 1. So: a stable prefix with the
owning helper's pid, and a sweep that destroys only taps whose prefix matches **and**
whose owner process is not alive. Both constraints hold.

**The aggregate must not become the default input device — detected, not
prevented (decided 2026-12-11).** It has to be public for Chromium's audio service to
read it — the spike proved a private aggregate yields silence — and a new public
input appearing mid-session could in principle be adopted as the system default,
silently hijacking whatever another app is recording with.

This design first called for watch-and-restore, on the `deviceVolume.ts` discipline:
touch one device, always put it back. **Measurement retired that.** On macOS 26.4.1
the new public aggregate was not adopted: the default input stayed
`MacBook Pro Microphone` across creation, readiness and a full read window.
Implementing a restore would mean reaching for a device we otherwise never touch, to
correct something that does not happen.

So the guard is an assertion rather than code. `check:tap`'s `tap-10` samples the
default input three times — before creation, immediately after the helper reports
ready, and again after the read window — and fails if any of them moved. If a future
macOS starts adopting it, the check fails loudly instead of the app quietly hijacking
someone else's recording.

Note the asymmetry deliberately: `tap-10` *detects* the hijack, it does not *prevent*
it. That is an accepted trade, taken because the behaviour was measured rather than
assumed. It is on the hardware walkthrough to re-confirm on any new macOS major.

**Never fall back while a permission prompt is still open.** Tap creation can block on
a modal TCC prompt. Falling back on a timeout would raise `getDisplayMedia`'s Screen
Recording prompt on top of it — two dialogs from one button press, worse than today.
Distinguish *denied* from *not yet answered*; only the former falls back.

---

## Gating unknowns — measure before planning

These three are not decisions. They are facts nobody has, each cheaply measurable by
extending `tools/coreaudio-tap-spike/`, and each capable of changing the shape or the
worth of the project. **No implementation plan should be written before they are
answered.**

**1. Can we exclude our own playback below macOS 26? — ANSWERED 2026-12-11. Yes.**

Measured with `tools/coreaudio-tap-spike/tapprobe --processes` and `--exclusion PID`
against the running packaged app on macOS 26.4.1:

| pid | process | bundle id | `isRunningOutput` | `TranslatePIDToProcessObject` |
|---|---|---|---|---|
| 87784 | Electron (main) | — | — | **object 0 — no CoreAudio presence at all** |
| 87852 | Electron Helper | `com.omkar.audiovisualizer.helper` | **no** | **object 155** |
| 87853 | Electron Helper (Plugin) | `com.omkar.audiovisualizer.helper.Plugin` | no | present in list |
| 87863 | `avvolume` | *(none — bare CLI)* | no | present in list |

The spike's gotcha was over-general. The precondition for translation is **not**
"currently playing"; it is "registered with CoreAudio". The renderer helper holds a
process object while idle and silent, so the ordering problem the builder check raised
does not exist. **The macOS floor stays 14.2 and the project keeps its shape.**

Two design consequences, both now settled:

- **Exclude by bundle-id prefix, not by pid.** Enumerate
  `kAudioHardwarePropertyProcessObjectList`, read `kAudioProcessPropertyBundleID` on
  each, and exclude every object whose bundle id starts with the app's own prefix.
  That covers the renderer and the plugin helper together, survives a helper restart,
  needs no pid discovery in main, and works on 14.2 without the macOS 26 `bundleIDs`
  API. The Electron main process must *not* be the exclusion target — it has no
  CoreAudio object to exclude.
- **Create the tap after our AudioContext exists.** What was measured is an
  idle-but-*registered* helper. A helper that has never touched audio was not tested.
  The app builds its graph at startup, so the natural order already satisfies this;
  make it explicit rather than incidental.

`CATapDescription.bundleIDs` and `processRestoreEnabled` both exist on 26.4.1 and
remain the tidier route where available, but they are now an optimisation, not a
dependency.

**2. Does the TCC grant survive an update? — CANNOT be answered before implementation.**

A bare CLI has no bundle, so macOS attributes System Audio Recording to the parent
terminal. No command-line probe can tell us how a grant behaves for the packaged,
unsigned app whose bundle `updateInstaller.ts` replaces wholesale. This moves from a
gating unknown to a **release gate**: it must be measured on the first packaged build,
across one real update cycle, and it blocks flipping the default to `'auto'` — not
shipping the feature off by default. If the grant does not survive, Goal 1 fails and
the feature stays opt-in while a different answer is found.

**3. Does the tap-only aggregate survive device churn? — ANSWERED 2026-12-11. Yes,
for an output-device switch.**

A 90-second `tapprobe --endurance 90` run, with music playing and the output device
changed partway through:

```
t=56s  samples=96256  peak=0.60378  streams=1  out=BlackHole 2ch
t=57s  samples=96256  peak=0.21559  streams=1  out=MacBook Pro Speakers
t=58s  samples=96256  peak=0.99800  streams=1  out=MacBook Pro Speakers
...
total samples=8679424 bytes=34717696 nilData=0
seconds with no samples at all: 0
```

Delivery did not falter for a single second across the switch, including a switch
*away from* BlackHole — so the tap is indifferent to which device, virtual or
physical, the audio is heading for. `streams=1` held throughout, and `nilData=0`.

Still untested: wake from sleep, and a sample-rate change. Neither blocks the plan;
both belong in the hardware walkthrough.

**A finding that changes a decision — sample count is content-independent.**

At t=18–22 and t=33–46 the music was silent. The sample count stayed at its full
~96 kHz-pair rate while `peak` fell to exactly 0.00000. That is the discrimination
problem the builder check called hard, and it turns out to be easy in the opposite
direction from the one assumed: **a silent passage still delivers frames; only a dead
tap delivers none.** Amplitude is useless as a liveness signal and frame count is
nearly perfect.

See the revision to the continuous-monitoring decision in the settled-calls section.

---

Each gating item was a few hours of spike work against code that already existed, and
each was cheaper to answer here than to discover mid-implementation. The probe lives
at `tools/coreaudio-tap-spike/tapprobe.swift`; its `--mutability` mode is written but
was deliberately not run, because it is the one mode that briefly mutes the machine.

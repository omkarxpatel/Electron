#!/usr/bin/env node
/**
 * Check for the Core Audio process-tap helper (`build/helpers/avtap`).
 *
 * THIS CREATES CORE AUDIO TAPS AND CAN BRIEFLY MUTE THE MACHINE. Every tap
 * here is made UNMUTED (`--no-mute`), so a leak is clutter rather than
 * silence, but it still drives the real create/destroy path, and a bug in the
 * helper under test is exactly what leaves a Mac silent. Do not run it while
 * anyone is listening, and never kill -9 the helper by hand: a leaked MUTED
 * tap silences everything upstream of every output device and survives
 * switching outputs (2026-09-18). If the machine goes quiet afterwards, run
 * `build/helpers/avtap sweep` before suspecting the hardware.
 *
 * WHAT IT DOES NOT PROVE: a MUTED tap is never created here. Spec
 * Verification item 1 ("a tap created, read and destroyed cleanly restores the
 * mute state") has no assertion, on purpose: a muted tap silences the whole
 * machine for as long as the check runs, and a bug in the helper makes that
 * permanent. That is the one property that makes this failure catastrophic,
 * and nothing automated proves it. It belongs on the hardware walkthrough:
 * a human creates the real muted tap, quits, and confirms audio returns.
 *
 * What it guards, and why each failure is silent:
 *   - the aggregate must expose exactly ONE input stream. A second one moves
 *     the audio off stream 0 and the renderer reads silence from it.
 *   - samples must really arrive. A device that enumerates and a track that
 *     reports `live` both lie here; only bytes read off the aggregate count.
 *   - the sweep matches OUR tap by name AND by a dead owner pid. Name alone
 *     destroys a second running helper's tap; anything looser destroys
 *     another app's.
 *   - the helper must not become the system default input, or it hijacks
 *     whatever another application is recording with. Measured on macOS
 *     26.4.1, not designed: a future macOS may adopt it, and nothing else
 *     here would notice.
 *   - every way the helper can be told to stop must hand the tap back, and a
 *     dead parent must take the tap with it. Each of those is a route to a
 *     leaked tap, and the sweep's liveness rule deliberately refuses to clean
 *     up after a helper whose process is still running — so an orphan is the
 *     one leak nothing else here can reach.
 *
 * Needs the helper built (`bash scripts/build-helper.sh`) and macOS 14.2+.
 *
 *   npm run check:tap
 */

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const helperPath = join(repoRoot, 'build/helpers/avtap');

const OUR_TAP_PREFIX = 'AV Capture';
const FOREIGN_TAP_NAME = 'Other App Tap';
// The helper is told to exclude this prefix so our own playback is never
// captured back into the aggregate (a feedback loop).
const OWN_BUNDLE_PREFIX = 'com.omkar.audiovisualizer';
const STANDIN_BUNDLE_ID = `${OWN_BUNDLE_PREFIX}.checktap`;
const READY_TIMEOUT_MS = 8_000;
const READ_WINDOW_MS = 2_000;
const EXIT_TIMEOUT_MS = 5_000;
const SETTLE_MS = 300;

// How long after the tap is DESTROYED the last frame may still arrive.
// Measured 2026-12-12 over eight runs, destroying with `avtap sweep` and
// sampling exactly the way tap-9 samples: 136, 139, 143, 145, 147, 148, 150,
// 208 ms. Destroying in-process instead (SIGTERM, teardown) was faster still:
// 35 to 88 ms over eight runs. 750 ms is ~3.6x the slowest of those, which
// buys margin for the ~150 ms the sampling itself costs — the reader prints
// every 100 ms and the poll runs every 50 ms — plus the sweep process's own
// spawn. It can afford to be loose, because the failure it separates from is
// not slow, it is unbounded: see LEAK_OBSERVE_MS.
const DELIVERY_STOP_DEADLINE_MS = 750;

// How long a leaked tap is watched to confirm it is STILL delivering.
// This assertion used to read "frame delivery stops within 2s of the helper
// being killed mid-read". Measured 2026-12-12, it never stops at all: three
// runs with a 20 s window all had frames still arriving at the edge of it, and
// the 2,480 ms the first run reported was simply the old 2.5 s window's own
// edge. SIGKILL leaks the tap AND the aggregate — that is what tap-6 asserts —
// and a leaked tap is a live tap that goes on capturing. Killing the owner is
// not what stops delivery; destroying the objects is. So the assertion now
// proves both halves of that, which is what makes a frame counter a usable
// liveness signal downstream.
const LEAK_OBSERVE_MS = 2_000;
const LEAK_STALENESS_MS = 500;

// A beat between `ready` and the stop under test, so that a helper which tore
// itself down the instant it started cannot satisfy "it exited and its tap is
// gone" by having been gone all along.
const STILL_RUNNING_MS = 1_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, detail) => {
  results.push({ id, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${id}  ${NAMES[id]}${detail && !pass ? `  (${detail})` : ''}`);
};

const NAMES = {
  'tap-1': 'helper binary exists at build/helpers/avtap and is universal',
  'tap-2': 'create emits an aggregate UID and the device exposes exactly 1 input stream',
  'tap-3': 'reading the aggregate for 2s yields > 0 bytes and nilData === 0',
  'tap-4': 'our own bundle-id prefix is absent from the captured process set',
  'tap-5': 'SIGTERM destroys both tap and aggregate (tap list clean)',
  'tap-6': 'SIGKILL leaks a tap; a subsequent create sweeps it before creating',
  'tap-7': 'a foreign tap named "Other App Tap" survives every sweep',
  'tap-8': 'a live tap owned by a running helper is NOT swept by a second helper',
  'tap-9': `a leaked tap keeps delivering, and destroying it stops delivery within ${DELIVERY_STOP_DEADLINE_MS}ms`,
  'tap-10': 'the default INPUT device is unchanged after the aggregate appears',
  'tap-11': 'SIGTERM exits 0 and leaves no tap',
  'tap-12': 'SIGHUP exits 0 and leaves no tap',
  'tap-13': 'SIGQUIT exits 0 and leaves no tap',
  'tap-14': 'stdin closing exits 0 and leaves no tap',
  'tap-15': 'a SIGKILLed parent leaves no helper process and no tap',
  'tap-16': 'destroy-by-name removes a LIVE owner\'s tap and refuses a foreign name',
};

console.log('\ncheck:tap creates Core Audio taps and can briefly mute the machine.');
console.log('Do not run it while anyone is listening.\n');
console.log('Core Audio process tap\n');

// ── Fixture: the rest of the machine ───────────────────────────────────────
// A helper can only be judged against things it did not create: a foreign
// tap, the list of live taps, the default input and the bytes that really
// arrive. None of that is reachable from node, so a small Swift fixture is
// compiled once, and only when there is a helper to judge: no point spending
// the swiftc time to report that the binary is missing.
const FIXTURE_SWIFT = `
import AudioToolbox
import CoreAudio
import Foundation
setvbuf(stdout, nil, _IONBF, 0)
func addr(_ s: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: s, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}
func objects(_ s: AudioObjectPropertySelector) -> [AudioObjectID] {
  var a = addr(s); var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size) == 0 else { return [] }
  var out = [AudioObjectID](repeating: 0, count: Int(size) / 4)
  AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size, &out)
  return out
}
func tapDesc(_ id: AudioObjectID) -> CATapDescription? {
  var a = addr(kAudioTapPropertyDescription); var out: Unmanaged<CATapDescription>?
  var size = UInt32(MemoryLayout<Unmanaged<CATapDescription>?>.size)
  guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, &out) == 0 else { return nil }
  return out?.takeRetainedValue()
}
func str(_ id: AudioObjectID, _ s: AudioObjectPropertySelector) -> String {
  var a = addr(s); var v: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  AudioObjectGetPropertyData(id, &a, 0, nil, &size, &v)
  return (v?.takeRetainedValue() as String?) ?? ""
}
func inputStreams(_ id: AudioObjectID) -> Int {
  var a = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreams, mScope: kAudioObjectPropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
  var size: UInt32 = 0
  AudioObjectGetPropertyDataSize(id, &a, 0, nil, &size)
  return Int(size) / 4
}
func quote(_ s: String) -> String { "\\"" + s + "\\"" }
let args = CommandLine.arguments
switch args[1] {
case "list":
  print(objects(kAudioHardwarePropertyTapList).compactMap { tapDesc($0)?.name }.map(quote).joined(separator: ","))
case "default-input":
  var a = addr(kAudioHardwarePropertyDefaultInputDevice); var d = AudioObjectID(0)
  var size = UInt32(4)
  AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size, &d)
  print(str(d, kAudioDevicePropertyDeviceUID))
case "streams":
  let id = objects(kAudioHardwarePropertyDevices).first { str($0, kAudioDevicePropertyDeviceUID) == args[2] }
  print(id.map(inputStreams) ?? -1)
case "excluded":
  // args[2] = tap name, args[3] = bundle prefix. Prints the tap's mode, the
  // bundles it lists, and every running audio process under the prefix.
  let tap = objects(kAudioHardwarePropertyTapList).compactMap { tapDesc($0) }.first { $0.name == args[2] }
  func bundle(_ pid: AudioObjectID) -> String { str(pid, kAudioProcessPropertyBundleID) }
  let listed = (tap?.processes ?? []).map { bundle($0) }
  let running = objects(kAudioHardwarePropertyProcessObjectList).map(bundle).filter { $0.hasPrefix(args[3]) }
  print("{\\"found\\":\\(tap != nil),\\"exclusive\\":\\(tap?.isExclusive ?? false),\\"listed\\":[\\(listed.map(quote).joined(separator: ","))],\\"running\\":[\\(running.map(quote).joined(separator: ","))]}")
case "client":
  // A silent audio client, run from inside a stand-in .app so CoreAudio lists
  // it as a process under our bundle prefix. It writes zeros to the default
  // output and nothing else.
  var oa = addr(kAudioHardwarePropertyDefaultOutputDevice); var od = AudioObjectID(0)
  var osz = UInt32(4)
  AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &oa, 0, nil, &osz, &od)
  var oproc: AudioDeviceIOProcID?
  AudioDeviceCreateIOProcIDWithBlock(&oproc, od, nil) { _, _, _, outData, _ in
    for b in UnsafeMutableAudioBufferListPointer(outData) { if let p = b.mData { memset(p, 0, Int(b.mDataByteSize)) } }
  }
  AudioDeviceStart(od, oproc)
  print("ready")
  while true { sleep(1) }
case "foreign":
  let desc = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
  desc.name = args[2]; desc.isPrivate = false; desc.muteBehavior = .unmuted
  var tap = AudioObjectID(0)
  guard AudioHardwareCreateProcessTap(desc, &tap) == 0 else { print("ERR"); exit(1) }
  print("ready")
  signal(SIGTERM, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
  src.setEventHandler { AudioHardwareDestroyProcessTap(tap); exit(0) }
  src.resume()
  dispatchMain()
case "read":
  // Prints "frames <bytes> <nilData>" every 100 ms for as long as it runs.
  let id = objects(kAudioHardwarePropertyDevices).first { str($0, kAudioDevicePropertyDeviceUID) == args[2] }!
  var bytes = 0, nils = 0
  var proc: AudioDeviceIOProcID?
  AudioDeviceCreateIOProcIDWithBlock(&proc, id, nil) { _, inData, _, _, _ in
    let l = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inData))
    for b in l { if b.mData == nil { nils += 1 } else { bytes += Int(b.mDataByteSize) } }
  }
  AudioDeviceStart(id, proc)
  while true { usleep(100_000); print("frames \\(bytes) \\(nils)") }
default: exit(2)
}
`;
let fixtureBuilt = false;
const work = mkdtempSync(join(tmpdir(), 'av-tap-check-'));
const fixturePath = join(work, 'fixture');
function buildFixture() {
  if (fixtureBuilt) return fixturePath;
  writeFileSync(join(work, 'fixture.swift'), FIXTURE_SWIFT);
  execFileSync('swiftc', ['-O', join(work, 'fixture.swift'), '-o', fixturePath,
    '-framework', 'CoreAudio', '-framework', 'AudioToolbox'], { stdio: 'pipe' });
  fixtureBuilt = true;
  return fixturePath;
}
const fx = (...args) => execFileSync(buildFixture(), args, { encoding: 'utf8' }).trim();
const liveTaps = () => {
  const raw = fx('list');
  return raw ? JSON.parse(`[${raw}]`) : [];
};
const ourTaps = () => liveTaps().filter((n) => n.startsWith(OUR_TAP_PREFIX));

// ── Process wrapper ────────────────────────────────────────────────────────
const live = new Set();
function lineBuffer(child) {
  const out = [];
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (l) out.push(l);
    }
  });
  return out;
}
async function waitFor(pred, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (pred()) return true; await sleep(25); }
  return pred();
}
function track(child) {
  live.add(child);
  child.on('exit', () => live.delete(child));
  return new Promise((r) => child.on('exit', (code, sig) => r({ code, sig })));
}
// `stdio` is a parameter because the exit-path assertions need stdin to be a
// pipe: the helper only watches stdin for a dead parent when it IS one, and
// 'ignore' hands it /dev/null, which reads EOF the instant it is opened.
async function startHelper(stdio = ['ignore', 'pipe', 'inherit']) {
  const child = spawn(helperPath, ['run', '--no-mute', '--exclude-prefix', OWN_BUNDLE_PREFIX],
    { stdio });
  const exited = track(child);
  const out = lineBuffer(child);
  const parse = () => out.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  await waitFor(() => parse().some((m) => m.kind === 'ready' || m.kind === 'error'), READY_TIMEOUT_MS);
  return { child, exited, messages: parse, ready: parse().find((m) => m.kind === 'ready') };
}
function stopHelper(h) {
  h.child.kill('SIGTERM');
  return Promise.race([h.exited, sleep(EXIT_TIMEOUT_MS).then(() => 'timeout')]);
}
function startReader(aggregateUid) {
  const child = spawn(buildFixture(), ['read', aggregateUid], { stdio: ['ignore', 'pipe', 'inherit'] });
  track(child);
  const out = lineBuffer(child);
  const latest = () => {
    const l = out.filter((x) => x.startsWith('frames ')).pop();
    return l ? l.split(' ').slice(1).map(Number) : [0, 0];
  };
  return { child, latest };
}
function startStandin() {
  const dir = join(work, 'Standin.app/Contents');
  mkdirSync(join(dir, 'MacOS'), { recursive: true });
  writeFileSync(join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${STANDIN_BUNDLE_ID}</string>
<key>CFBundleExecutable</key><string>standin</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`);
  copyFileSync(buildFixture(), join(dir, 'MacOS/standin'));
  chmodSync(join(dir, 'MacOS/standin'), 0o755);
  const child = spawn(join(dir, 'MacOS/standin'), ['client'], { stdio: ['ignore', 'pipe', 'inherit'] });
  track(child);
  return child;
}
const sweepAll = () => {
  try { execFileSync(helperPath, ['sweep'], { stdio: 'pipe' }); } catch {}
};

try {
  // ── tap-1 ──
  const exists = existsSync(helperPath);
  let universal = false;
  let why = 'build/helpers/avtap not found';
  if (exists) {
    const archs = execFileSync('lipo', ['-archs', helperPath], { encoding: 'utf8' }).trim();
    universal = archs.includes('arm64') && archs.includes('x86_64');
    why = `lipo reports: ${archs}`;
  }
  record('tap-1', exists && universal, why);

  if (!exists) {
    // Nothing below can run without the helper. They are FAILURES, not skips:
    // a check that goes quiet when its subject is missing is the one that
    // reports green on a machine where the feature does not exist.
    for (const id of Object.keys(NAMES).slice(1)) record(id, false, 'not run: build/helpers/avtap not found');
  } else {
    sweepAll();
    const inputBefore = fx('default-input');

    // Stand-in for our own app: without a running process under the prefix,
    // an empty exclude list would look identical to a working one (tap-4).
    const standin = startStandin();
    const standinUp = await waitFor(() => {
      try { return JSON.parse(fx('excluded', 'none', OWN_BUNDLE_PREFIX)).running.includes(STANDIN_BUNDLE_ID); }
      catch { return false; }
    }, READY_TIMEOUT_MS);

    // ── tap-2, tap-3, tap-4, tap-10: one live helper ──
    const h = await startHelper();
    const ready = h.ready;
    const streams = ready ? Number(fx('streams', ready.aggregateUid)) : -1;
    record('tap-2', !!ready && !!ready.aggregateUid && ready.inputStreams === 1 && streams === 1,
      ready ? `helper says ${ready.inputStreams}, device has ${streams}` : JSON.stringify(h.messages()));
    const inputRightAway = fx('default-input');

    // Bytes, not enumeration: this is the assertion that proves audio flows.
    let bytes = 0, nils = -1;
    if (ready) {
      const reader = startReader(ready.aggregateUid);
      await sleep(READ_WINDOW_MS);
      [bytes, nils] = reader.latest();
      reader.child.kill('SIGKILL');
    }
    record('tap-3', bytes > 0 && nils === 0, `bytes=${bytes} nilData=${nils}`);

    // Sampled twice, and only for a helper that really came up: with no
    // aggregate there is nothing to adopt, so "unchanged" would be vacuous, and
    // adoption could land after the first sample rather than at it.
    const inputLater = fx('default-input');
    record('tap-10', !!ready && inputRightAway === inputBefore && inputLater === inputBefore,
      ready ? `default input was ${inputBefore}, then ${inputRightAway}, then ${inputLater}` : 'helper never became ready');

    // Exclusive mode means "everything except the listed processes". The
    // stand-in client guarantees a process under our prefix is running, so an
    // empty exclude list (what stereoGlobalTapButExcludeProcesses: [] gives)
    // cannot satisfy this: the stand-in must be on the list.
    const exc = ready ? JSON.parse(fx('excluded', ready.tapName, OWN_BUNDLE_PREFIX)) : null;
    record('tap-4',
      !!exc && exc.found && exc.exclusive && String(ready.tapName).startsWith(OUR_TAP_PREFIX)
        && exc.running.includes(STANDIN_BUNDLE_ID) && exc.running.every((b) => exc.listed.includes(b)),
      `${JSON.stringify(exc)} (stand-in ${standinUp ? 'running' : 'NEVER REGISTERED as an audio process'})`);

    // ── tap-5: clean teardown ──
    const exit5 = await stopHelper(h);
    await sleep(SETTLE_MS);
    // The aggregate is checked as well as the tap: destroying one does not
    // destroy the other, and a leaked aggregate lists as a phantom input.
    const aggStreams = ready ? Number(fx('streams', ready.aggregateUid)) : -1;
    record('tap-5', !!ready && exit5 !== 'timeout' && ourTaps().length === 0 && aggStreams === -1,
      `ready=${!!ready} exit=${JSON.stringify(exit5)} taps=${JSON.stringify(ourTaps())} aggregate streams=${aggStreams} (-1 = gone)`);

    // ── tap-6: SIGKILL leaks, the next create sweeps ──
    const victim = await startHelper();
    victim.child.kill('SIGKILL');
    await victim.exited;
    await sleep(SETTLE_MS);
    const leaked = ourTaps();
    const next = await startHelper();
    const afterSweep = ourTaps();
    // Exactly one of ours may remain: the new helper's own.
    record('tap-6', leaked.length === 1 && afterSweep.length === 1 && afterSweep[0] !== leaked[0],
      `leaked=${JSON.stringify(leaked)} after=${JSON.stringify(afterSweep)}`);

    // ── tap-8: a running helper's tap is not another helper's stray ──
    const second = await startHelper();
    record('tap-8', ourTaps().length === 2, `live taps: ${JSON.stringify(ourTaps())}`);
    await stopHelper(second);

    // ── tap-7: someone else's tap survives every sweep ──
    const foreign = spawn(buildFixture(), ['foreign', FOREIGN_TAP_NAME], { stdio: ['ignore', 'pipe', 'inherit'] });
    track(foreign);
    const fl = lineBuffer(foreign);
    await waitFor(() => fl.includes('ready'), READY_TIMEOUT_MS);
    sweepAll();
    const third = await startHelper();
    record('tap-7', liveTaps().includes(FOREIGN_TAP_NAME), `taps: ${JSON.stringify(liveTaps())}`);
    await stopHelper(third);
    foreign.kill('SIGTERM');
    await stopHelper(next);

    // ── tap-9: what actually stops delivery ──
    // Three claims, in the order they are established: frames are arriving;
    // killing the owner does NOT stop them, because the tap it leaked is still
    // live; destroying that tap does, promptly. The middle one is the reason
    // the first two are worth asserting — it is what says a frame counter
    // tracks the tap, not the process.
    const doomed = await startHelper();
    let stopMs = Infinity;
    let flowingBeforeKill = false;
    let stillFlowingAfterKill = false;
    if (doomed.ready) {
      const reader = startReader(doomed.ready.aggregateUid);
      let lastBytes = 0;
      let lastGrowth = Date.now();
      const poll = setInterval(() => {
        const [b] = reader.latest();
        if (b > lastBytes) { lastBytes = b; lastGrowth = Date.now(); }
      }, 50);
      await sleep(READ_WINDOW_MS);
      // Delivery must have been flowing before the kill. A reader that never
      // got a byte "stops" instantly, which proves nothing about the helper.
      flowingBeforeKill = lastBytes > 0;
      doomed.child.kill('SIGKILL');
      await sleep(LEAK_OBSERVE_MS);
      stillFlowingAfterKill = Date.now() - lastGrowth < LEAK_STALENESS_MS;
      // Now destroy the leak the SIGKILL left, and time the real stop. The
      // sweep is synchronous, so the spawn it costs lands inside the measured
      // interval — which is how DELIVERY_STOP_DEADLINE_MS was measured too.
      const destroyedAt = Date.now();
      sweepAll();
      await sleep(DELIVERY_STOP_DEADLINE_MS * 2);
      clearInterval(poll);
      stopMs = Math.max(0, lastGrowth - destroyedAt);
      reader.child.kill('SIGKILL');
    }
    record('tap-9', flowingBeforeKill && stillFlowingAfterKill && stopMs <= DELIVERY_STOP_DEADLINE_MS,
      `flowing before the kill=${flowingBeforeKill}, still flowing after it=${stillFlowingAfterKill}`
        + `, last frame ${stopMs} ms after the destroy`);

    // ── tap-11 … tap-14: every stop hands the tap back ──
    // SIGHUP and SIGQUIT are here because they are not hypothetical: SIGHUP
    // reaches the whole process group when a terminal session ends, and
    // closing the terminal `npm run dev` runs in is an ordinary thing to do.
    // Each of these terminates by default, and a muted tap left behind by one
    // is a silent Mac with no owner to ask.
    const exitPath = async (id, stdio, stop) => {
      const h = await startHelper(stdio);
      const name = h.ready?.tapName;
      await sleep(STILL_RUNNING_MS);
      // Both guards are anti-vacuity. A helper that tore itself down the
      // instant it started would otherwise pass this perfectly: it has exited,
      // and its tap is indeed gone.
      const running = h.child.exitCode === null;
      const liveBefore = !!name && ourTaps().includes(name);
      if (!name || !running || !liveBefore) {
        record(id, false,
          `ready=${!!name} still running before the stop=${running} tap live before the stop=${liveBefore}`);
        if (running) h.child.kill('SIGTERM');
        return;
      }
      stop(h);
      const result = await Promise.race([h.exited, sleep(EXIT_TIMEOUT_MS).then(() => 'timeout')]);
      await sleep(SETTLE_MS);
      const gone = !ourTaps().includes(name);
      // Exit 0 specifically: the helper confirms its own teardown by re-reading
      // the tap list and exits 1 if anything survived, so a non-zero exit here
      // is the helper telling us it failed to hand the tap back.
      record(id, result !== 'timeout' && result.code === 0 && gone,
        `exit=${JSON.stringify(result)} tap=${gone ? 'gone' : 'STILL LIVE'}`);
    };

    await exitPath('tap-11', ['ignore', 'pipe', 'inherit'], (h) => h.child.kill('SIGTERM'));
    await exitPath('tap-12', ['ignore', 'pipe', 'inherit'], (h) => h.child.kill('SIGHUP'));
    await exitPath('tap-13', ['ignore', 'pipe', 'inherit'], (h) => h.child.kill('SIGQUIT'));
    await exitPath('tap-14', ['pipe', 'pipe', 'inherit'], (h) => h.child.stdin.end());

    // ── tap-15: a dead parent takes the tap with it ──
    // The one leak nothing else here can reach. An orphaned helper is still
    // running, so the next launch's sweep sees a live owner and leaves its tap
    // alone — correctly, and uselessly, which switches off the only automatic
    // recovery there is in exactly the case that needs it.
    //
    // The SIGKILL falls on the PARENT, which holds no tap. The helper that
    // holds it is never killed; it is given the chance to notice and hand it
    // back, which is the whole point.
    const parentPath = join(work, 'orphan-parent.mjs');
    writeFileSync(parentPath, `import { spawn } from 'node:child_process';
const child = spawn(${JSON.stringify(helperPath)},
  ['run', '--no-mute', '--exclude-prefix', ${JSON.stringify(OWN_BUNDLE_PREFIX)}],
  { stdio: ['pipe', 'pipe', 'ignore'] });
process.stdout.write(JSON.stringify({ kind: 'spawned', helperPid: child.pid }) + '\\n');
child.stdout.on('data', (d) => process.stdout.write(String(d)));
setInterval(() => {}, 1000);
`);
    const parent = spawn(process.execPath, [parentPath], { stdio: ['ignore', 'pipe', 'inherit'] });
    track(parent);
    const parentOut = lineBuffer(parent);
    const parentMsgs = () => parentOut
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    await waitFor(() => parentMsgs().some((m) => m.kind === 'ready'), READY_TIMEOUT_MS);
    const orphanReady = parentMsgs().find((m) => m.kind === 'ready');
    const orphanPid = parentMsgs().find((m) => m.kind === 'spawned')?.helperPid;
    const orphanLive = !!orphanReady && ourTaps().includes(orphanReady.tapName);
    const pidGone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
    let helperGone = false;
    let tapGone = false;
    if (orphanReady && orphanLive && orphanPid) {
      parent.kill('SIGKILL');
      helperGone = await waitFor(() => pidGone(orphanPid), EXIT_TIMEOUT_MS);
      tapGone = !ourTaps().includes(orphanReady.tapName);
    }
    record('tap-15', orphanLive && helperGone && tapGone,
      `tap live before the kill=${orphanLive} helper gone=${helperGone} tap gone=${tapGone}`);
    // Nothing else can reach this one: its owner is alive, so the sweep in the
    // finally block is required to leave it alone. SIGTERM, never SIGKILL —
    // the helper is holding a tap.
    if (orphanPid && !helperGone) { try { process.kill(orphanPid, 'SIGTERM'); } catch {} }

    // ── tap-16: the crash record's by-name destroy ──
    // The ordinary sweep refuses a tap whose pid is alive, so a leaked tap
    // whose pid was reused is unsweepable; captureTap.ts destroys the recorded
    // name instead. This is the helper half: the owner here is ALIVE and the
    // tap must go anyway, while a name outside our prefix must not.
    const named = await startHelper();
    const keeper = spawn(buildFixture(), ['foreign', FOREIGN_TAP_NAME], { stdio: ['ignore', 'pipe', 'inherit'] });
    track(keeper);
    const keeperOut = lineBuffer(keeper);
    await waitFor(() => keeperOut.includes('ready'), READY_TIMEOUT_MS);
    let destroyedLive = false;
    if (named.ready) {
      const liveBefore = ourTaps().includes(named.ready.tapName);
      execFileSync(helperPath, ['destroy', named.ready.tapName], { stdio: 'pipe' });
      destroyedLive = liveBefore && !ourTaps().includes(named.ready.tapName);
    }
    try { execFileSync(helperPath, ['destroy', FOREIGN_TAP_NAME], { stdio: 'pipe' }); } catch {}
    const foreignKept = liveTaps().includes(FOREIGN_TAP_NAME);
    record('tap-16', destroyedLive && foreignKept,
      `live tap destroyed=${destroyedLive} foreign tap kept=${foreignKept}`);
    await stopHelper(named);
    keeper.kill('SIGTERM');
  }
} finally {
  // Always put the machine back: ask helpers to stop, then sweep whatever a
  // SIGKILLed one left behind.
  for (const c of live) { try { c.kill('SIGTERM'); } catch {} }
  await sleep(SETTLE_MS);
  if (existsSync(helperPath)) sweepAll();
  rmSync(work, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.pass).length;
if (failed) {
  console.error(`\n${failed} tap check(s) failed.`);
  process.exit(1);
}
console.log('\nAll tap checks passed.');

// System audio capture through a Core Audio process tap, held for exactly as
// long as this process lives.
//
// This is the only code in the app that can silence the whole machine. A tap
// created with `.muted` mutes its sources upstream of every output device, so
// a leaked one keeps the Mac silent after the owning process is gone,
// survives switching to AirPods or the speakers, and reads as normal in
// `osascript -e 'get volume settings'`. It presents as hardware failure. That
// happened here on 2026-09-18, and the cleanup of the day reported "0 leaked
// devices" while the tap was still live, because it swept aggregates and taps
// are a separate object type with a separate lifetime.
//
// Three rules come out of that, and every line below serves one of them:
//   1. Sweep strays before creating, by name AND a dead owner pid, so another
//      app's tap and a second instance's live tap both survive.
//   2. Tear down on every exit path. SIGTERM, SIGINT, SIGHUP and SIGQUIT are
//      handled, SIGPIPE cannot kill us, and stdin closing means the parent
//      died and takes the tap with it. SIGKILL is the only way left to orphan
//      a muted tap, so the caller must never send one.
//   3. Own one tap and one aggregate, nothing else, for as short a time as
//      the feature is in use.
//
// Commands (stdout is one JSON object per line, and nothing else):
//   avtap run --mute|--no-mute --exclude-prefix <bundle-id-prefix>
//       {"kind":"swept","taps":N,"aggregates":N}
//       {"kind":"ready","aggregateUid":"…","tapName":"…","inputStreams":1}
//       {"kind":"error","code":"permission|unsupported-os|create-failed","message":"…","osStatus":N|null,"permission":bool}
//   avtap sweep
//       {"kind":"swept","taps":N,"aggregates":N}
//   avtap destroy "AV Capture <pid>"
//       {"kind":"swept","taps":N,"aggregates":N}
//       Destroys that one tap and its aggregate even if <pid> is alive.
//       Exit 0 even when nothing matched: already gone is the goal state.
//
// Human-readable diagnostics go to stderr so stdout stays machine-readable.

import AudioToolbox
import CoreAudio
import Foundation

// ── Names, and why both halves carry a pid ───────────────────────────
//
// A fixed name would make a second app instance sweep the first one's LIVE
// tap, and running a second copy with --user-data-dir is routine here. A
// purely random name would make a leak from an older version unrecognisable,
// which is safety rule 1. So: a stable prefix a sweep can match, plus the
// owning pid so liveness is checkable from any process.

private let tapNamePrefix = "AV Capture"
private let aggregateUidPrefix = "com.omkar.audiovisualizer.tap."
private let tapName = "\(tapNamePrefix) \(getpid())"
private let aggregateUid = "\(aggregateUidPrefix)\(getpid())"

/// CoreAudio publishes a new aggregate asynchronously, so the creating process
/// does not see its own device in an immediate enumeration. `ready` is held
/// back until the streams appear, so the caller never opens a device that is
/// not there yet.
private let aggregatePublishTimeoutMs = 4000
private let aggregatePollIntervalMs = 50

/// How long a destroy has to actually take effect before teardown calls it a
/// survivor. Unpublishing is asynchronous too, so the read-back has to be
/// given the same patience the publish poll above gets.
private let destroyConfirmTimeoutMs = 500
private let destroyConfirmPollIntervalMs = 25

// ── Output ───────────────────────────────────────────────────────────

/// write(2) and not FileHandle.write, which raises an Objective-C exception
/// Swift cannot catch when the pipe at the other end is closed. SIGPIPE is
/// ignored (see installSignalHandlers), so a write to a dead parent returns
/// EPIPE here instead of killing the process — and a dead parent must not be
/// able to abort us part-way through teardown, which is the one moment the
/// tap's fate depends on this process staying alive.
private func writeAll(_ fd: Int32, _ data: Data) {
    data.withUnsafeBytes { raw in
        guard let base = raw.baseAddress else { return }
        var offset = 0
        while offset < raw.count {
            let written = write(fd, base.advanced(by: offset), raw.count - offset)
            if written > 0 { offset += written; continue }
            if written < 0, errno == EINTR { continue }
            return // EPIPE or EBADF: nobody is reading, and there is nothing to do about it
        }
    }
}

private func emitLine(_ payload: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]) else { return }
    writeAll(STDOUT_FILENO, data + Data("\n".utf8))
}

private func note(_ message: String) {
    writeAll(STDERR_FILENO, Data("avtap: \(message)\n".utf8))
}

/// Core Audio errors are FourCC ('!obj', 'nope', …) and unreadable as decimals.
private func fourCC(_ v: OSStatus) -> String {
    let n = UInt32(bitPattern: v)
    let bytes = [UInt8((n >> 24) & 0xff), UInt8((n >> 16) & 0xff),
                 UInt8((n >> 8) & 0xff), UInt8(n & 0xff)]
    guard let s = String(bytes: bytes, encoding: .ascii),
          s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == " " || $0 == "!" || $0 == "?") })
    else { return "" }
    return " ('\(s)')"
}

/// Whether a failure to create the tap was the System Audio Recording grant
/// being refused, which the caller must tell apart from everything else: a
/// refusal falls back to the other capture path, any other failure is a bug.
///
/// NOT measured. There is no API that asks whether the grant is held, and
/// finding out which status a refusal returns means revoking it, which raises
/// a prompt. `kAudioHardwareIllegalOperationError` is what the API documents
/// for an operation it will not perform; everything else reports false, so a
/// wrong guess here costs a failure labelled as a bug rather than a refusal,
/// never a silent success.
private func looksLikePermissionRefusal(_ status: OSStatus?) -> Bool {
    status == kAudioHardwareIllegalOperationError
}

// ── Property plumbing ────────────────────────────────────────────────

/// Element 0 is the master channel, spelled as a literal rather than
/// kAudioObjectPropertyElementMain because that constant is macOS 12+ and this
/// binary is built against the app's 11.0 floor. The tap API's own 14.2
/// requirement is handled by the availability gate at the bottom, not here.
private let masterElement = AudioObjectPropertyElement(0)

private let systemObject = AudioObjectID(kAudioObjectSystemObject)

private func address(_ selector: AudioObjectPropertySelector,
                     _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal)
    -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: masterElement)
}

private func objectList(_ selector: AudioObjectPropertySelector) -> [AudioObjectID] {
    var addr = address(selector)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(systemObject, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(systemObject, &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
}

private func stringProperty(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String {
    var addr = address(selector)
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    var value: Unmanaged<CFString>?
    let status = withUnsafeMutablePointer(to: &value) {
        AudioObjectGetPropertyData(id, &addr, 0, nil, &size, $0)
    }
    guard status == noErr, let cf = value else { return "" }
    return cf.takeRetainedValue() as String
}

private func inputStreamCount(_ id: AudioObjectID) -> Int {
    var addr = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr else { return 0 }
    return Int(size) / MemoryLayout<AudioObjectID>.size
}

/// kill(0, …) signals the whole process group, so a name that parsed to 0 must
/// never reach here — it would report "alive" for a pid that is not a process.
private func processIsAlive(_ pid: pid_t) -> Bool {
    guard pid > 0 else { return false }
    return kill(pid, 0) == 0 || errno == EPERM
}

// ── Live state, torn down on every exit path ─────────────────────────

nonisolated(unsafe) var tapId = AudioObjectID(kAudioObjectUnknown)
nonisolated(unsafe) var aggregateId = AudioObjectID(kAudioObjectUnknown)
nonisolated(unsafe) var signalSources: [DispatchSourceSignal] = []
nonisolated(unsafe) var stdinSource: DispatchSourceRead?

/// Whether `id` has really left `selector`'s list. CoreAudio publishes and
/// unpublishes asynchronously, so a correct destroy can still appear in an
/// immediate enumeration — poll before concluding anything survived.
private func objectIsGone(_ id: AudioObjectID, from selector: AudioObjectPropertySelector) -> Bool {
    let deadline = Date().addingTimeInterval(Double(destroyConfirmTimeoutMs) / 1000)
    while Date() < deadline {
        if !objectList(selector).contains(id) { return true }
        usleep(UInt32(destroyConfirmPollIntervalMs) * 1000)
    }
    return !objectList(selector).contains(id)
}

/// Returns false if anything we created is still there afterwards. The caller
/// must carry that into its exit code: Task 3 deletes the crash record on a
/// clean teardown, so a teardown that reports success while the tap is live
/// deletes the only record of the tap that needs finding. That is the exact
/// shape of the 2026-09-18 incident.
///
/// The verdict comes from re-reading the object lists, never from the
/// destroy's return value — trusting that return value is what failed in
/// September.
@discardableResult
@available(macOS 14.2, *)
func teardown() -> Bool {
    var ok = true
    // Aggregate first, tap second: the aggregate lists the tap as its only
    // sub-device, and the tap is the half that silences the machine, so it is
    // the half that must not be left behind.
    if aggregateId != kAudioObjectUnknown {
        let id = aggregateId
        let status = AudioHardwareDestroyAggregateDevice(id)
        aggregateId = kAudioObjectUnknown
        if !objectIsGone(id, from: kAudioHardwarePropertyDevices) {
            note("aggregate '\(aggregateUid)' is STILL LISTED after being destroyed — OSStatus \(status)\(fourCC(status))")
            ok = false
        }
    }
    if tapId != kAudioObjectUnknown {
        let id = tapId
        let status = AudioHardwareDestroyProcessTap(id)
        tapId = kAudioObjectUnknown
        if !objectIsGone(id, from: kAudioHardwarePropertyTapList) {
            note("tap '\(tapName)' is STILL LIVE after being destroyed — OSStatus \(status)\(fourCC(status))"
                + ". If this tap was muted, this machine is silent until it is destroyed.")
            ok = false
        }
    }
    return ok
}

@available(macOS 14.2, *)
func fail(_ message: String, status: OSStatus? = nil) -> Never {
    teardown()
    emitLine(["kind": "error",
              "code": looksLikePermissionRefusal(status) ? "permission" : "create-failed",
              "message": status.map { "\(message) — OSStatus \($0)\(fourCC($0))" } ?? message,
              "osStatus": status.map { Int($0) } ?? NSNull(),
              "permission": looksLikePermissionRefusal(status)])
    exit(1)
}

/// Installed BEFORE the tap is created, so there is no window in which a tap
/// is live and SIGTERM still means "die without running teardown". A dispatch
/// source rather than signal(2) because teardown calls into CoreAudio, which
/// is not safe to do from a signal handler.
///
/// All four signals, not just the two a caller would send deliberately: SIGHUP
/// reaches the whole process group when a terminal session ends, and closing
/// the terminal that `npm run dev` is running in is an ordinary thing to do
/// here. Each of these terminates by default, which with a muted tap means a
/// silent Mac and no owner left to ask.
@available(macOS 14.2, *)
func installSignalHandlers() {
    // SIGPIPE has no teardown of its own because it must never fire: the
    // writes this process makes after `ready` are the teardown-failure notes,
    // so a parent that has gone away could otherwise kill us inside the one
    // routine that was handing the tap back.
    signal(SIGPIPE, SIG_IGN)
    for sig in [SIGINT, SIGTERM, SIGHUP, SIGQUIT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler {
            exit(teardown() ? 0 : 1)
        }
        source.resume()
        signalSources.append(source)
    }
}

/// Parent death is the one case the sweep's liveness rule cannot clean up: an
/// orphaned helper is still running, so the next launch sees a live owner and
/// leaves its tap alone — correctly, and uselessly. The user is left with a
/// silent Mac and a process they have no reason to know about.
///
/// Node's `spawn` gives stdin something that closes when the parent dies, so
/// EOF here is proof there is nobody left to send a SIGTERM.
///
/// Only when stdin is one of those things, and what counts was measured on
/// 2026-12-12 rather than assumed, because both ways of guessing it are
/// broken:
///   - `stdio: 'pipe'` is a SOCKETPAIR (S_IFSOCK, 0o140000), not a FIFO.
///     libuv does not use pipe(2) here, so a watcher that insists on S_IFIFO
///     never installs and this whole layer is dead code — which is exactly
///     what the first version of it did.
///   - `stdio: 'ignore'` is /dev/null (S_IFCHR), and a read source on it fires
///     EOF immediately. Watching that tears the tap down in the instant after
///     it is created. A terminal is S_IFCHR too, and a helper run by hand from
///     a shell must stay up; closing that terminal is SIGHUP's job, above.
@available(macOS 14.2, *)
func watchForParentExit() {
    var info = stat()
    guard fstat(STDIN_FILENO, &info) == 0 else { return }
    let kind = info.st_mode & S_IFMT
    guard kind == S_IFSOCK || kind == S_IFIFO else { return }
    let source = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
    source.setEventHandler {
        var byte: UInt8 = 0
        let got = read(STDIN_FILENO, &byte, 1)
        // Only EOF means the parent is gone. Anything it sends us is ignored:
        // this helper takes no commands on stdin.
        guard got == 0 else { return }
        note("stdin closed — the parent is gone, handing the tap back")
        exit(teardown() ? 0 : 1)
    }
    source.resume()
    stdinSource = source
}

// ── Sweeping strays ──────────────────────────────────────────────────

@available(macOS 14.2, *)
private func tapDescription(_ id: AudioObjectID) -> CATapDescription? {
    var addr = address(kAudioTapPropertyDescription)
    var size = UInt32(MemoryLayout<Unmanaged<CATapDescription>?>.size)
    var value: Unmanaged<CATapDescription>?
    let status = withUnsafeMutablePointer(to: &value) {
        AudioObjectGetPropertyData(id, &addr, 0, nil, &size, $0)
    }
    guard status == noErr else { return nil }
    return value?.takeRetainedValue()
}

/// The owning pid a name or UID of ours carries, or nil if this one is not
/// ours to judge. Returning nil means "leave it alone": a tap can only be
/// destroyed on proof that its owner is gone, and an unparseable tail is not
/// proof of anything.
private func ownerPid(of identifier: String, after prefix: String) -> pid_t? {
    guard identifier.hasPrefix(prefix) else { return nil }
    let tail = identifier.dropFirst(prefix.count).trimmingCharacters(in: .whitespaces)
    guard let pid = pid_t(tail), pid > 0 else { return nil }
    return pid
}

/// Destroy a tap only when the name is ours AND its owner is not running.
/// Either half alone is wrong: matching on the name alone destroys a second
/// running instance's live tap, and anything looser destroys the taps Zoom,
/// Audio Hijack and every screen recorder create.
@available(macOS 14.2, *)
func sweepStrayTaps() -> Int {
    var destroyed = 0
    for id in objectList(kAudioHardwarePropertyTapList) {
        guard let name = tapDescription(id)?.name, name.hasPrefix(tapNamePrefix) else { continue }
        guard let pid = ownerPid(of: name, after: tapNamePrefix) else {
            note("leaving tap '\(name)' alone — the name carries no pid, so nothing proves its owner is gone")
            continue
        }
        // Our own pid can only appear here through pid reuse: this process has
        // not created its tap yet when the sweep runs.
        if pid != getpid(), processIsAlive(pid) {
            note("leaving tap '\(name)' alone — owner \(pid) is still running")
            continue
        }
        let status = AudioHardwareDestroyProcessTap(id)
        if status == noErr {
            note("destroyed stray tap '\(name)' (owner \(pid) is gone)")
            destroyed += 1
        } else {
            note("could not destroy stray tap '\(name)' — OSStatus \(status)\(fourCC(status))")
        }
    }
    return destroyed
}

/// Aggregates outlive the process that made them just as taps do, and a leaked
/// one lists as a phantom input device for every app on the machine.
@available(macOS 14.2, *)
func sweepStrayAggregates() -> Int {
    var destroyed = 0
    for id in objectList(kAudioHardwarePropertyDevices) {
        let uid = stringProperty(id, kAudioDevicePropertyDeviceUID)
        guard let pid = ownerPid(of: uid, after: aggregateUidPrefix) else { continue }
        if pid != getpid(), processIsAlive(pid) { continue }
        if AudioHardwareDestroyAggregateDevice(id) == noErr {
            note("destroyed stray aggregate '\(uid)'")
            destroyed += 1
        }
    }
    return destroyed
}

/// Destroy ONE named tap and its aggregate, whether or not the owner pid in
/// the name is alive. For the caller that holds a crash record from disk:
/// that record is proof the tap belonged to a run of ours that did not shut
/// down, which stands in for the liveness proof `sweep` demands. Pids wrap at
/// 99999, so without this a leaked tap whose pid was reused by any live
/// process is unsweepable forever, and in production that tap is muted.
/// Still refuses a name outside our prefix: this must never become a way to
/// destroy another app's tap.
@available(macOS 14.2, *)
func destroyNamed(_ name: String) -> (taps: Int, aggregates: Int) {
    guard let pid = ownerPid(of: name, after: tapNamePrefix) else {
        note("refusing to destroy '\(name)' — not one of our tap names")
        return (0, 0)
    }
    var aggregates = 0
    let uid = "\(aggregateUidPrefix)\(pid)"
    for id in objectList(kAudioHardwarePropertyDevices)
    where stringProperty(id, kAudioDevicePropertyDeviceUID) == uid {
        if AudioHardwareDestroyAggregateDevice(id) == noErr {
            note("destroyed recorded aggregate '\(uid)'")
            aggregates += 1
        }
    }
    var taps = 0
    for id in objectList(kAudioHardwarePropertyTapList) where tapDescription(id)?.name == name {
        let status = AudioHardwareDestroyProcessTap(id)
        if status == noErr {
            note("destroyed recorded tap '\(name)'")
            taps += 1
        } else {
            note("could not destroy recorded tap '\(name)' — OSStatus \(status)\(fourCC(status))")
        }
    }
    return (taps, aggregates)
}

@available(macOS 14.2, *)
func sweep() -> (taps: Int, aggregates: Int) {
    // Aggregates first for the same reason teardown does it in that order.
    let aggregates = sweepStrayAggregates()
    let taps = sweepStrayTaps()
    return (taps, aggregates)
}

// ── Creating the tap ─────────────────────────────────────────────────

/// Every CoreAudio process object whose bundle id starts with `prefix`.
///
/// By prefix and not by pid: the app's audio leaves Chromium's helper
/// (`…helper`), not the Electron main process, which has no CoreAudio object
/// at all — measured 2026-12-11. A prefix catches the renderer and plugin
/// helpers together and survives either of them restarting, where a pid does
/// not.
@available(macOS 14.2, *)
func audioProcessObjects(bundleIdPrefix prefix: String) -> [AudioObjectID] {
    objectList(kAudioHardwarePropertyProcessObjectList).filter {
        stringProperty($0, kAudioProcessPropertyBundleID).hasPrefix(prefix)
    }
}

@available(macOS 14.2, *)
func run(muted: Bool, excludePrefix: String) -> Never {
    // Before anything is created, always. This is the layer that covers a
    // previous run that was killed rather than asked to stop.
    let swept = sweep()
    emitLine(["kind": "swept", "taps": swept.taps, "aggregates": swept.aggregates])

    installSignalHandlers()
    watchForParentExit()

    let excluded = audioProcessObjects(bundleIdPrefix: excludePrefix)
    if excluded.isEmpty {
        // Not fatal — the tap still captures the rest of the machine — but it
        // means our own playback is being captured back into the aggregate,
        // which is a feedback loop. It happens when the tap is created before
        // the app's AudioContext exists, so the helper has no CoreAudio
        // presence to exclude yet.
        note("no audio process matches '\(excludePrefix)' — this capture will include our own playback")
    }

    let desc = CATapDescription(stereoGlobalTapButExcludeProcesses: excluded)
    desc.name = tapName
    // Chromium reads audio in a separate process from the one that creates the
    // tap, and a private tap delivers silence to anyone else — a `live` track
    // carrying nothing.
    desc.isPrivate = false
    desc.muteBehavior = muted ? .muted : .unmuted

    let tapStatus = AudioHardwareCreateProcessTap(desc, &tapId)
    guard tapStatus == noErr else {
        fail("could not create the process tap", status: tapStatus)
    }

    // Tap-only: no output device as a sub-device to anchor the clock, the way
    // Apple's sample does. That exposes a SECOND input stream, and Chromium
    // reads stream 0, which is silent forever while the device enumerates and
    // the track reports live. It is the difference between this working and
    // appearing impossible.
    let dict: [String: Any] = [
        kAudioAggregateDeviceNameKey: tapName,
        kAudioAggregateDeviceUIDKey: aggregateUid,
        kAudioAggregateDeviceIsPrivateKey: false,
        kAudioAggregateDeviceIsStackedKey: false,
        kAudioAggregateDeviceTapAutoStartKey: true,
        kAudioAggregateDeviceSubDeviceListKey: [],
        kAudioAggregateDeviceTapListKey: [
            [
                kAudioSubTapDriftCompensationKey: true,
                kAudioSubTapUIDKey: desc.uuid.uuidString,
            ],
        ],
    ]
    let aggregateStatus = AudioHardwareCreateAggregateDevice(dict as CFDictionary, &aggregateId)
    guard aggregateStatus == noErr else {
        fail("could not create the aggregate device", status: aggregateStatus)
    }

    var streams = inputStreamCount(aggregateId)
    let deadline = Date().addingTimeInterval(Double(aggregatePublishTimeoutMs) / 1000)
    while streams == 0, Date() < deadline {
        usleep(UInt32(aggregatePollIntervalMs) * 1000)
        streams = inputStreamCount(aggregateId)
    }
    // Enforced here, not reported. Chromium reads stream 0 and nothing else,
    // so an aggregate with two streams delivers zero-filled frames forever:
    // the track is live, the frame watchdog sees frames, and with the tap
    // muted the Mac is silent while the app plays nothing. No downstream check
    // can see that, and the renderer already falls back on any terminal
    // failure, so refusing to say `ready` is the whole guard. fail() tears the
    // tap and aggregate down first.
    if streams != 1 {
        fail("aggregate '\(aggregateUid)' exposes \(streams) input streams, not 1; the audio would not be where the renderer reads it")
    }

    emitLine(["kind": "ready",
              "aggregateUid": aggregateUid,
              "tapName": tapName,
              "inputStreams": streams])

    // The tap lives exactly as long as this process. Nothing here polls or
    // reads audio; the renderer opens the aggregate by its own route. The run
    // loop exists so the signal and stdin sources can fire — a blocked main
    // queue is a tap that cannot be handed back.
    dispatchMain()
}

// ── Entry point ──────────────────────────────────────────────────────

let args = Array(CommandLine.arguments.dropFirst())
let usage = "usage: avtap run --mute|--no-mute --exclude-prefix <bundle-id-prefix> | avtap sweep | avtap destroy <tap name>"

// `if` and not `guard`, because top-level code does not narrow availability
// the way a function body does: every call below has to sit inside the check.
if #available(macOS 14.2, *) {
    switch args.first {
    case "run":
        // No flag means unmuted. Muting is the half that can leave the machine
        // silent, so it is never the thing a typo gets you.
        let muted = args.contains("--mute") && !args.contains("--no-mute")
        guard let i = args.firstIndex(of: "--exclude-prefix"), i + 1 < args.count,
              !args[i + 1].isEmpty else {
            // An empty prefix matches every bundle id, which would exclude the
            // whole machine and capture nothing.
            fail("--exclude-prefix needs a non-empty bundle-id prefix. \(usage)")
        }
        run(muted: muted, excludePrefix: args[i + 1])

    case "sweep":
        let swept = sweep()
        emitLine(["kind": "swept", "taps": swept.taps, "aggregates": swept.aggregates])
        exit(0)

    case "destroy":
        guard args.count == 2 else { fail(usage) }
        let destroyed = destroyNamed(args[1])
        emitLine(["kind": "swept", "taps": destroyed.taps, "aggregates": destroyed.aggregates])
        exit(0)

    default:
        fail(usage)
    }
} else {
    // The caller falls back to the capture path that works everywhere. This is
    // not a permission problem and must not be reported as one.
    emitLine(["kind": "error",
              "code": "unsupported-os",
              "message": "process taps need macOS 14.2 or newer; this is "
                  + ProcessInfo.processInfo.operatingSystemVersionString,
              "osStatus": NSNull(),
              "permission": false])
    exit(1)
}

//
//  Core Audio tap PROBE — answers the three gating unknowns from
//  docs/superpowers/specs/2026-12-11-coreaudio-tap-capture-design.md
//
//  Separate binary from `main.swift` on purpose: that file is the record of
//  what was measured on 2026-09-18 and is left alone. The helpers below are
//  duplicated from it rather than shared, because `main.swift` is a Swift
//  top-level-code file and cannot be linked with a second one.
//
//  Build:
//    swiftc -O tapprobe.swift -o tapprobe -framework CoreAudio -framework AudioToolbox
//
//  Usage:
//    tapprobe --processes            # Q1: every audio process, pid + bundle id + running state
//    tapprobe --exclusion PID        # Q1: can we exclude that pid, playing or idle
//    tapprobe --default-input        # Q3b: does our aggregate steal the default input device
//    tapprobe --endurance SECONDS    # Q3a: does delivery survive device churn and sleep
//    tapprobe --mutability           # Q2: can a live tap's mute behaviour be changed
//    tapprobe --cleanup              # destroy anything this probe leaked
//
//  SAFETY
//  ------
//  Every mode here creates UNMUTED taps, which carry no silencing risk, with
//  one exception: `--mutability` must briefly attempt a muted state, because
//  that is the thing under test. It is the only mode that can affect what you
//  hear, it restores immediately, and it refuses to run without
//  --i-know-this-mutes.
//
//  Never SIGKILL this process. SIGTERM (or Ctrl-C) so teardown runs. A leaked
//  MUTED tap silences the whole Mac upstream of every output device; a leaked
//  unmuted tap is merely clutter. See the 2026-09-18 incident in README.md.
//

import AudioToolbox
import CoreAudio
import Foundation

setvbuf(stdout, nil, _IONBF, 0)

// ── Error plumbing ───────────────────────────────────────────────────────

enum ProbeError: Error, CustomStringConvertible {
    case os(String, OSStatus)
    case msg(String)

    var description: String {
        switch self {
        case let .os(what, st): return "\(what) failed — OSStatus \(st) \(fourCC(st))"
        case let .msg(m): return m
        }
    }
}

/// Core Audio errors are FourCC ('!obj', 'nope', …) and unreadable as decimals.
func fourCC(_ v: OSStatus) -> String {
    let n = UInt32(bitPattern: v)
    let bytes = [UInt8((n >> 24) & 0xff), UInt8((n >> 16) & 0xff),
                 UInt8((n >> 8) & 0xff), UInt8(n & 0xff)]
    guard let s = String(bytes: bytes, encoding: .ascii),
          s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == " " || $0 == "!" || $0 == "?") })
    else { return "" }
    return "('\(s)')"
}

func check(_ status: OSStatus, _ what: String) throws {
    guard status == noErr else { throw ProbeError.os(what, status) }
}

// ── Property helpers ─────────────────────────────────────────────────────

let systemObject = AudioObjectID(kAudioObjectSystemObject)

func address(_ selector: AudioObjectPropertySelector,
             _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal)
    -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector,
                               mScope: scope,
                               mElement: kAudioObjectPropertyElementMain)
}

func stringProperty(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
    var addr = address(selector)
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    var out: Unmanaged<CFString>?
    let status = withUnsafeMutablePointer(to: &out) {
        AudioObjectGetPropertyData(id, &addr, 0, nil, &size, $0)
    }
    guard status == noErr, let cf = out else { return nil }
    return cf.takeRetainedValue() as String
}

func uint32Property(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
    var addr = address(selector)
    var out: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &out) == noErr else { return nil }
    return out
}

func pidProperty(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> pid_t? {
    var addr = address(selector)
    var out: pid_t = 0
    var size = UInt32(MemoryLayout<pid_t>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &out) == noErr else { return nil }
    return out
}

func objectList(_ selector: AudioObjectPropertySelector) -> [AudioObjectID] {
    var addr = address(selector)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(systemObject, &addr, 0, nil, &size) == noErr,
          size > 0 else { return [] }
    let count = Int(size) / MemoryLayout<AudioObjectID>.size
    var ids = [AudioObjectID](repeating: 0, count: count)
    guard AudioObjectGetPropertyData(systemObject, &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
}

func defaultDevice(_ selector: AudioObjectPropertySelector) -> AudioObjectID? {
    var addr = address(selector)
    var out = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(systemObject, &addr, 0, nil, &size, &out) == noErr else { return nil }
    return out
}

func deviceName(_ id: AudioObjectID) -> String {
    stringProperty(id, kAudioObjectPropertyName) ?? "?"
}

func inputStreamCount(_ id: AudioObjectID) -> Int {
    var addr = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr else { return 0 }
    return Int(size) / MemoryLayout<AudioObjectID>.size
}

func translatePIDToObject(_ pid: pid_t) throws -> AudioObjectID {
    var addr = address(kAudioHardwarePropertyTranslatePIDToProcessObject)
    var inPID = pid
    var out = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(AudioObjectGetPropertyData(systemObject, &addr,
                                         UInt32(MemoryLayout<pid_t>.size), &inPID,
                                         &size, &out),
              "TranslatePIDToProcessObject(pid: \(pid))")
    return out
}

// ── Identity and sweeping ────────────────────────────────────────────────

/// Prefix, not a fixed name: the design requires that a sweep can recognise a
/// leak from ANY version while never destroying a live tap owned by another
/// running instance. Name carries the owning pid so liveness is checkable.
let tapNamePrefix = "AV Tap Probe"
let tapName = "\(tapNamePrefix) \(getpid())"
let aggregateUID = "com.omkar.audiovisualizer.tapprobe"

func processIsAlive(_ pid: pid_t) -> Bool {
    kill(pid, 0) == 0 || errno == EPERM
}

/// Destroy only taps whose name carries our prefix AND whose owning process is
/// gone. Other apps' taps, and a concurrent probe's live tap, both survive.
@discardableResult
func sweepStrayTaps(includeOwnPid: Bool = false) -> Int {
    var destroyed = 0
    for id in objectList(kAudioHardwarePropertyTapList) {
        guard let name = stringProperty(id, kAudioObjectPropertyName),
              name.hasPrefix(tapNamePrefix) else { continue }
        let ownerPid = pid_t(name.split(separator: " ").last.flatMap { Int32($0) } ?? -1)
        if !includeOwnPid, ownerPid > 0, processIsAlive(ownerPid), ownerPid != getpid() {
            print("  leaving live tap '\(name)' alone (owner \(ownerPid) is running)")
            continue
        }
        if AudioHardwareDestroyProcessTap(id) == noErr {
            print("  destroyed stray tap '\(name)'")
            destroyed += 1
        }
    }
    return destroyed
}

@discardableResult
func sweepStrayAggregates() -> Int {
    var destroyed = 0
    for id in objectList(kAudioHardwarePropertyDevices)
        where stringProperty(id, kAudioDevicePropertyDeviceUID) == aggregateUID {
        if AudioHardwareDestroyAggregateDevice(id) == noErr { destroyed += 1 }
    }
    return destroyed
}

// ── Live tap/aggregate state, torn down on every exit path ───────────────

var tapID = AudioObjectID(kAudioObjectUnknown)
var aggregateID = AudioObjectID(kAudioObjectUnknown)

func teardown() {
    if aggregateID != kAudioObjectUnknown {
        let st = AudioHardwareDestroyAggregateDevice(aggregateID)
        print("teardown: aggregate -> \(st == noErr ? "ok" : "OSStatus \(st) \(fourCC(st))")")
        aggregateID = kAudioObjectUnknown
    }
    if tapID != kAudioObjectUnknown {
        let st = AudioHardwareDestroyProcessTap(tapID)
        print("teardown: tap -> \(st == noErr ? "ok" : "OSStatus \(st) \(fourCC(st))")")
        tapID = kAudioObjectUnknown
    }
}

func installSignalHandlers() {
    for sig in [SIGINT, SIGTERM] {
        signal(sig) { _ in
            print("\ncaught signal — tearing down")
            teardown()
            exit(0)
        }
    }
}

/// Create an unmuted global tap and a TAP-ONLY aggregate. No output sub-device:
/// anchoring the clock that way exposes two input streams and Chromium reads
/// stream 0, which is silent forever. See README.md.
func createTapAndAggregate(excluding excluded: [AudioObjectID],
                           muted: Bool = false) throws {
    sweepStrayAggregates()
    sweepStrayTaps()

    let desc = CATapDescription(stereoGlobalTapButExcludeProcesses: excluded)
    desc.name = tapName
    desc.isPrivate = false
    desc.muteBehavior = muted ? .muted : .unmuted

    try check(AudioHardwareCreateProcessTap(desc, &tapID), "AudioHardwareCreateProcessTap")
    print("tap created: id \(tapID), name '\(tapName)', muted=\(muted)")

    let dict: [String: Any] = [
        kAudioAggregateDeviceNameKey: tapName,
        kAudioAggregateDeviceUIDKey: aggregateUID,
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
    try check(AudioHardwareCreateAggregateDevice(dict as CFDictionary, &aggregateID),
              "AudioHardwareCreateAggregateDevice")
    print("aggregate created: id \(aggregateID), inputStreams=\(inputStreamCount(aggregateID))")
}

// ── Sample delivery metering ─────────────────────────────────────────────

nonisolated(unsafe) var meterPeak: Float = 0
nonisolated(unsafe) var meterFrames = 0
nonisolated(unsafe) var meterBytes = 0
nonisolated(unsafe) var meterNilData = 0

let meterIOProc: AudioDeviceIOProc = { _, _, inInputData, _, _, _, _ in
    let list = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inInputData))
    for buffer in list {
        meterBytes += Int(buffer.mDataByteSize)
        guard let raw = buffer.mData else { meterNilData += 1; continue }
        let count = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
        let samples = raw.bindMemory(to: Float.self, capacity: count)
        for i in 0 ..< count where abs(samples[i]) > meterPeak { meterPeak = abs(samples[i]) }
        meterFrames += count
    }
    return noErr
}

func resetMeter() {
    meterPeak = 0; meterFrames = 0; meterBytes = 0; meterNilData = 0
}

// ── Q1: which processes exist, and can we exclude ours ───────────────────

func reportProcesses() {
    let procs = objectList(kAudioHardwarePropertyProcessObjectList)
    print("audio processes known to CoreAudio: \(procs.count)\n")
    func pad(_ s: String, _ w: Int) -> String {
        s.count >= w ? s : s + String(repeating: " ", count: w - s.count)
    }
    print(pad("OBJ", 8) + pad("PID", 8) + pad("OUTPUT?", 9) + "BUNDLE ID")
    for id in procs {
        let pid = pidProperty(id, kAudioProcessPropertyPID).map(String.init) ?? "?"
        let bundle = stringProperty(id, kAudioProcessPropertyBundleID) ?? "(none)"
        let running = uint32Property(id, kAudioProcessPropertyIsRunningOutput)
        let out = running.map { $0 != 0 ? "yes" : "no" } ?? "?"
        print(pad(String(id), 8) + pad(pid, 8) + pad(out, 9) + bundle)
    }
    print("""

    READ THIS AGAINST Q1. The design needs to exclude OUR OWN playback. Find
    the Electron/app rows above. If our audio appears under a child process
    bundle id rather than the app's own, that is the thing the helper must
    exclude, and main has to discover its pid at runtime.
    """)
}

func reportExclusion(pid: pid_t) {
    print("probing exclusion of pid \(pid) (alive=\(processIsAlive(pid)))\n")

    print("1. PID -> AudioObjectID, the only route below macOS 26:")
    do {
        let obj = try translatePIDToObject(pid)
        if obj == 0 {
            print("   FAILED — returned object 0. This is the documented gotcha:")
            print("   the process is not currently playing audio, so it has no")
            print("   CoreAudio process object and cannot be excluded.")
        } else {
            print("   OK — object \(obj). Exclusion by pid is viable right now.")
            let running = uint32Property(obj, kAudioProcessPropertyIsRunningOutput)
            print("   isRunningOutput = \(running.map { $0 != 0 ? "yes" : "no" } ?? "?")")
            print("""

               THE QUESTION THAT MATTERS: run this again with the app idle
               (Live off, nothing playing). If the object is still non-zero
               when idle, the ordering problem is not real and the macOS floor
               stays 14.2. If it drops to 0, exclusion below macOS 26 needs
               another answer.
            """)
        }
    } catch {
        print("   FAILED — \(error)")
    }

    print("\n2. Exclusion by bundle id, the macOS 26+ route:")
    let desc = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
    let hasBundleIDs = desc.responds(to: Selector(("setBundleIDs:")))
    let hasRestore = desc.responds(to: Selector(("setProcessRestoreEnabled:")))
    print("   CATapDescription.bundleIDs available:           \(hasBundleIDs)")
    print("   CATapDescription.processRestoreEnabled present: \(hasRestore)")
    if !hasBundleIDs {
        print("   Not available on this OS — the pid route above is the only option.")
    }
    print("\n   macOS: \(ProcessInfo.processInfo.operatingSystemVersionString)")
    print("""

       NOTE: this machine can only prove the macOS 26 path. Nothing run here
       tells you how 14.2 through 25 behave. If row 1 fails when idle, that
       gap has to be closed on an older Mac or by moving the floor to 26.
    """)
}

// ── Q3b: does the aggregate steal the default input device ───────────────

func probeDefaultInput() throws {
    let before = defaultDevice(kAudioHardwarePropertyDefaultInputDevice)
    print("default input BEFORE: \(before.map { "\(deviceName($0)) [\($0)]" } ?? "none")")

    try createTapAndAggregate(excluding: [])
    // CoreAudio publishes aggregates asynchronously; the creator may not see
    // its own device immediately. Poll rather than read once.
    for _ in 0 ..< 20 {
        Thread.sleep(forTimeInterval: 0.25)
        if inputStreamCount(aggregateID) > 0 { break }
    }
    Thread.sleep(forTimeInterval: 2.0)

    let after = defaultDevice(kAudioHardwarePropertyDefaultInputDevice)
    print("default input AFTER:  \(after.map { "\(deviceName($0)) [\($0)]" } ?? "none")")

    if let a = after, a == aggregateID {
        print("""

        *** HIJACKED. macOS made our aggregate the default input device. ***
        Any app recording from the default input is now recording from us.
        The design's mitigation is required, not optional: read the default
        input before creating, watch it, and put it back if it moves.
        """)
    } else if before != after {
        print("\n*** default input CHANGED, but not to us. Investigate. ***")
    } else {
        print("\nOK — default input unchanged. Mitigation is belt-and-braces.")
    }
    teardown()
}

// ── Q3a: does delivery survive device churn and sleep ────────────────────

func probeEndurance(seconds: Int) throws {
    try createTapAndAggregate(excluding: [])

    var procID: AudioDeviceIOProcID?
    try check(AudioDeviceCreateIOProcID(aggregateID, meterIOProc, nil, &procID), "CreateIOProcID")
    guard let procID else { throw ProbeError.msg("null IOProcID") }
    try check(AudioDeviceStart(aggregateID, procID), "AudioDeviceStart")

    print("""

    Reading for \(seconds)s. PLAY SOMETHING, then while this runs:
      - switch output to AirPods or another device, and back
      - if you can, let the display sleep or close the lid briefly

    A row of 'samples=0' while audio is playing is the failure this is looking
    for: the tap still exists, the device still enumerates, and nothing arrives.
    """)

    var lastFrames = 0
    var deadSeconds = 0
    for second in 1 ... seconds {
        Thread.sleep(forTimeInterval: 1.0)
        let delta = meterFrames - lastFrames
        lastFrames = meterFrames
        if delta == 0 { deadSeconds += 1 }
        let out = defaultDevice(kAudioHardwarePropertyDefaultOutputDevice).map(deviceName) ?? "?"
        let peak = String(format: "%.5f", meterPeak)
        print("  t=\(second)s  samples=\(delta)  peak=\(peak)"
            + "  streams=\(inputStreamCount(aggregateID))  out=\(out)")
        meterPeak = 0
    }

    _ = AudioDeviceStop(aggregateID, procID)
    _ = AudioDeviceDestroyIOProcID(aggregateID, procID)
    print("""

    total samples=\(meterFrames) bytes=\(meterBytes) nilData=\(meterNilData)
    seconds with no samples at all: \(deadSeconds)
    """)
    teardown()
}

// ── Q2: can a live tap's mute behaviour be changed ───────────────────────

func probeMutability() throws {
    print("""
    This is the ONLY mode that can affect what you hear. It creates an unmuted
    tap, attempts to switch it to muted, and switches back immediately. If the
    attempt succeeds, your Mac is silent for well under a second.

    """)
    try createTapAndAggregate(excluding: [], muted: false)

    var addr = address(kAudioTapPropertyDescription)
    var out: Unmanaged<CATapDescription>?
    var size = UInt32(MemoryLayout<Unmanaged<CATapDescription>?>.size)
    let readStatus = withUnsafeMutablePointer(to: &out) {
        AudioObjectGetPropertyData(tapID, &addr, 0, nil, &size, $0)
    }
    guard readStatus == noErr, let live = out?.takeRetainedValue() else {
        print("could not read kAudioTapPropertyDescription — OSStatus \(readStatus) \(fourCC(readStatus))")
        print("VERDICT: mute is immutable in practice. Live toggles must recreate the tap.")
        teardown()
        return
    }
    print("read back live description, current muteBehavior=\(live.muteBehavior.rawValue)")

    var settable: DarwinBoolean = false
    let settableStatus = AudioObjectIsPropertySettable(tapID, &addr, &settable)
    print("IsPropertySettable -> \(settableStatus == noErr ? "\(settable.boolValue)" : "error \(settableStatus)")")

    guard settable.boolValue else {
        print("\nVERDICT: NOT settable. Every Live toggle recreates tap + aggregate + stream.")
        teardown()
        return
    }

    live.muteBehavior = .muted
    var ref = Unmanaged.passUnretained(live)
    let writeStatus = AudioObjectSetPropertyData(tapID, &addr, 0, nil, size, &ref)
    print("set to .muted -> \(writeStatus == noErr ? "OK" : "OSStatus \(writeStatus) \(fourCC(writeStatus))")")

    // Restore immediately whatever happened above.
    live.muteBehavior = .unmuted
    var back = Unmanaged.passUnretained(live)
    let restoreStatus = AudioObjectSetPropertyData(tapID, &addr, 0, nil, size, &back)
    print("restore to .unmuted -> \(restoreStatus == noErr ? "OK" : "OSStatus \(restoreStatus) \(fourCC(restoreStatus))")")

    print("""

    VERDICT: \(writeStatus == noErr
        ? "mute IS changeable on a live tap. The tap can be created unmuted and muted only while Live is on, which shrinks the dangerous window to the time the feature is actually in use."
        : "mute is NOT changeable. Every Live toggle recreates tap + aggregate + stream.")
    """)
    teardown()
}

// ── CLI ──────────────────────────────────────────────────────────────────

let args = CommandLine.arguments
func hasFlag(_ f: String) -> Bool { args.contains(f) }
func value(after f: String) -> String? {
    guard let i = args.firstIndex(of: f), i + 1 < args.count else { return nil }
    return args[i + 1]
}

installSignalHandlers()

do {
    print("=== Core Audio tap probe ===")
    print("macOS \(ProcessInfo.processInfo.operatingSystemVersionString), pid \(getpid())\n")

    if hasFlag("--cleanup") {
        let d = sweepStrayAggregates()
        let t = sweepStrayTaps(includeOwnPid: true)
        print("destroyed \(d) aggregate(s), \(t) tap(s)")
        exit(0)
    }

    if hasFlag("--processes") {
        reportProcesses()
        exit(0)
    }

    if let raw = value(after: "--exclusion") {
        guard let pid = pid_t(raw) else { throw ProbeError.msg("bad pid '\(raw)'") }
        reportExclusion(pid: pid)
        exit(0)
    }

    if hasFlag("--default-input") {
        try probeDefaultInput()
        exit(0)
    }

    if let raw = value(after: "--endurance") {
        guard let secs = Int(raw), secs > 0, secs <= 3600 else {
            throw ProbeError.msg("--endurance wants 1..3600 seconds")
        }
        try probeEndurance(seconds: secs)
        exit(0)
    }

    if hasFlag("--mutability") {
        guard hasFlag("--i-know-this-mutes") else {
            print("""
            REFUSING. --mutability is the one mode that can silence this Mac,
            briefly, because muting is the thing being measured. Re-run with
            --i-know-this-mutes once nobody is listening.
            """)
            exit(1)
        }
        try probeMutability()
        exit(0)
    }

    print("""
    Pick a mode:
      --processes             every audio process, pid + bundle id + running state
      --exclusion PID         can that pid be excluded from a tap
      --default-input         does our aggregate steal the default input
      --endurance SECONDS     does delivery survive device churn and sleep
      --mutability            can a live tap's mute behaviour change (makes sound)
      --cleanup               destroy anything this probe leaked
    """)
    exit(0)
} catch {
    print("\nERROR: \(error)")
    if case let ProbeError.os(what, _) = error, what.hasPrefix("AudioHardwareCreateProcessTap") {
        print("""

        Tap creation usually fails for want of the System Audio Recording
        permission. This is a bare CLI, so macOS attributes that permission to
        the TERMINAL running it, not to this binary: grant it under
        System Settings > Privacy & Security > System Audio Recording.
        """)
    }
    teardown()
    exit(1)
}

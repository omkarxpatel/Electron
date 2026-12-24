// Live source separation for the Stems screen. Audio captured in the renderer
// arrives on stdin and four stems go back on stdout, indexed by the capture's
// own frame clock, so the player can line them up with the delayed original
// to the sample.
//
// Spawned by main when the screen opens, stopped by SIGTERM or stdin EOF when
// it closes. Unlike avtap it creates no OS-level state, so SIGTERM's default
// action is the whole teardown and no crash record is needed.
//
//   avstems run (--model <dir> | --passthrough) [--warmup <n>]
//
// --model names the directory holding htdemucs.mlmodelc, or the
// htdemucs.mlpackage it is compiled from the first time.
//
// --passthrough swaps the model for fixed gains, source i = k[i] × mix with
// k = [0.1, 0.2, 0.3, 0.4], so that everything around the model (protocol,
// windowing, crossfades, resampling, lifecycle) can be checked exactly.
// `npm run check:stems` part B does that.
//
// Frames, both ways: [u8 type][u32 payload length][payload], little-endian.
//   0x02 RESET   in   [f64 sampleRate][u32 generation]
//   0x01 AUDIO   in   [f64 startFrame][f32 interleaved L,R …] at the context rate
//   0x81 STEMS   out  [u32 generation][f64 startFrame][u32 frames][f32 planar: 8 planes × frames]
//   0x82 STATUS  out  UTF-8 JSON: {"ready":true,"warmupMs":[…]}, {"window":n,"ms":x}
//                     or {"error":"unsupported-arch|unsupported-os|model|protocol","message":"…"}
// STEMS planes run drums, bass, other, vocals (STEM_ORDER), each L then R, at
// the context rate, on the same frame indices as the AUDIO they came from.
// electron/stemsFrames.ts mirrors these layouts byte for byte.
//
// stdout carries frames and nothing else: one stray line of text would
// misframe everything after it. Diagnostics, if ever needed, go to stderr.

import AVFoundation
import CoreML
import Foundation

// ── Layout ───────────────────────────────────────────────────────────
//
// In 44.1 kHz frames counted from the timeline's origin; the spec's names are
// in brackets. Window w (w = 1, 2, …) covers [w·H − WINDOW_FRAMES, w·H), zero
// before frame 0, and runs once input reaches w·H. With c = w·H − d, its
// weight is 0 below c − b, rises linearly to 1 at c − a, stays 1 until c + a
// and falls linearly to 0 at c + b. Neighbouring windows' weights sum to 1
// across each crossfade, so after window w the frames [c − b, c + a) are
// final. The first of them arrived 2.75 s before window w could run: that is
// ALGORITHMIC_DELAY_S in src/audio/stemsTiming.ts.

let SEPARATION_RATE_HZ = 44_100.0
/// The model's fixed input, 7.8 s.
let WINDOW_FRAMES = 343_980
/// [H] 2 s between windows, which keeps an M5's GPU 25 to 30% busy.
let HOP_FRAMES = 88_200
/// [d] The region sits 1.5 s before the window's end. Loops scored the same
/// with 0.75 s of future context, but loops repeat, so their past predicts
/// their future; real songs change section, and that needs what comes next.
let REGION_OFFSET_FRAMES = 66_150
/// [X] With 0.5 s crossfades the spike's streamed stems matched offline
/// demucs to 15 to 22 dB, with no seam at the hop boundaries.
let CROSSFADE_FRAMES = 22_050
/// [a] Half the region at full weight.
let PLATEAU_HALF_FRAMES = HOP_FRAMES / 2 - CROSSFADE_FRAMES / 2
/// [b] Half the region with its ramps.
let REGION_HALF_FRAMES = HOP_FRAMES / 2 + CROSSFADE_FRAMES / 2
/// Input kept, whatever the session's length: one window and a hop. Input is
/// cut at each window's end (see Timeline.append), so this always still
/// holds all of the window being cut.
let INPUT_RING_FRAMES = WINDOW_FRAMES + HOP_FRAMES

/// drums, bass, other, vocals, each L then R.
let PLANE_COUNT = 8
/// Passthrough's k, in STEM_ORDER. All different, so a plane that lands in
/// the wrong slot fails the check instead of matching by coincidence.
let PASSTHROUGH_GAINS: [Float] = [0.1, 0.2, 0.3, 0.4]
let DEFAULT_WARMUP_WINDOWS = 4
/// Per AVAudioConverter call, in and out.
let RESAMPLER_CHUNK_FRAMES: AVAudioFrameCount = 8192

// ── Frames ───────────────────────────────────────────────────────────

let FRAME_AUDIO: UInt8 = 0x01
let FRAME_RESET: UInt8 = 0x02
let FRAME_STEMS: UInt8 = 0x81
let FRAME_STATUS: UInt8 = 0x82
let FRAME_HEADER_BYTES = 5
/// A misframed stream reads samples as a length. Uncapped, the helper would
/// wait for up to 4 GiB that never comes instead of reporting `protocol`.
/// 16 MiB is about 40 s of 48 kHz stereo; the app sends 2048 frames at a time.
let MAX_PAYLOAD_BYTES = 16 << 20

/// A frame for stdout, built in one array: a STEMS frame runs to megabytes
/// and is not worth copying again to put a header on it.
struct FrameBuilder {
    private(set) var bytes: [UInt8]

    init(_ type: UInt8, payloadCapacity: Int = 0) {
        bytes = [type, 0, 0, 0, 0]
        bytes.reserveCapacity(FRAME_HEADER_BYTES + payloadCapacity)
    }

    mutating func u32(_ value: UInt32) {
        withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
    }

    mutating func f64(_ value: Double) {
        withUnsafeBytes(of: value.bitPattern.littleEndian) { bytes.append(contentsOf: $0) }
    }

    /// Host order, which is little-endian on both Apple architectures.
    mutating func floats(_ values: [Float]) {
        values.withUnsafeBytes { bytes.append(contentsOf: $0) }
    }

    mutating func data(_ data: Data) {
        bytes.append(contentsOf: data)
    }

    /// Puts the payload length in the header.
    mutating func finish() -> [UInt8] {
        let length = UInt32(bytes.count - FRAME_HEADER_BYTES)
        for i in 0..<4 { bytes[1 + i] = UInt8(truncatingIfNeeded: length >> (8 * i)) }
        return bytes
    }
}

func statusFrame(_ status: [String: Any]) -> [UInt8] {
    var frame = FrameBuilder(FRAME_STATUS)
    // try! because the only failure is a value JSON cannot hold, and every
    // value sent here is a string, a bool or a finite number.
    frame.data(try! JSONSerialization.data(withJSONObject: status, options: [.sortedKeys]))
    return frame.finish()
}

func u32LE(_ bytes: [UInt8], _ at: Int) -> UInt32 {
    (0..<4).reduce(0) { $0 | UInt32(bytes[at + $1]) << (8 * $1) }
}

func f64LE(_ bytes: [UInt8], _ at: Int) -> Double {
    Double(bitPattern: (0..<8).reduce(0) { $0 | UInt64(bytes[at + $1]) << (8 * $1) })
}

// ── Output ───────────────────────────────────────────────────────────

/// Every frame goes out through this one serial queue, so two frames never
/// interleave on stdout, and nothing that produces frames waits on the pipe.
let writer = DispatchQueue(label: "avstems.writer", qos: .userInitiated)

/// write(2), not FileHandle.write, which raises an Objective-C exception Swift
/// cannot catch once the pipe is closed. A closed stdout means main is gone,
/// so SIGPIPE's default action, exiting, is the right outcome.
func writeAll(_ bytes: [UInt8]) {
    bytes.withUnsafeBytes { raw in
        var offset = 0
        while offset < raw.count {
            let written = write(STDOUT_FILENO, raw.baseAddress! + offset, raw.count - offset)
            if written > 0 { offset += written; continue }
            if written < 0, errno == EINTR { continue }
            return
        }
    }
}

func emit(_ frame: [UInt8]) {
    writer.async { writeAll(frame) }
}

/// Exits once every frame already queued is out, so main never reads half a
/// frame. Exits on the writer queue itself, so nothing queued later can
/// follow. Never called from the writer queue.
///
/// _exit, not exit: the compute thread may be inside Core ML, and exit's
/// atexit handlers and static destructors would tear down what it is still
/// using, turning a clean exit into a crash. Nothing is lost by skipping
/// them: every byte goes out through unbuffered write(2).
func exitAfterQueuedFrames(_ code: Int32, last frame: [UInt8]? = nil) -> Never {
    writer.sync { () -> Never in
        if let frame { writeAll(frame) }
        _exit(code)
    }
}

/// An error STATUS is always the last frame, and always followed by exit 1.
func fail(_ code: String, _ message: String) -> Never {
    exitAfterQueuedFrames(1, last: statusFrame(["error": code, "message": message]))
}

// ── Timelines ────────────────────────────────────────────────────────

/// Bumped by every RESET. A window carries the epoch it was cut in and is
/// dropped once a RESET has moved on: before compute, and again at write time,
/// because a window already computing when the RESET lands must not let its
/// stems out after it. Not the wire generation: main may reuse a number, and a
/// repeat must not let the old timeline's windows through.
final class Epochs {
    private let lock = NSLock()
    private var latest = 0

    func advance() -> Int {
        lock.lock()
        defer { lock.unlock() }
        latest += 1
        return latest
    }

    func isCurrent(_ epoch: Int) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return epoch == latest
    }
}

let epochs = Epochs()

// ── Resampling ───────────────────────────────────────────────────────

/// One stereo AVAudioConverter, fed in pieces as audio arrives.
///
/// Fed through the input block, which answers .noDataNow when the buffered
/// input runs out: the converter returns what it could make and keeps its
/// filter state for the next call. Converting each piece as a buffer of its
/// own, or ending it with .endOfStream, restarts the filter every time.
///
/// Prime method .normal, AudioConverter's own zero-latency default, set
/// explicitly because the other two break the frame clock. Measured
/// 2026-12-23 on part B's signal (110 Hz to 15 kHz), streamed to 44.1 kHz and
/// back, error power against the signal outside the first and last 0.1 s:
///   .normal   48 kHz -98.6 dB (worst sample 7e-6), 96 kHz -50.6 dB
///   .none     33 frames late at 48 kHz (51 at 96): +0.7 dB, no match at all
///   .pre      31 frames early (48 at 96); 3 frames late even when pre-fed the
///             leadingFrames of silence its docs ask for
/// .normal holds back at most 15 frames on the way in and 35 on the way out,
/// which is inside lag-bounded's 512.
final class Resampler {
    private let converter: AVAudioConverter
    private let input: AVAudioPCMBuffer
    private let output: AVAudioPCMBuffer
    private var pendingLeft: [Float] = []
    private var pendingRight: [Float] = []
    private var consumed = 0

    init?(from inputRate: Double, to outputRate: Double) {
        guard let inputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: inputRate,
                                              channels: 2, interleaved: false),
              let outputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: outputRate,
                                               channels: 2, interleaved: false),
              let converter = AVAudioConverter(from: inputFormat, to: outputFormat),
              let input = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: RESAMPLER_CHUNK_FRAMES),
              let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: RESAMPLER_CHUNK_FRAMES)
        else { return nil }
        converter.primeMethod = .normal
        // .medium is the default (read on macOS 26.4.1), pinned: the errors
        // above were measured with it, and a macOS that changed the default
        // would change them with nothing here to show why.
        converter.sampleRateConverterQuality = AVAudioQuality.medium.rawValue
        self.converter = converter
        self.input = input
        self.output = output
    }

    func push(_ left: UnsafeBufferPointer<Float>, _ right: UnsafeBufferPointer<Float>) {
        pendingLeft.append(contentsOf: left)
        pendingRight.append(contentsOf: right)
    }

    /// Everything the converter can make from the input so far.
    func pull() -> (left: [Float], right: [Float]) {
        var left: [Float] = []
        var right: [Float] = []
        while true {
            output.frameLength = 0
            var error: NSError?
            let status = converter.convert(to: output, error: &error) { requested, inputStatus in
                let available = self.pendingLeft.count - self.consumed
                guard available > 0 else {
                    inputStatus.pointee = .noDataNow
                    return nil
                }
                let count = min(Int(requested), available, Int(self.input.frameCapacity))
                let channels = self.input.floatChannelData!
                self.pendingLeft.withUnsafeBufferPointer {
                    _ = memcpy(channels[0], $0.baseAddress! + self.consumed, count * MemoryLayout<Float>.size)
                }
                self.pendingRight.withUnsafeBufferPointer {
                    _ = memcpy(channels[1], $0.baseAddress! + self.consumed, count * MemoryLayout<Float>.size)
                }
                self.input.frameLength = AVAudioFrameCount(count)
                self.consumed += count
                inputStatus.pointee = .haveData
                return self.input
            }
            // A failed conversion would leave a gap the frame clock cannot
            // see, and every stem after it out of step with the original.
            precondition(status != .error, "AVAudioConverter failed: \(error.map { "\($0)" } ?? "no error given")")
            let produced = Int(output.frameLength)
            left.append(contentsOf: UnsafeBufferPointer(start: output.floatChannelData![0], count: produced))
            right.append(contentsOf: UnsafeBufferPointer(start: output.floatChannelData![1], count: produced))
            // .haveData filled the output buffer and there may be more;
            // .inputRanDry means everything pushed is inside the converter.
            if status != .haveData { break }
        }
        pendingLeft.removeFirst(consumed)
        pendingRight.removeFirst(consumed)
        consumed = 0
        return (left, right)
    }
}

// ── Model ────────────────────────────────────────────────────────────

/// HT-Demucs through Core ML. Made and used only on the compute queue.
final class Separator {
    private let model: MLModel
    /// The model's input, [1, 2, WINDOW_FRAMES], refilled for every window:
    /// windows run one at a time.
    private let mix: MLMultiArray

    /// Loads <directory>/htdemucs.mlmodelc, first compiling it from the
    /// htdemucs.mlpackage the download unpacked if this is the first run.
    init(directory: String) throws {
        let folder = URL(fileURLWithPath: directory, isDirectory: true)
        let compiled = folder.appendingPathComponent("htdemucs.mlmodelc")
        if !FileManager.default.fileExists(atPath: compiled.path) {
            let package = folder.appendingPathComponent("htdemucs.mlpackage")
            // compileModel leaves its result in a temporary directory the
            // system clears when it likes, so it moves next to the package at
            // once. Then the package goes, though the disk cost does not stop
            // at the compiled copy: the first load makes Core ML write a
            // 423 MB MPSGraph cache of its own, keyed by process name and OS
            // build,
            //   ~/Library/Caches/avstems/com.apple.e5rt.e5bundlecache/<build>/
            // so once used the model takes about 850 MB. Deleting the package
            // still saves its 425 MB (405 MiB): kept, the total would be
            // 1.27 GB. Every fresh compile, even at the same path, gets a new
            // cache entry, and the old one stays behind.
            let temporary = try MLModel.compileModel(at: package)
            try FileManager.default.moveItem(at: temporary, to: compiled)
            try FileManager.default.removeItem(at: package)
        }
        let configuration = MLModelConfiguration()
        // Measured on an M5: .all ran as fast as .cpuAndGPU (the Neural Engine
        // goes unused), 0.49 to 0.55 s a window. .cpuOnly took 1.3 s, too
        // close to the 1.5 s a window may take.
        configuration.computeUnits = .all
        model = try MLModel(contentsOf: compiled, configuration: configuration)
        mix = try MLMultiArray(shape: [1, 2, NSNumber(value: WINDOW_FRAMES)], dataType: .float32)
    }

    /// The window goes in raw. demucs's command line normalizes a track by
    /// its mean and deviation first; done per window, that moved no benchmark
    /// score by more than 0.01 dB, since HT-Demucs normalizes inside the
    /// network.
    func separate(_ left: [Float], _ right: [Float]) throws -> [[Float]] {
        // Both arrays go through their strides, as in the spike: the layout
        // of an MLMultiArray is Core ML's to choose, and reading a padded one
        // as dense would shift every plane after the first.
        let inStrides = mix.strides.map(\.intValue)
        let input = mix.dataPointer.assumingMemoryBound(to: Float.self)
        for i in 0..<WINDOW_FRAMES {
            input[i * inStrides[2]] = left[i]
            input[inStrides[1] + i * inStrides[2]] = right[i]
        }
        let result = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["mix": MLFeatureValue(multiArray: mix)]))
        // Any other output read through these strides would read out of
        // bounds rather than fail.
        guard let sources = result.featureValue(for: "sources")?.multiArrayValue,
              sources.dataType == .float32,
              sources.shape.map(\.intValue) == [1, PLANE_COUNT, WINDOW_FRAMES]
        else {
            fail("model", "the model's output is not sources, float32 [1, \(PLANE_COUNT), \(WINDOW_FRAMES)]")
        }
        let outStrides = sources.strides.map(\.intValue)
        let output = sources.dataPointer.assumingMemoryBound(to: Float.self)
        return (0..<PLANE_COUNT).map { plane in
            (0..<WINDOW_FRAMES).map { output[plane * outStrides[1] + $0 * outStrides[2]] }
        }
    }
}

// ── Compute ──────────────────────────────────────────────────────────

/// One serial queue for every window, warm-up included: stdin goes on being
/// read on the main thread however long a window takes, and windows finish in
/// the order they were cut.
let compute = DispatchQueue(label: "avstems.compute", qos: .userInitiated)

/// The model once it has loaded; nil in passthrough. Set on the compute queue
/// before the first window, and only ever read there.
var separator: Separator?

/// The compute step: one 44.1 kHz stereo window of WINDOW_FRAMES frames in,
/// PLANE_COUNT planes of WINDOW_FRAMES frames out, in STEM_ORDER, each L then
/// R. Passthrough stands in for the model here and nowhere else.
func separate(_ left: [Float], _ right: [Float]) -> [[Float]] {
    guard let separator else {
        return (0..<PLANE_COUNT).map { plane in
            let gain = PASSTHROUGH_GAINS[plane / 2]
            return (plane % 2 == 0 ? left : right).map { gain * $0 }
        }
    }
    do {
        return try separator.separate(left, right)
    } catch {
        // Not skipped: a window with no stems would leave a hole the frame
        // clock cannot see, and every stem after it out of step.
        fail("model", error.localizedDescription)
    }
}

func milliseconds(since startNs: UInt64) -> Double {
    Double(DispatchTime.now().uptimeNanoseconds - startNs) / 1e6
}

/// Loads the model, then times windows of silence: the model's first window
/// pays its GPU compile, so D is measured on these before any audio, and
/// `ready` carries every timing. All of it on the compute queue, so stdin goes
/// on being read while a 405 MB model compiles, and windows cut meanwhile
/// wait their turn behind it.
func loadAndWarmUp(modelDirectory: String?, windows: Int) {
    compute.async {
        if let modelDirectory {
            do {
                separator = try Separator(directory: modelDirectory)
            } catch {
                fail("model", error.localizedDescription)
            }
        }
        let silence = [Float](repeating: 0, count: WINDOW_FRAMES)
        var timingsMs: [Double] = []
        for _ in 0..<windows {
            let startNs = DispatchTime.now().uptimeNanoseconds
            _ = separate(silence, silence)
            timingsMs.append(milliseconds(since: startNs))
        }
        emit(statusFrame(["ready": true, "warmupMs": timingsMs]))
    }
}

// ── Assembly ─────────────────────────────────────────────────────────

/// One timeline's output side: crossfades each window's region into the
/// last, resamples the finished frames to the context rate and numbers them.
/// Touched only on the compute queue.
final class OutputStage {
    let generation: UInt32
    let origin: Double
    /// Four stereo converters, not one 8-channel one: above 2 channels
    /// AVAudioFormat needs a channel layout. Empty when the context runs at
    /// 44.1 kHz, which needs no conversion at all.
    private let resamplers: [Resampler]
    /// The last window's falling ramp, already weighted, which the next
    /// window's rising ramp completes.
    private var ramp = [[Float]](repeating: [Float](repeating: 0, count: CROSSFADE_FRAMES), count: PLANE_COUNT)
    /// Context-rate frames sent in this generation. A STEMS frame starts at
    /// the origin plus this, which is what keeps stems on the capture's clock.
    private var emitted = 0

    init?(generation: UInt32, origin: Double, sampleRate: Double) {
        self.generation = generation
        self.origin = origin
        if sampleRate == SEPARATION_RATE_HZ {
            resamplers = []
        } else {
            let made = (0..<PLANE_COUNT / 2).compactMap { _ in Resampler(from: SEPARATION_RATE_HZ, to: sampleRate) }
            guard made.count == PLANE_COUNT / 2 else { return nil }
            resamplers = made
        }
    }

    /// Window w's STEMS frame, or nil when the converters are holding all of
    /// it back for now.
    func stemsFrame(window w: Int, sources: [[Float]]) -> [UInt8]? {
        let finished = crossfade(window: w, sources: sources)
        let planes = resamplers.isEmpty ? finished : resample(finished)
        let frames = planes[0].count
        guard frames > 0 else { return nil }
        var frame = FrameBuilder(FRAME_STEMS, payloadCapacity: 16 + PLANE_COUNT * frames * MemoryLayout<Float>.size)
        frame.u32(generation)
        frame.f64(origin + Double(emitted))
        frame.u32(UInt32(frames))
        for plane in planes { frame.floats(plane) }
        emitted += frames
        return frame.finish()
    }

    /// Window w's final 44.1 kHz frames, [c − b, c + a) from frame 0 on.
    private func crossfade(window w: Int, sources: [[Float]]) -> [[Float]] {
        let windowStart = w * HOP_FRAMES - WINDOW_FRAMES
        let centre = w * HOP_FRAMES - REGION_OFFSET_FRAMES
        let rampUpStart = centre - REGION_HALF_FRAMES
        let plateauStart = centre - PLATEAU_HALF_FRAMES
        let rampDownStart = centre + PLATEAU_HALF_FRAMES
        let first = max(rampUpStart, 0)
        let crossfade = Float(CROSSFADE_FRAMES)
        return (0..<PLANE_COUNT).map { p in
            let source = sources[p]
            var out = [Float](repeating: 0, count: rampDownStart - first)
            for t in first..<rampDownStart {
                let sample = source[t - windowStart]
                if t < plateauStart {
                    let n = t - rampUpStart
                    out[t - first] = ramp[p][n] + Float(n) / crossfade * sample
                } else {
                    out[t - first] = sample
                }
            }
            for n in 0..<CROSSFADE_FRAMES {
                ramp[p][n] = Float(CROSSFADE_FRAMES - n) / crossfade * source[rampDownStart + n - windowStart]
            }
            return out
        }
    }

    private func resample(_ planes: [[Float]]) -> [[Float]] {
        var out: [[Float]] = []
        for (stem, resampler) in resamplers.enumerated() {
            planes[2 * stem].withUnsafeBufferPointer { left in
                planes[2 * stem + 1].withUnsafeBufferPointer { right in resampler.push(left, right) }
            }
            let (left, right) = resampler.pull()
            out.append(left)
            out.append(right)
        }
        // Identical converters fed identical frames make identical counts. If
        // that ever failed, the stems would slip against each other with
        // nothing in the frame to show it.
        precondition(out.allSatisfy { $0.count == out[0].count }, "the stem converters disagree on frame count")
        return out
    }
}

/// A window cut from one timeline's input, on its way to the compute queue.
struct WindowJob {
    let index: Int
    let epoch: Int
    let left: [Float]
    let right: [Float]
    let output: OutputStage
}

func process(_ job: WindowJob) {
    // A RESET while this window waited in the queue: its timeline is gone.
    guard epochs.isCurrent(job.epoch) else { return }
    let startNs = DispatchTime.now().uptimeNanoseconds
    let sources = separate(job.left, job.right)
    let status = statusFrame(["window": job.index, "ms": milliseconds(since: startNs)])
    let stems = job.output.stemsFrame(window: job.index, sources: sources)
    writer.async {
        // Checked again at write time: a RESET that landed while this window
        // was computing must not see its stems arrive after it.
        guard epochs.isCurrent(job.epoch) else { return }
        if let stems { writeAll(stems) }
        writeAll(status)
    }
}

// ── Input ────────────────────────────────────────────────────────────

/// One timeline's input side, from a RESET to the next. Touched only on the
/// main thread, which reads stdin.
final class Timeline {
    let generation: UInt32
    let epoch: Int
    let sampleRate: Double
    /// To 44.1 kHz; nil when the context already runs at it.
    private let resampler: Resampler?
    /// Made by the first AUDIO, whose start frame is the origin.
    private var output: OutputStage?
    private var nextStart = 0.0
    private var ringLeft = [Float](repeating: 0, count: INPUT_RING_FRAMES)
    private var ringRight = [Float](repeating: 0, count: INPUT_RING_FRAMES)
    /// 44.1 kHz frames received since the origin.
    private var received = 0
    private var nextWindow = 1

    init?(sampleRate: Double, generation: UInt32, epoch: Int) {
        self.generation = generation
        self.epoch = epoch
        self.sampleRate = sampleRate
        if sampleRate == SEPARATION_RATE_HZ {
            resampler = nil
        } else {
            guard let made = Resampler(from: sampleRate, to: SEPARATION_RATE_HZ) else { return nil }
            resampler = made
        }
    }

    func audio(start: Double, left: UnsafeBufferPointer<Float>, right: UnsafeBufferPointer<Float>) {
        if output == nil {
            guard let made = OutputStage(generation: generation, origin: start, sampleRate: sampleRate) else {
                fail("protocol", "cannot resample 44.1 kHz back to \(sampleRate) Hz")
            }
            output = made
            nextStart = start
        }
        // A gap or an overlap would put every later stem at the wrong frame,
        // and the stems are only useful on the capture's exact clock.
        guard start == nextStart else {
            fail("protocol", "AUDIO starts at frame \(start), expected \(nextStart): frames must follow on without a gap or overlap")
        }
        nextStart += Double(left.count)
        if let resampler {
            resampler.push(left, right)
            let (left44, right44) = resampler.pull()
            left44.withUnsafeBufferPointer { l in right44.withUnsafeBufferPointer { r in append(l, r) } }
        } else {
            append(left, right)
        }
    }

    /// Adds 44.1 kHz input. It is split at each window's end and the window cut
    /// on the spot: anything past that end could overwrite the oldest frames
    /// the window needs before it is cut.
    private func append(_ left: UnsafeBufferPointer<Float>, _ right: UnsafeBufferPointer<Float>) {
        var offset = 0
        while offset < left.count {
            let windowEnd = nextWindow * HOP_FRAMES
            let count = min(left.count - offset, windowEnd - received)
            ringWrite(&ringLeft, left.baseAddress! + offset, count, at: received)
            ringWrite(&ringRight, right.baseAddress! + offset, count, at: received)
            received += count
            offset += count
            if received == windowEnd { cutWindow() }
        }
    }

    private func cutWindow() {
        let end = nextWindow * HOP_FRAMES
        let start = end - WINDOW_FRAMES
        let first = max(start, 0)
        // Frames before the origin stay zero.
        var left = [Float](repeating: 0, count: WINDOW_FRAMES)
        var right = [Float](repeating: 0, count: WINDOW_FRAMES)
        ringRead(ringLeft, from: first, count: end - first, into: &left, at: first - start)
        ringRead(ringRight, from: first, count: end - first, into: &right, at: first - start)
        let job = WindowJob(index: nextWindow, epoch: epoch, left: left, right: right, output: output!)
        nextWindow += 1
        compute.async { process(job) }
    }
}

func ringWrite(_ ring: inout [Float], _ source: UnsafePointer<Float>, _ count: Int, at frame: Int) {
    ring.withUnsafeMutableBufferPointer { ring in
        var done = 0
        while done < count {
            let position = (frame + done) % ring.count
            let run = min(count - done, ring.count - position)
            _ = memcpy(ring.baseAddress! + position, source + done, run * MemoryLayout<Float>.size)
            done += run
        }
    }
}

func ringRead(_ ring: [Float], from frame: Int, count: Int, into out: inout [Float], at offset: Int) {
    ring.withUnsafeBufferPointer { ring in
        out.withUnsafeMutableBufferPointer { out in
            var done = 0
            while done < count {
                let position = (frame + done) % ring.count
                let run = min(count - done, ring.count - position)
                _ = memcpy(out.baseAddress! + offset + done, ring.baseAddress! + position, run * MemoryLayout<Float>.size)
                done += run
            }
        }
    }
}

// ── Reading stdin ────────────────────────────────────────────────────

/// False at EOF.
func readExactly(_ buffer: UnsafeMutableRawPointer, _ count: Int) -> Bool {
    var got = 0
    while got < count {
        let n = read(STDIN_FILENO, buffer + got, count - got)
        if n > 0 { got += n; continue }
        if n < 0, errno == EINTR { continue }
        return false
    }
    return true
}

/// Runs on the main thread until EOF. Never waits on compute or on stdout, so
/// main's writes are always taken.
func serve() -> Never {
    var header = [UInt8](repeating: 0, count: FRAME_HEADER_BYTES)
    var payload = [UInt8](repeating: 0, count: 1 << 16)
    var timeline: Timeline?
    while true {
        // EOF, even mid-frame, means main is done with us: stdin closes on a
        // deliberate close and when main dies, and either way nobody is left
        // who wants the stems.
        guard header.withUnsafeMutableBytes({ readExactly($0.baseAddress!, FRAME_HEADER_BYTES) }) else {
            exitAfterQueuedFrames(0)
        }
        let type = header[0]
        let length = Int(u32LE(header, 1))
        guard length <= MAX_PAYLOAD_BYTES else {
            fail("protocol", "a frame claims \(length) bytes, more than \(MAX_PAYLOAD_BYTES): the stream is misframed")
        }
        if payload.count < length { payload = [UInt8](repeating: 0, count: length) }
        guard payload.withUnsafeMutableBytes({ readExactly($0.baseAddress!, length) }) else {
            exitAfterQueuedFrames(0)
        }

        switch type {
        case FRAME_RESET:
            guard length == 12 else { fail("protocol", "RESET carries \(length) bytes, not 12") }
            let sampleRate = f64LE(payload, 0)
            guard sampleRate.isFinite, sampleRate > 0 else { fail("protocol", "RESET to a sample rate of \(sampleRate)") }
            // From here on, anything still queued from the old timeline is stale.
            let epoch = epochs.advance()
            guard let made = Timeline(sampleRate: sampleRate, generation: u32LE(payload, 8), epoch: epoch) else {
                fail("protocol", "cannot resample \(sampleRate) Hz to 44.1 kHz")
            }
            timeline = made

        case FRAME_AUDIO:
            guard let timeline else {
                fail("protocol", "AUDIO before any RESET: no sample rate, and no origin to count frames from")
            }
            guard length >= 8, (length - 8) % 8 == 0 else {
                fail("protocol", "AUDIO carries \(length) bytes, not a start frame and whole stereo float32 frames")
            }
            let frames = (length - 8) / 8
            // One sample at a time, not memcpy into a new [Float]: a zero-frame
            // AUDIO frame is legal, and the empty array it makes is allowed a
            // nil base address, which the memcpy's baseAddress! would trap on.
            // Unaligned because a byte array promises a Float nothing about
            // alignment. Host order is little-endian on both Apple
            // architectures.
            let (left, right) = payload.withUnsafeBytes { raw in
                ((0..<frames).map { raw.loadUnaligned(fromByteOffset: 8 + 8 * $0, as: Float.self) },
                 (0..<frames).map { raw.loadUnaligned(fromByteOffset: 12 + 8 * $0, as: Float.self) })
            }
            left.withUnsafeBufferPointer { l in
                right.withUnsafeBufferPointer { r in timeline.audio(start: f64LE(payload, 0), left: l, right: r) }
            }

        default:
            fail("protocol", "unknown frame type 0x\(String(type, radix: 16))")
        }
    }
}

// ── Entry point ──────────────────────────────────────────────────────

let usage = "usage: avstems run (--model <dir> | --passthrough) [--warmup <n>]"

#if arch(x86_64)
// Intel was never measured, and an M5 without its GPU already takes 1.3 s of
// the 1.5 s a window may take. Refused in passthrough too: the gate belongs to
// the helper, not the model, so no run of it vouches for a Mac Stems cannot
// run on.
fail("unsupported-arch", "Stems needs Apple Silicon; this helper is running as x86_64")
#else
// The model is Core ML specification version 9, which needs macOS 15.
// Refused in passthrough too, as above.
if #unavailable(macOS 15) {
    fail("unsupported-os", "Stems needs macOS 15 or newer; this is \(ProcessInfo.processInfo.operatingSystemVersionString)")
}

var modelDirectory: String?
var passthrough = false
var warmupWindows = DEFAULT_WARMUP_WINDOWS
let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.first == "run" else { fail("protocol", usage) }
var argumentIndex = 1
while argumentIndex < arguments.count {
    let argument = arguments[argumentIndex]
    let value = argumentIndex + 1 < arguments.count ? arguments[argumentIndex + 1] : nil
    switch argument {
    case "--passthrough":
        passthrough = true
    case "--model":
        guard let value else { fail("protocol", usage) }
        modelDirectory = value
        argumentIndex += 1
    case "--warmup":
        guard let value, let windows = Int(value), windows >= 0 else { fail("protocol", usage) }
        warmupWindows = windows
        argumentIndex += 1
    default:
        fail("protocol", usage)
    }
    argumentIndex += 1
}
guard passthrough != (modelDirectory != nil) else { fail("protocol", usage) }

loadAndWarmUp(modelDirectory: modelDirectory, windows: warmupWindows)
serve()
#endif

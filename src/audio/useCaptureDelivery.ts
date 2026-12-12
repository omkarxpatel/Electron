import { useEffect, useState } from 'react';

/**
 * Whether a tap-backed capture is still being handed frames.
 *
 * What this detects is a tap that is GONE, not a helper that died. Measured
 * 2026-12-12 (scripts/check-tap.mjs, tap-9): SIGKILL the helper and its tap
 * survives in coreaudiod, still published and still delivering — windows of
 * 2.5 s, 6 s and 20 s all ended with frames arriving. Delivery stops only when
 * the tap is DESTROYED, 35 to 88 ms after an in-process teardown and 136 to
 * 208 ms after an external sweep. A crashed helper therefore goes on feeding
 * real audio and nothing is visibly wrong; that orphan is the helper's
 * stdin-EOF watcher's, main's per-webContents hold's and the next launch's
 * sweep's business, not this hook's. This is for the other failure: the tap
 * destroyed under a capture that still reads as connected, which raises no
 * event on the track and, with nothing to hear, no complaint either.
 *
 * FRAMES, never amplitude. During genuine silence the aggregate delivers its
 * full frame rate with a peak of exactly 0.00000, so paused music and a dead
 * tap are indistinguishable by level and perfectly distinguishable by count.
 * Counted with a MediaStreamTrackProcessor rather than on the analyser path:
 * an AnalyserNode only reports a window of samples, which has no frame count
 * in it to ask, and a second AudioWorklet was ruled out. The processor is a
 * second reader on the track and opens no AudioContext.
 *
 * Anything unsure reads as DELIVERING. A false positive tears down a working
 * capture and re-acquires it, which is audible, so the three ways of being
 * unsure all resolve to "fine": no processor in this runtime, a disabled
 * hook, and a check timer that was itself starved or throttled (see below).
 * A fourth: a processor that exists but has not yet yielded ONE frame says
 * nothing about the tap. Judged dead 3 s after every start, a tap would be
 * destroyed and rebuilt every ~23 s for the rest of the session, because the
 * next stall always lands before HEALTHY_RESET_MS can reset the ladder. The
 * watch therefore arms on the first frame, and a tap that never delivers is
 * left to whatever else notices it.
 */

/** How long the track may go without a frame before the tap counts as gone.
 *
 *  The measurements above bound the other end, not this one: the stop after a
 *  destroy is at most 208 ms, so even 1 s would catch it with margin. What
 *  sets the floor is the healthy case, where frames arrive every ~10 ms and
 *  the only thing that can open a gap is the renderer itself — a long
 *  main-thread stall, a GC pause, the machine waking from sleep. None of those
 *  has been measured here, so this errs wide: twice MUTE_GRACE_MS in
 *  useAudioSource (1.5 s, the window inside which every self-healing track
 *  stall already clears) and ~14x the slowest measured stop. Waiting costs
 *  only a few more seconds of a capture that was already dead; being wrong
 *  costs a rebuild. */
export const DELIVERY_STALL_MS = 3_000;
/** How often the gap is looked at. Only the detection's granularity. */
const CHECK_INTERVAL_MS = 500;

/** The one part of MediaStreamTrackProcessor this uses. Not in lib.dom for
 *  this TypeScript, and absent outside Chromium. */
interface TrackProcessorCtor {
  new (init: { track: MediaStreamTrack }): {
    readable: ReadableStream<{ close(): void }>;
  };
}

export function useCaptureDelivery(stream: MediaStream | null, enabled: boolean): boolean {
  // The stream that stalled, not a boolean. A boolean outlives the stream it
  // described: after a re-acquire the caller renders once with the NEW stream
  // and the old `false`, which reads as the new tap already being dead and
  // spends a rung of the backoff ladder on a capture nobody has judged yet.
  const [stalledStream, setStalledStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    if (!stream || !enabled) return;
    const track = stream.getAudioTracks()[0];
    const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorCtor })
      .MediaStreamTrackProcessor;
    if (!track || !Processor) return;

    let disposed = false;
    let stalled = false;
    // Not armed until a frame has been seen: see the header. This is also why
    // nothing here depends on how long a fresh aggregate takes to deliver.
    let sawFrame = false;
    let lastFrameAt = performance.now();
    let lastCheckAt = lastFrameAt;

    const reader = new Processor({ track }).readable.getReader();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          // Closed before the disposed check: every AudioData holds a buffer
          // until it is closed, and one read can land after teardown.
          value.close();
          if (disposed) return;
          sawFrame = true;
          lastFrameAt = performance.now();
          if (stalled) {
            stalled = false;
            setStalledStream(null);
          }
        }
      } catch {
        // The track ended under the reader. Not evidence of a dead tap: the
        // watchdogs that listen for `ended` own that, and a reader that
        // reads nothing further leaves the last verdict standing.
      }
    })();

    const timer = window.setInterval(() => {
      const now = performance.now();
      const sinceCheck = now - lastCheckAt;
      lastCheckAt = now;
      // A timer that is not on time means the renderer was throttled or not
      // running — a minimised window's ~1 Hz timers, a stalled main thread, a
      // sleeping Mac — and nothing says the read loop was throttled in step
      // with it: a backgrounded page's timers can merely slow while frame
      // delivery is suspended outright. So only an on-time check is allowed
      // to judge, and a late one starts the count over. The tolerance is
      // generous enough for ordinary jank and tighter than any throttle.
      if (sinceCheck > CHECK_INTERVAL_MS * 1.5) {
        lastFrameAt = now;
        return;
      }
      if (!sawFrame) return;
      if (!stalled && now - lastFrameAt > DELIVERY_STALL_MS) {
        stalled = true;
        setStalledStream(stream);
      }
    }, CHECK_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      void reader.cancel().catch(() => {});
    };
  }, [stream, enabled]);

  return stalledStream !== stream;
}

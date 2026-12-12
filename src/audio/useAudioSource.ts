import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveSystemCapture, type SystemCapture } from '../state/settings';
import type { TapState } from '../types/api';
import { useCaptureDelivery } from './useCaptureDelivery';
import { isDevicePresent, useDeviceReturn } from './useDeviceReturn';

/**
 * Selects WHERE the audio comes from. Two paths:
 *
 *  - 'system'  — captures whatever the OS is playing, no virtual driver
 *                needed. TWO mechanisms sit behind this one mode, picked per
 *                capture by resolveSystemMechanism(): a Core Audio process
 *                tap (macOS 14.2+, one System Audio Recording grant), and
 *                `getDisplayMedia({ video: true, audio })` with Electron's
 *                `audio: 'loopback'` handler, which needs Screen Recording
 *                permission and re-asks every time. See SystemMechanism for
 *                why both stay behind the one mode.
 *
 *  - 'device'  — `navigator.mediaDevices.getUserMedia({ audio: { deviceId } })`.
 *                The traditional path — works with eqMac, BlackHole, or any
 *                physical input (microphone, line-in).
 *
 *  - 'none'    — idle, no stream.
 *
 * This hook is the single source of truth for the `MediaStream` that feeds
 * the downstream audio engine. It manages stream lifecycle (closing the old
 * tracks when switching) and persists the user's last choice.
 */

export type SourceMode = 'none' | 'system' | 'device';

// ── System-audio mechanism ───────────────────────────────────────────

/**
 * How a 'system' capture is actually taken.
 *
 * Both mechanisms mean the same thing — capture everything the OS plays,
 * silence the captured sources while Live is on, exclude ourselves — so the
 * tap is a second mechanism behind 'system' rather than a fourth SourceMode.
 * That is load-bearing, not tidiness: useCaptureCompensation adds nothing
 * back unless the mode is 'device', which is already the right answer for a
 * tap — a tap captures the apps themselves, ahead of any device's volume,
 * exactly as the getDisplayMedia path does. A tap-backed capture classified
 * as a device loopback would have up to 64 dB of BlackHole attenuation added
 * back that never happened, and nothing would error.
 *
 * useSinkVolumePin carries NO mode gate, by design: it pins whenever Live is
 * on with an explicit sink that is not the default output device. The
 * default-device skip lives there because, with BlackHole gone, a tap-backed
 * capture's sink is usually the default device, which the macOS slider
 * already reaches; pinning it would jump the system volume to 100%.
 *
 * Watchdogs a tap-backed capture gets, of the three a 'device' capture has:
 *   - frame watchdog (useCaptureDelivery): YES. It covers `ended` and a real
 *     stop of delivery, which is the dominant failure.
 *   - track-event watchdog (the mute/ended effect below): NO, gated on
 *     mode === 'device'.
 *   - useCaptureStall: NO, it needs a non-null deviceId and a tap has none.
 * Nobody should assume all three. A tap that goes silent while still
 * delivering frames is not caught by anything here.
 */
export type SystemMechanism =
  | { kind: 'tap'; aggregateDeviceId: string }
  | { kind: 'displayMedia' };

/** The UID avtap gives its tap-only aggregate, and the CoreAudio name it
 *  gives the tap and the aggregate; both carry the helper's pid. Only the
 *  UID crosses IPC, so the name is rebuilt from it to find the aggregate in
 *  Chromium's list. Keep in step with build/helpers/avtap.swift. */
const TAP_AGGREGATE_UID_PREFIX = 'com.omkar.audiovisualizer.tap.';
const TAP_AGGREGATE_NAME_PREFIX = 'AV Capture';
/** CoreAudio publishes an aggregate asynchronously, so the listing taken the
 *  moment the helper says 'ready' can simply be early. Deciding on that one
 *  listing would fall back to getDisplayMedia — Screen Recording prompt and
 *  all — on a tap that was about to work. */
const AGGREGATE_POLL_INTERVAL_MS = 100;
const AGGREGATE_POLL_TIMEOUT_MS = 3_000;

/** Destroy the tap, if one is running. Called on every path that ends a
 *  system capture, not only the tidy one: a tap outlives the capture it was
 *  made for, and while Live is on it is a MUTED tap, which silences the whole
 *  machine upstream of every output device until it is destroyed. Never
 *  awaited, and never fatal — the bridge is absent in the device check's
 *  harness, which mounts this hook without a preload. */
function stopTap(): void {
  try {
    void window.api.captureTap
      .stop()
      .catch((err) => console.warn('audioSource: stopping the capture tap failed', err));
  } catch {
    /* no bridge to ask */
  }
}

/** Why there is no tap, for the log. `denied` only picks the wording; it
 *  never decides whether to fall back. */
function describeTapState(state: TapState): string {
  switch (state.kind) {
    case 'denied':
      return 'System Audio Recording permission was refused';
    case 'unsupported':
      return state.reason;
    case 'failed':
      return state.message;
    default:
      return state.kind;
  }
}

/** Ends the open settleTapState() wait, if there is one. Because that wait
 *  has no timeout by design, a dialog nobody answers would otherwise leave a
 *  listener and a promise behind for the rest of the session — including
 *  past the unmount that was supposed to end this capture. */
let cancelTapWait: (() => void) | null = null;

/** Acquisition epochs, handed out from here rather than from the hook, so an
 *  ErrorBoundary remount cannot restart the count at 1 and collide with a
 *  call still in flight from the instance it replaced. */
let nextEpoch = 1;

/** The epoch whose call created the tap main is holding. Main keeps at most
 *  one helper, so a call that comes back to find itself stale uses this to
 *  tell its own tap from one a newer call has since made: stopping that one
 *  would silence the capture that replaced it. Claimed monotonically
 *  (`claimTap`), because an older call's claim landing late would otherwise
 *  let it hand back a newer call's live tap. */
let tapOwnerEpoch = 0;

/** Record that this epoch's call made the tap, unless a newer one already
 *  has. Ordering is not guaranteed: two calls can settle on the same helper,
 *  and the slower one is not the owner. */
function claimTap(epoch: number): void {
  if (epoch > tapOwnerEpoch) tapOwnerEpoch = epoch;
}

/**
 * Wait for the tap to reach a state that decides anything.
 *
 * 'starting' is NOT a failure: the helper is blocked on the macOS System
 * Audio Recording dialog, and someone reading a dialog has no deadline. A
 * timeout here would raise getDisplayMedia's Screen Recording prompt on top
 * of the one already on screen — two permission dialogs from one button
 * press, which is worse than the behaviour this mechanism exists to remove.
 * So there is deliberately no timeout, and only a terminal state resolves.
 * Cancelling is not a timeout: it happens when this capture has already been
 * abandoned, and it resolves to `idle` rather than to a failure.
 */
async function settleTapState(state: TapState): Promise<TapState> {
  if (state.kind !== 'starting') return state;
  return new Promise<TapState>((resolve) => {
    // A wait that is still open when a newer one starts is already stale.
    cancelTapWait?.();
    const finish = (): void => {
      off();
      cancelTapWait = null;
    };
    const off = window.api.captureTap.onState((next) => {
      if (next.kind === 'starting') return;
      finish();
      resolve(next);
    });
    cancelTapWait = () => {
      finish();
      resolve({ kind: 'idle' });
    };
  });
}

/** The audioinput ids Chromium lists right now. Snapshotted before the tap
 *  is created so the aggregate can be identified by what is NEW afterwards. */
async function listInputDeviceIds(): Promise<Set<string>> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return new Set(devices.filter((d) => d.kind === 'audioinput').map((d) => d.deviceId));
}

/** The CoreAudio name avtap gives the aggregate, rebuilt from the UID — the
 *  only half of the pair that crosses IPC. */
function aggregateName(aggregateUid: string): string | null {
  if (!aggregateUid.startsWith(TAP_AGGREGATE_UID_PREFIX)) return null;
  const pid = aggregateUid.slice(TAP_AGGREGATE_UID_PREFIX.length);
  if (!/^\d+$/.test(pid)) return null;
  return `${TAP_AGGREGATE_NAME_PREFIX} ${pid}`;
}

/** Chromium decorates the names it is given — "BlackHole 2ch" arrives as
 *  "Default - BlackHole 2ch (Virtual)" — so this is containment, ONE way,
 *  and the pid has to end where the name does. "AV Capture 12345" contains
 *  "AV Capture 123", so either a looser match or the reverse one would let a
 *  leaked aggregate from pid 123 answer for a live helper at 12345, and that
 *  pid is the only thing telling the two apart. */
function labelIsAggregate(label: string, name: string): boolean {
  const at = label.indexOf(name);
  return at >= 0 && !/^\d/.test(label.slice(at + name.length));
}

/**
 * The aggregate's id in Chromium's device list.
 *
 * Identified by SET DIFFERENCE — the audioinput that was not there before
 * the tap was made. Chromium's deviceIds are per-origin salted hashes with
 * no route back to a CoreAudio device, so there is nothing to look the UID
 * up by; and matching on the label instead cannot be relied on, because
 * labels stay empty until the origin holds a media grant. Requiring one
 * would turn this mechanism off for everyone who has never given the app a
 * microphone — after they had already answered the System Audio Recording
 * prompt, and with the Screen Recording prompt still to come.
 */
async function findAggregateDeviceId(
  aggregateUid: string,
  before: ReadonlySet<string>,
): Promise<string | null> {
  const name = aggregateName(aggregateUid);
  const deadline = Date.now() + AGGREGATE_POLL_TIMEOUT_MS;
  for (;;) {
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput',
    );
    const fresh = inputs.filter((d) => !before.has(d.deviceId));
    // A label, when there is one, is the better evidence and settles a tie.
    const named = name === null ? undefined : fresh.find((d) => labelIsAggregate(d.label, name));
    if (named) return named.deviceId;
    // Only devices that have NOT told us what they are can be ours by
    // elimination. A fresh input carrying a label that fails the match is
    // somebody else's — AirPods or a headset connecting while the permission
    // dialog was on screen, which is a window several seconds wide — and
    // counting it would hand an `exact` request a microphone. With Live on
    // that is the room played back out of the speakers.
    const unnamed = fresh.filter((d) => d.label.length === 0);
    // Nothing else unidentified appeared in between, so the one new input is
    // the one we asked for. Two at once is not guessable, so keep polling in
    // case a label arrives to tell them apart.
    if (unnamed.length === 1) return unnamed[0].deviceId;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => window.setTimeout(resolve, AGGREGATE_POLL_INTERVAL_MS));
  }
}

/**
 * Which mechanism this system capture uses, in order: the setting, then the
 * platform, then whether a tap can actually be made and addressed.
 *
 * Every failure ends at `displayMedia`, the path that works everywhere —
 * including a failure that arrives as something other than `denied`. Gating
 * the fallback on the refusal kind would mean a refusal reported any other
 * way never falls back at all, and System Audio would simply stop working
 * with nothing to explain it.
 *
 * It never stops a tap on its failure or fallback paths (it does stop one
 * up front, before creating its own). The caller knows whether its epoch
 * still owns the capture, and a stop issued from an overtaken call's failure
 * path would destroy the tap belonging to the call that overtook it.
 */
async function resolveSystemMechanism(
  capture: SystemCapture,
  mute: boolean,
  epoch: number,
): Promise<SystemMechanism> {
  if (capture !== 'auto') return { kind: 'displayMedia' };
  // Taps are macOS-only. The 14.2 floor is NOT checked here: Chromium freezes
  // the macOS version it reports to the page, so the renderer cannot read it.
  // The helper knows, and answers `unsupported`, which falls back below.
  if (window.api.platform !== 'darwin') return { kind: 'displayMedia' };

  try {
    // Mute is a creation-time property of the tap description, so a tap made
    // for the other Live state cannot be reused. start() hands back a running
    // helper's state as it is rather than restarting it, so the stop has to
    // happen here. Today's getDisplayMedia path re-runs (and can re-prompt)
    // on the same toggle, so recreating is not a regression.
    await window.api.captureTap.stop();
    // Taken after that stop and before the create, so the previous capture's
    // aggregate is not mistaken for this one's.
    const before = await listInputDeviceIds();
    const state = await settleTapState(await window.api.captureTap.start({ muted: mute }));
    if (state.kind === 'ready') {
      // Claimed as soon as the tap exists, not once it is usable: a tap this
      // call made and cannot use is still a tap this call has to hand back.
      claimTap(epoch);
      const aggregateDeviceId = await findAggregateDeviceId(state.aggregateUid, before);
      if (aggregateDeviceId !== null) return { kind: 'tap', aggregateDeviceId };
      // A tap nothing can address is the same dead end as no tap at all.
      console.warn(
        `audioSource: the tap aggregate ${state.aggregateUid} never reached the device list`,
      );
    } else {
      console.warn('audioSource: no capture tap —', describeTapState(state));
    }
  } catch (err) {
    // No bridge (the device check mounts this hook without a preload), or
    // main refused the call.
    console.warn('audioSource: could not ask for a capture tap', err);
  }
  return { kind: 'displayMedia' };
}

/** Open the tap's aggregate. This is the ORDINARY device request — the same
 *  shape BlackHole goes through, explicit constraints and all. With
 *  `audio: true` Chromium applies AGC and collapses the stream to mono,
 *  measured at ~7.5 dB RMS against an all-off request, so these three stay
 *  spelled out on every path that opens an input. */
function openTapStream(deviceId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
}

/**
 * Open the screen-capture loopback.
 *
 * @param mute  When true the OS silences the captured sources at the speakers,
 *              so OUR app's processed playback isn't doubled.
 */
async function openLoopbackStream(mute: boolean): Promise<MediaStream> {
  // Inform main process what kind of loopback we want before issuing the
  // request — the displayMediaRequestHandler reads this flag.
  await window.api.systemAudio.setMute(mute);

  // `video: true` is required for ScreenCaptureKit to deliver audio on macOS.
  // We drop the video track immediately afterward.
  //
  // The explicit `audio` constraints are LOAD-BEARING. With `audio: true`
  // (defaults), Chromium applies AGC + EC + NS to the captured stream AND
  // collapses it to mono — measured ~7.5 dB RMS loss against an explicit
  // all-off request. AGC is meant for microphone capture; on a system-
  // loopback stream it's pure attenuation. With AGC off the stream comes
  // back as stereo naturally, so we don't need to specify channelCount.
  // The getUserMedia paths — openTapStream above, useDevice below — already
  // disable all three, for the same reason.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      'Screen capture returned no audio track. ' +
        'Check System Settings → Privacy & Security → Screen Recording.',
    );
  }

  // Stop + remove the video track. We only consume audio downstream.
  for (const track of stream.getVideoTracks()) {
    track.stop();
    stream.removeTrack(track);
  }
  return stream;
}

const STORAGE_MODE_KEY = 'av.audioSource.mode';
const STORAGE_DEVICE_KEY = 'av.audioSource.deviceId';

/**
 * Remember the source choice, best effort. `setItem` throws synchronously
 * when the origin's quota is exhausted — also in private mode, and on some
 * disk errors — and the stream is already swapped by the time we get here:
 * the capture runs either way, and all that is lost is it coming back
 * selected next launch.
 *
 * The device id is written BEFORE the mode. If only the first write lands,
 * storage holds the new id under the old mode, which is either already right
 * or simply unread. The other order is the one that bites: mode 'device'
 * beside the previous device's id reconnects the wrong input on next launch.
 */
function remember(mode: SourceMode, deviceId: string | null): void {
  try {
    if (deviceId !== null) localStorage.setItem(STORAGE_DEVICE_KEY, deviceId);
    localStorage.setItem(STORAGE_MODE_KEY, mode);
  } catch (err) {
    console.error('audioSource: persist failed', err);
  }
}

/** How long a track may sit `muted` before we treat it as dead. Short
 *  stalls are self-healing and fire `unmute` well inside this window. */
const MUTE_GRACE_MS = 1500;
/** How long to wait before each re-acquire, by attempt number. The first is
 *  immediate because most stalls clear at once; the rest back off so a device
 *  that is genuinely wedged isn't hammered. */
const RECOVERY_BACKOFF_MS = [0, 1_000, 3_000, 8_000];
/** The steady rate once the backoff is spent. Recovery never gives up now:
 *  three strikes and a "pick the device again" dead end was the single most
 *  irritating thing the app did, and it was reached by failures the user
 *  could do nothing about — macOS stops delivering on a capture track after
 *  the app has sat idle, and the request to re-open it can fail for a few
 *  seconds afterwards while CoreAudio catches up. Waiting is the fix; the
 *  user was being asked to do it by hand. */
const RECOVERY_RETRY_MS = 20_000;
/** A track that stays healthy this long has recovered for real, so the
 *  consecutive-attempt counter resets. */
const HEALTHY_RESET_MS = 10_000;
/** Shown when the input device has left the list, as opposed to one that is
 *  present but not responding. The promise in the second sentence is kept by
 *  useDeviceReturn, which re-acquires the same device when it reappears. */
/** Shown while re-acquiring. It names the manual escape hatch without
 *  demanding it: picking the device again is now a way to skip the wait,
 *  not the only way out. */
const INPUT_RECONNECTING_MESSAGE =
  'Audio input stopped responding — reconnecting. Pick the device again from the source menu to retry now.';
const INPUT_GONE_MESSAGE =
  'The audio input device was disconnected. It will reconnect on its own when the device is back.';

interface State {
  stream: MediaStream | null;
  mode: SourceMode;
  deviceId: string | null;
  error: string | null;
  busy: boolean;
  /** How the current 'system' capture is taken; null in every other mode. */
  mechanism: SystemMechanism | null;
}

export function useAudioSource(systemCapture?: SystemCapture) {
  const [state, setState] = useState<State>({
    stream: null,
    mode: 'none',
    deviceId: null,
    error: null,
    busy: false,
    mechanism: null,
  });

  /* The capture setting, read when a capture STARTS rather than when it
   * changes. The Settings panel promises it "applies the next time capture
   * starts", and a running capture that restarted itself on a change would
   * re-prompt for Screen Recording on the fallback path. A ref rather than a
   * dependency also keeps useSystemAudio's identity stable, which is what
   * App's Live-toggle effect keys on. Resolved rather than read raw: absent
   * means "never chosen", and only resolveSystemCapture knows what that is
   * worth — a later default flip has to reach those users. */
  const systemCaptureRef = useRef(resolveSystemCapture({ systemCapture }));
  systemCaptureRef.current = resolveSystemCapture({ systemCapture });

  /* Which acquisition the app is currently waiting on. Every entry point
   * bumps it, so a call that comes back to find the world has moved on swaps
   * nothing and starts nothing. Without it, clicking Disconnect while a tap
   * start is pending — the button stays enabled while `busy` only disables
   * the System Audio one — stops the helper, the pending call reads the
   * `idle` that follows as a failure, and getDisplayMedia raises a Screen
   * Recording prompt in answer to a click that meant "stop capturing",
   * before setting the mode back to 'system'. */
  const epochRef = useRef(0);

  /* The mute the current system capture was made with, so a recovery rebuilds
   * the same thing: a tap's mute is fixed when it is created. */
  const systemMuteRef = useRef(false);

  // Keep latest stream in a ref so unmount can stop it without effects re-firing.
  const streamRef = useRef<MediaStream | null>(null);
  streamRef.current = state.stream;

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      // The renderer going away does NOT take the tap with it — main's
      // helper holds it, and stopCaptureTapOnQuit only fires on quit. On a
      // reload nothing restarts a 'system' capture (useAutoSelectDevices
      // deliberately does not), so nothing would ever stop it again. The
      // logo in the top left is a reload button, shipped so people could
      // recover a stuck UI: without this, reaching for that recovery while
      // Live is on leaves a muted tap silencing the whole machine until the
      // app is quit, and it reads as hardware failure.
      epochRef.current = nextEpoch++;
      cancelTapWait?.();
      stopTap();
    };
  }, []);

  /** Tear down the current stream and replace it with a new one.
   *  Track-stop happens in a microtask so the setState updater stays pure —
   *  React 19 StrictMode dev double-invokes updaters and a side effect inside
   *  would call stop() twice. (stop() is idempotent so the previous code
   *  worked in practice, but the pattern is a landmine.) */
  const swap = useCallback((next: MediaStream | null) => {
    setState((s) => {
      const old = s.stream;
      if (old) queueMicrotask(() => old.getTracks().forEach((t) => t.stop()));
      return { ...s, stream: next };
    });
  }, []);

  /**
   * Start (or restart) the system-audio capture, on whichever mechanism this
   * Mac and this setting allow. The mode is 'system' either way.
   *
   * @param mute  When true the OS silences the captured sources at the speakers,
   *              so OUR app's processed playback isn't doubled. Use this when
   *              Live (playthrough) is on. When false, system audio continues
   *              to play normally and we only visualize.
   * @param opts.tapOnly  The delivery watchdog's re-acquire. Never falls back
   *              to getDisplayMedia: that path raises the Screen Recording
   *              prompt every time, and an unprompted dialog on a retry
   *              backoff is worse than silence. Returns whether the stream
   *              was replaced, which is what the watchdog needs to know.
   */
  const useSystemAudio = useCallback(async (mute = false, opts?: { tapOnly?: boolean }): Promise<boolean> => {
    const tapOnly = opts?.tapOnly === true;
    const epoch = (epochRef.current = nextEpoch++);
    /** Whether anything should still act on this call's behalf. */
    const current = (): boolean => epoch === epochRef.current;
    /** Hand back a tap this call made, but only while it is still the live
     *  one: main holds a single helper, so a stale stop would destroy the
     *  tap of whichever call overtook this one. */
    const releaseOwnTap = (): void => {
      if (tapOwnerEpoch === epoch) stopTap();
    };

    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      const mechanism = await resolveSystemMechanism(systemCaptureRef.current, mute, epoch);
      if (!current()) {
        releaseOwnTap();
        return false;
      }
      if (tapOnly && mechanism.kind !== 'tap') {
        // Ownership-checked like every other release: this call may have made
        // a tap it could not address.
        releaseOwnTap();
        setState((s) => ({ ...s, busy: false }));
        return false;
      }
      // Nothing of ours should be left holding a tap on this path: either
      // the setting said not to make one, or the one we made is no use, and
      // a leftover from the previous capture mutes the machine while nothing
      // reads from it.
      if (mechanism.kind !== 'tap') stopTap();

      let stream: MediaStream | null = null;
      if (mechanism.kind === 'tap') {
        try {
          stream = await openTapStream(mechanism.aggregateDeviceId);
        } catch (err) {
          // The tap was made and then could not be read from — the same dead
          // end as never making one, so it falls back like every other
          // failure. OUR tap goes with it, and only ours: destroying the
          // aggregate is exactly what makes an `exact` request reject, so
          // the likeliest reason to be here at all is that a newer call has
          // already replaced the tap with one of its own.
          releaseOwnTap();
          console.warn('audioSource: opening the tap aggregate failed', err);
        }
        if (!current()) {
          // Falling back from here would raise the Screen Recording prompt
          // for a capture nobody is waiting for any more — the two-dialog
          // outcome, reached from the other end.
          stream?.getTracks().forEach((t) => t.stop());
          releaseOwnTap();
          return false;
        }
        if (stream === null && tapOnly) {
          setState((s) => ({ ...s, busy: false }));
          return false;
        }
      }
      if (stream === null) stream = await openLoopbackStream(mute);
      if (!current()) {
        // The capture arrived after the world moved on. Hand it back instead
        // of swapping it in over whatever replaced it.
        stream.getTracks().forEach((t) => t.stop());
        releaseOwnTap();
        return false;
      }

      swap(stream);
      systemMuteRef.current = mute;
      remember('system', null);
      setState((s) => ({ ...s, mode: 'system', deviceId: null, busy: false, mechanism }));
      return true;
    } catch (err) {
      // A newer acquisition owns `busy` and the error slot now, so a stale
      // failure must not write over them.
      if (!current()) return false;
      const message = err instanceof Error ? err.message : String(err);
      setState((s) => ({ ...s, busy: false, error: message }));
      return false;
    }
  }, [swap]);

  /** Returns whether the stream was replaced. The watchdog needs to know: a
   *  failed request swaps nothing, so nothing re-runs the effect that would
   *  otherwise notice the track is still dead, and the retry has to come from
   *  the caller instead. */
  const useDevice = useCallback(
    async (deviceId: string): Promise<boolean> => {
      // Whatever system capture may be in flight is no longer what the app
      // is doing; see epochRef.
      epochRef.current = nextEpoch++;
      setState((s) => ({ ...s, busy: true, error: null }));
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: deviceId },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        swap(stream);
        // A tap belongs to a system capture, and this one has just replaced
        // it. While Live is on that tap is muted, so leaving it running
        // silences everything this device was about to capture. Only after
        // the swap: a failed attempt leaves the system capture in place, and
        // it still needs its tap.
        stopTap();
        remember('device', deviceId);
        setState((s) => ({ ...s, mode: 'device', deviceId, busy: false, mechanism: null }));
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setState((s) => ({ ...s, busy: false, error: message }));
        return false;
      }
    },
    [swap],
  );

  /**
   * Watchdog for an input track that dies in place.
   *
   * After the app sits idle, macOS/Chromium can stop delivering data on a
   * capture track without the device ever leaving `enumerateDevices()`: the
   * track fires `mute`, or `ended` if the capture was torn down outright.
   * Either way the `MediaStream` keeps its object identity, so the graph-build
   * effect in useAudioEngine never re-runs and the UI still reads as connected
   * while producing silence — which is why recovering used to mean re-picking
   * the device by hand.
   *
   * We re-acquire the SAME deviceId rather than re-running the auto-select
   * heuristic, so recovery restores the user's explicit choice instead of
   * quietly moving them to a device they didn't pick.
   *
   * Only 'device' mode recovers. Re-requesting a 'system' capture would pop
   * the macOS Screen Recording dialog, and an unprompted permission dialog is
   * worse than silence.
   *
   * Per spec `track.stop()` does NOT fire `ended`, so our own stream swaps
   * can't trigger a spurious recovery here.
   */
  const recoveriesRef = useRef(0);

  useEffect(() => {
    if (!state.stream || state.mode !== 'device' || !state.deviceId) return;
    const track = state.stream.getAudioTracks()[0];
    if (!track) return;
    const deviceId = state.deviceId;

    let muteTimer: number | null = null;
    let healthyTimer: number | null = null;
    let retryTimer: number | null = null;
    let disposed = false;

    /* Keep trying, on a backoff, for as long as this track stays dead.
     *
     * It used to stop after three attempts and tell the user to pick the
     * device again. Two things made that the wrong answer. A failed
     * getUserMedia swaps no stream, so this effect never re-ran and the
     * three attempts were spent in a burst over a couple of seconds —
     * against a device that typically needs longer than that to come back.
     * And the thing it then asked for, picking the same device from the
     * menu, is exactly what this function does: the app had the whole
     * recovery in hand and handed the work over anyway. */
    const schedule = () => {
      if (disposed || retryTimer !== null) return;
      const attempt = recoveriesRef.current;
      recoveriesRef.current = attempt + 1;
      const delay = RECOVERY_BACKOFF_MS[attempt] ?? RECOVERY_RETRY_MS;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        void recover();
      }, delay);
    };

    const recover = async () => {
      if (muteTimer !== null) window.clearTimeout(muteTimer);
      muteTimer = null;
      if (disposed) return;
      // A device that has left the list has nothing to reconnect to. This
      // used to try anyway: each attempt was an `exact` getUserMedia that
      // could only reject, it spent the whole recovery budget doing so, and
      // the message it ended on blamed the device for "not responding".
      // Worse, a rejected attempt never swaps the stream, so this effect
      // never re-ran and nothing was left to notice the device coming back.
      // Say what actually happened, stop retrying, and let useDeviceReturn
      // below pick it up when it reappears. `null` (the list couldn't be
      // read) falls through to trying, which is what happened before.
      if ((await isDevicePresent('audioinput', deviceId)) === false) {
        if (disposed) return;
        setState((s) => ({ ...s, error: INPUT_GONE_MESSAGE }));
        return;
      }
      if (disposed) return;

      const swapped = await useDevice(deviceId);
      if (disposed) return;
      // Swapped: this effect re-runs against the new track and takes over,
      // including deciding whether that track is healthy. Nothing to do here,
      // and scheduling a retry as well would run two recoveries at once.
      if (swapped) return;
      // Nothing swapped, so useDevice has just written its own failure into
      // the error slot — "Requested device not found" and the like, which
      // says nothing a user can act on while we are still working on it.
      setState((s) => ({ ...s, error: INPUT_RECONNECTING_MESSAGE }));
      schedule();
    };

    /* Coming back to the app is the one moment worth spending an attempt on
     * out of turn. The stall is usually the machine having parked the audio
     * engine while nobody was looking, so the odds are better now than they
     * were a minute ago — and this is also exactly when someone is looking at
     * the error and waiting for it to clear. */
    const onReturn = () => {
      if (disposed || document.visibilityState !== 'visible') return;
      const current = streamRef.current?.getAudioTracks()[0];
      if (current && current.readyState === 'live' && !current.muted) return;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      recoveriesRef.current = 0;
      schedule();
    };

    const onEnded = () => schedule();
    const onMute = () => {
      if (muteTimer !== null) return;
      muteTimer = window.setTimeout(() => {
        muteTimer = null;
        if (track.muted || track.readyState === 'ended') schedule();
      }, MUTE_GRACE_MS);
    };
    const onUnmute = () => {
      if (muteTimer !== null) window.clearTimeout(muteTimer);
      muteTimer = null;
      // The track healed itself before the grace window was out, so the
      // pending attempt would rebuild the graph for nothing.
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      recoveriesRef.current = 0;
    };

    track.addEventListener('ended', onEnded);
    track.addEventListener('mute', onMute);
    track.addEventListener('unmute', onUnmute);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    if (track.readyState === 'ended') schedule();
    else if (track.muted) onMute();
    else {
      healthyTimer = window.setTimeout(() => {
        healthyTimer = null;
        recoveriesRef.current = 0;
      }, HEALTHY_RESET_MS);
    }

    return () => {
      disposed = true;
      if (muteTimer !== null) window.clearTimeout(muteTimer);
      if (healthyTimer !== null) window.clearTimeout(healthyTimer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      track.removeEventListener('ended', onEnded);
      track.removeEventListener('mute', onMute);
      track.removeEventListener('unmute', onUnmute);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [state.stream, state.mode, state.deviceId, useDevice]);

  /* The other half of the watchdog: the device leaving and coming back.
   *
   * Watched as long as a device is the chosen source, including while its
   * stream is dead — recovery deliberately leaves `state.deviceId` on the
   * user's choice rather than clearing it, which is what makes this able to
   * find it again. Re-acquired only if the track really is dead: a Bluetooth
   * blip can drop a device from the list and re-add it while capture carries
   * on, and re-acquiring a live input rebuilds the whole graph for nothing.
   * The budget starts fresh because the device genuinely came back; failures
   * against the version of it that left say nothing about this one. */
  const sourceDeviceId = state.mode === 'device' ? state.deviceId : null;
  useDeviceReturn('audioinput', sourceDeviceId, () => {
    if (!sourceDeviceId) return;
    const track = streamRef.current?.getAudioTracks()[0];
    if (track && track.readyState === 'live' && !track.muted) return;
    recoveriesRef.current = 0;
    void useDevice(sourceDeviceId);
  });

  /* A tap-backed system capture that stops receiving frames.
   *
   * 'system' sits outside the track watchdog above on purpose: re-requesting
   * the getDisplayMedia capture raises the Screen Recording prompt, and an
   * unprompted dialog is worse than silence. A tap has no such cost — one
   * System Audio Recording grant, already given — so this is the one 'system'
   * capture that can recover without asking anyone, and ONLY it does: the
   * hook is enabled for a tap and for nothing else, and the re-acquire is
   * `tapOnly`, which never falls back to the prompting path.
   *
   * The signal is frames, and what it means is "the tap was destroyed", not
   * "the helper died" — see useCaptureDelivery. It goes through
   * useSystemAudio, so the stop, the epoch and the tap-ownership checks are
   * the ones every other acquisition already runs under, and this adds no
   * second ladder: it is RECOVERY_BACKOFF_MS and RECOVERY_RETRY_MS again. */
  const tapBacked = state.mode === 'system' && state.mechanism?.kind === 'tap';
  const delivering = useCaptureDelivery(state.stream, tapBacked);

  useEffect(() => {
    if (!state.stream || !tapBacked) return;
    let disposed = false;
    let timer: number | null = null;

    if (delivering) {
      // Frames are flowing: spent attempts say nothing about this tap once
      // it has stayed healthy for a while.
      timer = window.setTimeout(() => {
        timer = null;
        recoveriesRef.current = 0;
      }, HEALTHY_RESET_MS);
    } else {
      const schedule = () => {
        const attempt = recoveriesRef.current;
        recoveriesRef.current = attempt + 1;
        timer = window.setTimeout(() => {
          timer = null;
          void useSystemAudio(systemMuteRef.current, { tapOnly: true }).then((swapped) => {
            // Swapped: the stream changed, this effect re-ran and the new
            // tap is judged on its own. Otherwise nothing re-runs it, so
            // the retry has to come from here.
            if (!swapped && !disposed) schedule();
          });
        }, RECOVERY_BACKOFF_MS[attempt] ?? RECOVERY_RETRY_MS);
      };
      schedule();
    }

    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [state.stream, tapBacked, delivering, useSystemAudio]);

  const disconnect = useCallback(() => {
    // Before anything else: a capture still being acquired must not come
    // back and undo this by swapping its stream in and setting the mode to
    // 'system'. A pending one also still owns the dialog it may be behind.
    epochRef.current = nextEpoch++;
    cancelTapWait?.();
    swap(null);
    // The tap exists only while a capture does. Disconnecting with one still
    // running leaves a muted tap holding the whole machine silent, with
    // nothing on screen that even claims to be capturing.
    stopTap();
    remember('none', null);
    // `busy` is cleared here because the acquisition that set it is now
    // stale and will return without touching it, which would otherwise
    // leave the System Audio button disabled for the rest of the session.
    setState((s) => ({
      ...s,
      mode: 'none',
      deviceId: null,
      error: null,
      busy: false,
      mechanism: null,
    }));
  }, [swap]);

  return {
    stream: state.stream,
    mode: state.mode,
    deviceId: state.deviceId,
    error: state.error,
    busy: state.busy,
    useSystemAudio,
    useDevice,
    disconnect,
  };
}

/** Convenience: read the last-used mode without instantiating the hook. */
export function readLastSourceMode(): SourceMode {
  const v = localStorage.getItem(STORAGE_MODE_KEY);
  return v === 'system' || v === 'device' ? (v as SourceMode) : 'none';
}

export function readLastDeviceId(): string | null {
  return localStorage.getItem(STORAGE_DEVICE_KEY);
}

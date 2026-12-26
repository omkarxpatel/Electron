import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { AlbumBackdrop } from './components/AlbumBackdrop';
import { ChromeBar } from './components/ChromeBar';
import { SettingsPanel } from './components/SettingsPanel';
import { SpotifyOnboarding } from './components/SpotifyOnboarding';
import { NowPlayingBar } from './components/NowPlayingBar';
import { SpotifySection } from './components/SpotifySection';
import { SectionBoundary } from './components/SectionBoundary';
import { TrayBridge } from './components/TrayBridge';
import { NotchBridge } from './components/NotchBridge';
import { UpdateBanner } from './components/UpdateBanner';
import { UpdatedNotice } from './components/UpdatedNotice';
import { UpdateDialog } from './components/UpdateDialog';
import { VisualizerBanner } from './components/VisualizerBanner';
import { ImmersiveLyrics } from './components/ImmersiveLyrics';
import { EqSection } from './components/EqSection';
import type { MeasureMode } from './dj/learnPlan';
import type { AiEffectTargets, AiEnhancerStatus } from './audio/useAiEnhancer';
import type { AtWorkSources } from './components/DjAtWork';
import type { DjBridge } from './components/SpotifySection';
import type { LiveMeasurement } from './components/DjPanel';
import { useTrackMemory } from './state/trackMemory';
import { useOvernightLearner } from './dj/useOvernightLearner';
import { useAudioEngine } from './audio/useAudioEngine';
import { useStageFeed } from './stage/useStageFeed';
import {
  STEMS_CLOSED,
  isStemsOpen,
  stemsButtonState,
  stemsDelayMs,
  stemsEngineDelayS,
  stemsReducer,
} from './audio/stemsMachine';
import { StemsScreen } from './components/StemsScreen';
import { HeardPlaybackContext, useHeardPlaybackState } from './state/useHeardPlayback';
import { useStemsSession } from './state/useStemsSession';
import { useAudioOutput } from './audio/useAudioOutput';
import { useAudioSource } from './audio/useAudioSource';
import { useCaptureStall } from './audio/useCaptureStall';
import { useSinkVolumePin } from './audio/useSinkVolumePin';
import { useCaptureCompensation } from './audio/useCaptureCompensation';
import { useAutoSelectDevices } from './audio/useAutoSelectDevices';
import { useVisibility } from './hooks/useVisibility';
import { useWindowPresence } from './hooks/useWindowPresence';
import { BACKGROUND_FRAME_CAP_HZ, FrameBudgetContext } from './hooks/frameBudget';
import { PerfOverlay, useRenderCount } from './perf';
import { resolveSystemCapture, useSettings } from './state/settings';
import { useQuality } from './state/quality';
import type { CategoryId, SettingEntry } from './settings/catalog';
import { cardForShortcut, escTarget, toolCards, type SpaceId, type ToolId } from './spaces/model';
import { SpotifyProvider, useLibrary, usePlayback } from './spotify/SpotifyProvider';
import { useEQ } from './state/eq';
import { useEnhancer } from './state/enhancer';
import { useEffectsRack } from './state/effects';
import { PALETTES, buildCustomPalette } from './visualizers/palettes';
import { readLearnMuteFlag, writeLearnMuteFlag } from './state/learnMute';
import { LearnMutedBanner } from './components/LearnMutedBanner';
import { LearnPausedBanner } from './components/LearnStatus';
import { useAlbumPalette } from './visualizers/useAlbumPalette';
import { pickMediumImage } from './shared/image';
import { hexToRgba } from './shared/color';
import { readableLyricAccent } from './shared/contrast';
import './App.css';

/** Spotify's own normalisation reference, so the two agree rather than fight. */
const AUTO_LEVEL_TARGET_LUFS = -14;
/** Most a track may be moved. Beyond this the correction costs more headroom
 *  than the level difference is worth, and the limiter is downstream. */
const AUTO_LEVEL_MAX_DB = 6;

const PLAYTHROUGH_KEY = 'av.eq.playthrough';
const RIGHT_COLLAPSED_KEY = 'av.rightPanel.collapsed';

// ── Spaces ────────────────────────────────────────────────────────────────

/** Which screen is under the top bar. Visuals only is not one of these: it is
 *  the immersive overlay, drawn over Listen. */
type Space = { kind: 'listen' } | { kind: 'dj' } | { kind: 'stems' };

type Launcher =
  | { kind: 'closed' }
  | { kind: 'open'; focusSearch: boolean; focusTool: ToolId | null };

// One object, so closing an already-closed launcher is a no-op for React
// rather than a fresh state that re-renders the app.
const LAUNCHER_CLOSED: Launcher = { kind: 'closed' };

/** Input types with no use for Esc. A focused slider still counts as being on
 *  the page, or touching a part's level in Stems would leave Esc unable to
 *  close Stems. */
const NON_TEXT_INPUT_TYPES = new Set([
  'range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image',
]);

/** Esc in a text field belongs to the field: it clears a query or cancels a
 *  rename, and must not also close the screen the field is on. A <select> is
 *  not one: its open list is a native popup that takes its own Esc before the
 *  page sees it, and a closed one has no use for the key. Counted as text, it
 *  left Esc dead on the DJ screen once you had picked from one of its selects
 *  and focus stayed there. */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(target.type);
}

export function App() {
  return (
    <SpotifyProvider>
      <AppContent />
    </SpotifyProvider>
  );
}

function AppContent() {
  useRenderCount('App');
  const [panelOpen, setPanelOpen] = useState(false);
  // The settings page on show. Held here, not in the sheet, so reopening it
  // lands where it was left for the rest of the session; Visuals the first
  // time, because the visuals are what people open Settings to tune.
  const [settingsCategory, setSettingsCategory] = useState<CategoryId>('visuals');
  // A catalogue id the sheet scrolls to and lights, from search. Cleared on
  // every close, whichever way it closes: left set, the sheet would light the
  // same row again on every reopen, long after the search that asked for it.
  const [settingsHighlight, setSettingsHighlight] = useState<string | null>(null);
  useEffect(() => {
    if (!panelOpen) setSettingsHighlight(null);
  }, [panelOpen]);
  const [playthrough, setPlaythrough] = useState<boolean>(
    () => localStorage.getItem(PLAYTHROUGH_KEY) === 'true',
  );
  const {
    settings,
    resolved,
    activeStage,
    update,
    updateVisual,
    reset,
    resetActiveProfile,
    resolveFor,
  } = useSettings();
  const eq = useEQ();
  const enhancer = useEnhancer();
  const effects = useEffectsRack();
  // The capture setting is handed in, not read inside the hook, so it stays
  // owned by the settings store. useAudioSource reads it only when a capture
  // starts, which is what the panel promises.
  const audioSource = useAudioSource(resolveSystemCapture(settings));
  const audioOutput = useAudioOutput();
  useAutoSelectDevices({
    onUseDevice: audioSource.useDevice,
    onSelectOutput: audioOutput.setOutputDevice,
  });
  // When nobody can see the window (hidden, minimized, covered, another
  // Space), after a brief grace period we mark the app inactive — visual loops
  // (canvas RAF, halo, activity bars, audio stats) gate on this and fully
  // suspend, so the app uses no rendering CPU/GPU while it's not on screen.
  // On screen behind another app is the user's call: Pause joins the same
  // path. Reduced keeps the show moving, the visualizer and the progress bar
  // at 30 Hz, and pauses the EQ panel's meters. Capping those as well saved
  // almost nothing, measured: each loop throttles on its own clock, so six
  // of them at 30 Hz still composite close to a frame on every refresh.
  // Audio is unaffected.
  const presence = useWindowPresence();
  const inBackground = presence.kind === 'background';
  const isActive = useVisibility(2500, inBackground && settings.backgroundVisuals === 'pause');
  const reducedInBackground = inBackground && settings.backgroundVisuals === 'reduced';
  const frameCapHz = reducedInBackground ? BACKGROUND_FRAME_CAP_HZ : null;
  const frameBudget = useMemo(() => ({ active: isActive, frameCapHz }), [isActive, frameCapHz]);
  // Machine capability -> render scale and frame cap. Resolves asynchronously
  // from main; until it does, `knobs` is full quality, so a slow profile read
  // can never make the visualizer start out degraded.
  const quality = useQuality();
  const visualizerKnobs = useMemo(
    () =>
      frameCapHz !== null
        ? { ...quality.knobs, frameCapHz: Math.min(quality.knobs.frameCapHz ?? frameCapHz, frameCapHz) }
        : quality.knobs,
    [quality.knobs, frameCapHz],
  );
  // NOTE: there used to be an automatic +6 dB "BlackHole compensation" here.
  // It was removed — it sat at inputGain, UPSTREAM of the -1 dBFS / ratio-20
  // limiter, so the limiter clawed it straight back on anything loud:
  //   peak -30 dBFS → +6.00 dB delivered
  //   peak   0 dBFS → +0.30 dB delivered
  // i.e. it did nothing for max loudness (the actual complaint) while acting
  // as an unintended ~6:1 compressor — 6.65 dB of gain reduction on peaks with
  // a 2 ms attack, which is audible pumping on transients. BlackHole is a
  // bit-transparent loopback; it does not attenuate, so there was no input
  // deficit to compensate for in the first place. Perceived quietness in the
  // BlackHole path comes from the OUTPUT side: with system output pointed at
  // BlackHole, the macOS volume slider no longer reaches the built-in
  // speakers, so they stay at whatever hardware level they were left at.
  // That is fixed in Audio MIDI Setup, not with digital gain.
  // Shared per-band AI delta buffer — written by useAiEnhancer, read each
  // tick by useAudioEngine to add on top of the user's baseline EQ values.
  const aiDeltaRef = useRef<number[]>(new Array(eq.state.bandCount).fill(0));
  // Latest user baseline mirrored into a ref so the AI engine can read it
  // each tick without re-running its effect on every slider move.
  const baselineRef = useRef<number[]>(eq.state.bands);
  baselineRef.current = eq.state.bands;
  // Shared AI effect targets — same arrangement as aiDeltaRef: written by
  // useAiEnhancer, read each tick by useAudioEngine.
  const aiEffectsRef = useRef<AiEffectTargets>({
    active: false,
    width: 100,
    exciter: 0,
    exciterFreq: 90,
  });
  // What the DJ view's "AI at work" card reads, mirrored into refs so the
  // card can poll them without App re-rendering at their rate. See DjAtWork.
  const aiStatusRef = useRef<AiEnhancerStatus | null>(null);
  const eqStateRef = useRef(eq.state);
  eqStateRef.current = eq.state;
  const visibleRef = useRef(isActive);
  visibleRef.current = isActive;
  // Which measurements the enhancer may take, and the loudness a learning
  // run commits in place of the meter's. Created here because the enhancer
  // (through EqSection) reads them and the learner's hook writes them.
  const measureGateRef = useRef<{ mode: MeasureMode }>({ mode: 'all' });
  const learnLufsRef = useRef<number | null | undefined>(undefined);
  // One instance, shared by the enhancer (which writes it) and Settings
  // (which reports its size and clears it) — a second would hold its own
  // copy of the store and the two would diverge on the first commit.
  const trackMemory = useTrackMemory(settings.rememberTracks);
  // Subscribing to playback re-renders AppContent on each 1.5s poll, but
  // App's heavy children are memoized and the only prop that flows from
  // playback (`albumPalette`) only changes when the album image URL changes —
  // i.e. once per song. Declared above the audio engine because the level
  // match below has to reach it.
  const playback = usePlayback();
  // Declared right after playback: the heard delay and autoLevelDb read it.
  const [stems, dispatchStems] = useReducer(stemsReducer, STEMS_CLOSED);
  // What is being heard, D behind Spotify's snapshot. Song-timed consumers read
  // it; actions and polling stay on `playback`.
  const heard = useHeardPlaybackState(playback.playback, stemsDelayMs(stems));
  /**
   * Level match for the current track.
   *
   * Only acts on a track already in memory: integrated loudness is a
   * property of the whole track, so there is nothing honest to apply until
   * one has been heard through. Deriving it live from short-term loudness
   * instead would be a compressor, not a level match, and would pump.
   *
   * -14 LUFS is Spotify's own reference, so with their normalisation on this
   * is close to a no-op and with it off it brings everything to the same
   * place. Clamped because a wildly quiet master should be brought up some
   * of the way, not all of it — the headroom is not free and the limiter is
   * downstream.
   */
  const autoLevelDb = useMemo(() => {
    if (!settings.autoLevel) return 0;
    const known = trackMemory.recall(heard.playback?.item?.id ?? null);
    if (!known || known.lufs === null) return 0;
    const wanted = AUTO_LEVEL_TARGET_LUFS - known.lufs;
    return Math.max(-AUTO_LEVEL_MAX_DB, Math.min(AUTO_LEVEL_MAX_DB, wanted));
  }, [settings.autoLevel, trackMemory, heard.playback?.item?.id]);

  /**
   * Live key and tempo of the playing track, pushed up by the enhancer.
   *
   * The DJ view needs to know what it is mixing OUT of, and the stored
   * profile only exists once a track has been played through — so on a first
   * listen the live reading is the only reading there is. Just the two
   * numbers, not the whole enhancer status, because the rest of it moves
   * several times a second and App re-rendering at that rate would be a
   * needless cost.
   */
  const [liveMeasurement, setLiveMeasurement] = useState<LiveMeasurement | null>(null);

  // What the macOS slider took off BlackHole before we captured it, added
  // back for the visuals and the measurements, and around the Stems player,
  // where it nets out. See the hook.
  const captureCompensationDb = useCaptureCompensation(
    audioSource.mode,
    audioSource.deviceId,
    !!audioSource.stream,
  );

  const {
    analyser, analyserL, analyserR, visualAnalyserL, visualAnalyserR, preEqAnalyserL, preEqAnalyserR,
    chromaAnalyser, limiter, loudnessTapRef, onsetTapRef, duckGainRef, voiceGainRef, transitionRef, setLearnMuted,
    stemsPlayerState, captureProbe,
  } =
    useAudioEngine(
    audioSource.stream,
    eq.state,
    enhancer.state,
    effects.state,
    playthrough && !!audioSource.stream,
    audioOutput.outputDeviceId,
    aiDeltaRef,
    eq.state.aiEnhance,
    0.08,
    aiEffectsRef,
    autoLevelDb,
    0,
    captureCompensationDb,
    stemsEngineDelayS(stems),
  );
  const stemsSession = useStemsSession(stems, dispatchStems, stemsPlayerState);
  const stemsOpen = isStemsOpen(stems);
  // SpotifySection owns the Auto DJ session; the Stems button needs to know
  // when it is on, because the two cannot run together.
  const [autoDjOn, setAutoDjOn] = useState(false);
  // And when a Mix now is under way, for the same reason.
  const [djMixing, setDjMixing] = useState(false);
  // A device coming or going can leave the capture live, unmuted and silent —
  // no event fires, so neither watchdog in useAudioSource sees it and the
  // input has to be picked again by hand. Needs the analyser to tell silence
  // from sound, so it is wired here rather than inside useAudioSource.
  //
  // While the Stems player may be in the graph, the analyser hears its stem
  // mix, D late and under the part gains, so the watchdog reads the capture
  // probe instead: see createCaptureProbe. That runs from the open until the
  // engine has unwired: stemsPlayerState goes back to none in the cleanup
  // that unwires, which runs after the render that closes. Closed, it reads
  // the analyser as it always has. With Stems open a rebuild still loses what
  // the player holds, up to D of sound captured before the silence.
  useCaptureStall({
    probe: stemsEngineDelayS(stems) !== null || stemsPlayerState.kind !== 'none' ? captureProbe : analyser,
    stream: audioSource.stream,
    deviceId: audioSource.mode === 'device' ? audioSource.deviceId : null,
    reacquire: audioSource.useDevice,
  });
  // Hold the output device at unity while we're actually playing through it.
  // The macOS slider only reaches the DEFAULT output device, so once system
  // output is BlackHole nothing can reach our sink and it stays frozen at
  // whatever level it held — a hard ceiling on how loud the app can get.
  const sinkVolume = useSinkVolumePin(
    audioOutput.outputDeviceId,
    playthrough && !!audioSource.stream,
  );
  // An app that died mid-learning-run comes back muted: the run wrote the
  // flag before it muted, so a crash cannot leave music playing out loud at
  // night. Re-runs when the graph is rebuilt, because a new graph's mute node
  // starts open.
  useEffect(() => {
    if (analyser) setLearnMuted(readLearnMuteFlag());
  }, [analyser, setLearnMuted]);
  const library = useLibrary();
  const albumImageUrl = useMemo(
    () => pickMediumImage(heard.playback?.item?.album?.images) ?? null,
    [heard.playback?.item?.album?.images],
  );
  const hasSource = audioSource.stream !== null;

  useEffect(() => {
    try {
      localStorage.setItem(PLAYTHROUGH_KEY, String(playthrough));
    } catch (err) {
      // Quota, private mode, or a disk error. Playthrough is already on or
      // off for this session; only its default next launch is lost, and a
      // throw here would escape straight out of a commit.
      console.error('App: playthrough persist failed', err);
    }
  }, [playthrough]);

  // Tell main whether sound is actually coming out of us. A release marked
  // `silent` may restart the app once the machine goes unattended, and
  // "unattended" is measured from keyboard and mouse — which says nothing
  // about someone listening with the window in the background.
  const audioActive = playthrough && !!audioSource.stream;

  // One instance: it owns the run, the mute and the keep-awake hold, and a
  // second would drive Spotify against the first.
  const learner = useOvernightLearner({
    markLearned: trackMemory.markLearned,
    peek: trackMemory.peek,
    setLearnMuted,
    measureGateRef,
    learnLufsRef,
    onsetTapRef,
    loudnessTapRef,
    inputLive: !!audioSource.stream,
    stemsOpen,
    live: audioActive,
    aiEnhance: eq.state.aiEnhance,
    setAiEnhance: eq.setAiEnhance,
    rememberTracks: settings.rememberTracks,
    setRememberTracks: (on) => update('rememberTracks', on),
  });

  const analyserRef = useRef(analyser);
  analyserRef.current = analyser;
  const compensationDbRef = useRef(captureCompensationDb);
  compensationDbRef.current = captureCompensationDb;
  // What the DJ view's "AI at work" card reads. Every member is a ref, so
  // this is built once.
  const atWork = useMemo<AtWorkSources>(
    () => ({
      statusRef: aiStatusRef,
      deltaRef: aiDeltaRef,
      effectsRef: aiEffectsRef,
      eqRef: eqStateRef,
      transitionRef,
      duckGainRef,
      analyserRef,
      compensationDbRef,
      loudnessTapRef,
      onsetTapRef,
      activeRef: visibleRef,
    }),
    [transitionRef, duckGainRef],
  );

  /**
   * What the DJ screen needs, gathered in one object.
   *
   * Assembled here because App owns the only `useTrackMemory` instance and
   * the audio graph's nodes are its refs — SpotifySection reads everything
   * else from context, but neither of those is in a context.
   *
   * `audible` is the same flag the rest of the app uses for "we are the ones
   * making the sound". When it is false the user is listening to Spotify
   * directly, so there is nothing to duck and nowhere to put a voice, and the
   * commentary degrades to text.
   */
  const djBridge = useMemo<DjBridge>(
    () => ({
      live: liveMeasurement,
      recall: trackMemory.recall,
      audible: audioActive,
      duckGainRef,
      voiceGainRef,
      transitionRef,
      learner,
      atWork,
      stemsOpen,
      onAutoDjChange: setAutoDjOn,
      onMixBusyChange: setDjMixing,
    }),
    [liveMeasurement, trackMemory.recall, audioActive, duckGainRef, voiceGainRef, transitionRef, learner, atWork, stemsOpen],
  );
  // A run counts as activity even while its input is lost and nothing is
  // audible: a silent update restarting the app mid-run would end the night.
  const learnerActive =
    learner.state.kind === 'running' || learner.state.kind === 'paused' || learner.state.kind === 'ending';
  // The flag lives in localStorage, which React cannot watch, so it is
  // re-read whenever the run changes state.
  const [learnMuteFlag, setLearnMuteFlag] = useState(readLearnMuteFlag);
  useEffect(() => {
    setLearnMuteFlag(readLearnMuteFlag());
  }, [learner.state.kind]);
  // Unmute first, clear the flag second: the other order opens a window
  // where a crash leaves the app audible with nothing on disk saying so.
  const unmuteAfterLearning = useCallback(() => {
    setLearnMuted(false);
    writeLearnMuteFlag(false);
    setLearnMuteFlag(false);
  }, [setLearnMuted]);
  useEffect(() => {
    window.api.update.setActivity(audioActive || learnerActive);
  }, [audioActive, learnerActive]);

  // Reflect Live state in the window title so a glance at the macOS title bar
  // (or Cmd+Tab preview) tells the user whether audio is currently being
  // processed through the EQ chain. Restores on unmount.
  useEffect(() => {
    const base = 'Electron';
    document.title = playthrough && hasSource ? `${base} — Live` : base;
    return () => {
      document.title = base;
    };
  }, [playthrough, hasSource]);

  // Wire macOS App menu → Settings… (and Cmd+,) to open the Settings drawer.
  // Subscribes once on mount; the preload returns an unsubscribe for cleanup.
  useEffect(() => {
    return window.api.appEvents.onPreferences(() => setPanelOpen(true));
  }, []);

  // When Live toggles while we're already capturing system audio, re-acquire
  // the stream with the matching loopback mode. Live ON → `loopbackWithMute`
  // (system muted at speakers, our app plays processed). Live OFF → `loopback`
  // (system plays normally, we just visualize).
  const prevPlaythroughRef = useRef(playthrough);
  useEffect(() => {
    const prev = prevPlaythroughRef.current;
    prevPlaythroughRef.current = playthrough;
    if (audioSource.mode === 'system' && prev !== playthrough) {
      void audioSource.useSystemAudio(playthrough);
    }
  }, [playthrough, audioSource.mode, audioSource.useSystemAudio]);

  // Stable wrapper so memo'd AudioSourceSelector doesn't re-render on every
  // App tick. The inline `() => audioSource.useSystemAudio(playthrough)` was
  // a fresh function each render.
  const handleUseSystemAudio = useCallback((): void => {
    void audioSource.useSystemAudio(playthrough);
  }, [audioSource.useSystemAudio, playthrough]);

  const needsOnboarding = !library.clientId || !library.authed;
  // Memoized because ChromeBar is: stemsButtonState returns a new object on
  // every call, and AppContent renders on every 1.5 s playback poll, so the
  // bar re-rendered with it whether Stems was open or not.
  const stemsButton = useMemo(
    () =>
      stemsButtonState({
        supported: window.api.stems.supported,
        hasInput: hasSource,
        live: playthrough,
        learnerActive,
        autoDjOn,
        mixing: djMixing,
      }),
    [window.api.stems.supported, hasSource, playthrough, learnerActive, autoDjOn, djMixing],
  );

  // ── Spaces ──
  // Only Listen or DJ is stored. Stems is open exactly while the Stems machine
  // is, and the machine closes itself when separation can't keep up or the
  // model fails to load: a stored copy would go on saying Stems over a screen
  // that has already gone. DJ needs a Spotify session, so signed out it reads
  // as Listen.
  const [baseSpace, setBaseSpace] = useState<'listen' | 'dj'>('listen');
  const space = useMemo<Space>(
    () =>
      stemsOpen
        ? { kind: 'stems' }
        : baseSpace === 'dj' && library.authed
          ? { kind: 'dj' }
          : { kind: 'listen' },
    [stemsOpen, baseSpace, library.authed],
  );
  const openStems = stemsSession.open;
  const closeStems = stemsSession.close;
  const enterSpace = useCallback(
    (id: SpaceId): void => {
      if (id === 'dj' && !library.authed) return;
      if (id === 'stems') {
        setBaseSpace('listen');
        openStems();
        return;
      }
      if (stemsOpen) closeStems();
      setBaseSpace(id);
    },
    [library.authed, stemsOpen, openStems, closeStems],
  );
  // Forgotten on sign-out rather than only masked, so signing back in lands
  // on Listen and not on a DJ screen nobody asked for.
  useEffect(() => {
    if (!library.authed) setBaseSpace('listen');
  }, [library.authed]);
  // Hiding a tool in Settings says you don't use it. Hiding the one you are
  // in (the gear stays live in every space) leaves it, rather than keeping a
  // screen up that no card names any more.
  useEffect(() => {
    if (space.kind !== 'listen' && settings.hiddenSpaces.includes(space.kind)) enterSpace('listen');
  }, [space.kind, settings.hiddenSpaces, enterSpace]);
  // Where the DJ screen is drawn: the `.dj-space` element, rendered only while
  // DJ is the space, so null everywhere else. State rather than a ref because
  // its owner portals into it and has to re-render when it comes and goes.
  const [djHost, setDjHost] = useState<HTMLElement | null>(null);
  // The DJ screen's Now playing deck carries the player's controls, so the
  // bar under it would be a second copy of them.
  const showPlayerBar = library.authed && space.kind !== 'dj';

  // ── Tools launcher and routing pill ──
  const [launcher, setLauncher] = useState<Launcher>(LAUNCHER_CLOSED);
  const [routingOpen, setRoutingOpen] = useState(false);
  // The two popovers close each other: they hang from the same bar, and the
  // second would open over the first.
  const handleLauncherChange = useCallback((open: boolean, focusSearch = false): void => {
    setLauncher(open ? { kind: 'open', focusSearch, focusTool: null } : LAUNCHER_CLOSED);
    if (open) setRoutingOpen(false);
  }, []);
  const handleRoutingChange = useCallback((open: boolean): void => {
    setRoutingOpen(open);
    if (open) setLauncher(LAUNCHER_CLOSED);
  }, []);
  const cards = useMemo(
    () =>
      toolCards({
        space: space.kind,
        signedIn: library.authed,
        stems: stemsButton.kind === 'enabled' ? { kind: 'ready' } : stemsButton,
        autoDjOn,
        hidden: settings.hiddenSpaces,
      }),
    [space.kind, library.authed, stemsButton, autoDjOn, settings.hiddenSpaces],
  );
  const handlePickTool = useCallback(
    (id: ToolId): void => {
      if (id !== 'visuals') {
        enterSpace(id);
        return;
      }
      // Visuals only draws over Listen's screen, so from DJ it goes home
      // first. Its card is disabled in Stems.
      enterSpace('listen');
      update('immersive', true);
    },
    [enterSpace, update],
  );
  const handlePickSetting = useCallback((entry: SettingEntry): void => {
    setLauncher(LAUNCHER_CLOSED);
    setSettingsCategory(entry.category);
    setSettingsHighlight(entry.id);
    setPanelOpen(true);
  }, []);
  /** The visualizer strip above the player bar. One value drives both the
   *  render and `data-viz-strip`, because the Spotify overlay is positioned
   *  to clear the strip and has to know when it isn't there. */
  const showVizStrip = !!analyser && !needsOnboarding;

  // Drive the whole app's accent color off the effective palette — either a
  // synthesized one extracted from the current album art (when "Auto-tint
  // from album art" is on AND a Spotify track is playing) or the user's
  // chosen static palette from Settings. Every component that highlights
  // with green uses var(--accent), so switching either source re-themes the
  // whole UI.
  // Memoized so the root <div> doesn't get a new style object identity on
  // every parent render (which would force descendants to reconcile).
  // 'custom' is synthesized from the user's three stops rather than looked
  // up, so edits take effect without a palette-table entry per color combo.
  const basePalette = useMemo(
    () =>
      settings.palette === 'custom'
        ? buildCustomPalette(settings.customColors)
        : PALETTES[settings.palette],
    [settings.palette, settings.customColors],
  );
  // Below basePalette, which it needs: "no album tint" is one end of the
  // hook's cross-fade, and that end is the user's own palette.
  const albumPalette = useAlbumPalette(
    albumImageUrl,
    settings.autoTintFromAlbumArt,
    basePalette,
  );
  const effectivePalette = albumPalette ?? basePalette;
  const heardItem = heard.playback?.item ?? null;
  useStageFeed({
    visualAnalyserL,
    visualAnalyserR,
    onsetTapRef,
    aiStatusRef,
    track: heard.playback
      ? {
          id: heardItem?.id ?? null,
          title: heardItem?.name ?? '',
          artist: heardItem?.artists.map((a) => a.name).join(', ') ?? '',
          isPlaying: heard.playback.is_playing,
          positionMs: heard.playback.progress_ms,
          durationMs: heardItem?.duration_ms ?? 0,
        }
      : null,
    albumPalette,
  });
  const { accent, themeStyle } = useMemo(() => {
    const accentColor = effectivePalette.glowColor;
    const accentBright = effectivePalette.stops[0]?.color ?? accentColor;
    const style: CSSProperties = {
      ['--accent' as string]: accentColor,
      ['--accent-bright' as string]: accentBright,
      ['--accent-bg' as string]: effectivePalette.ambient,
      ['--accent-border' as string]: hexToRgba(accentColor, 0.5),
      ['--accent-soft-bg' as string]: hexToRgba(accentColor, 0.15),
      ['--accent-glow' as string]: hexToRgba(accentColor, 0.4),
      // Same colour as --accent-bright on every palette that is legible on
      // the lyrics pane, which is all of the built-in ones. It differs only
      // for the album-derived accents that are not: a sleeve of dark browns
      // or deep greens hands back a stop[0] at around 3:1, which put the one
      // line you are meant to be reading below the inactive lines either side
      // of it. Separate var rather than lifting --accent-bright itself —
      // that one is a background, a border and a gradient stop in forty other
      // rules, and a contrast floor is only meaningful for text.
      ['--lyric-accent' as string]: readableLyricAccent(accentBright),
    };
    return { accent: accentColor, themeStyle: style };
  }, [effectivePalette]);

  // ── Keys ──
  // ⌘K, ⌘1–n and Esc, in one window listener. It reads what it acts on from a
  // ref, so it is registered once rather than torn down and re-added on every
  // state change it depends on.
  const keys = {
    launcherOpen: launcher.kind === 'open',
    routingOpen,
    settingsOpen: panelOpen,
    immersive: settings.immersive,
    space: space.kind,
    cards,
    enterSpace,
    pickTool: handlePickTool,
    update,
  };
  const keysRef = useRef(keys);
  keysRef.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented || isTextEntry(e.target)) return;
        // One Esc closes one layer, and a layer that took the key says so with
        // preventDefault. The launcher and the pill also stop it in React, so
        // their Esc never reaches this. A track menu, the library panel and
        // the effects popover mark it from window listeners of their own,
        // added when they open and so called after this one: deciding now
        // would miss their mark and close a second layer with the same press.
        // So decide once the event has finished dispatching.
        window.setTimeout(() => {
          if (e.defaultPrevented) return;
          const k = keysRef.current;
          switch (escTarget(k)) {
            case 'launcher':
              setLauncher(LAUNCHER_CLOSED);
              break;
            case 'routing':
              setRoutingOpen(false);
              break;
            case 'settings':
              setPanelOpen(false);
              break;
            case 'visuals':
              k.update('immersive', false);
              break;
            case 'space':
              k.enterSpace('listen');
              break;
            case 'none':
              break;
          }
        }, 0);
        return;
      }

      // ⌘ alone. ⌘⇧ and ⌥⌘ combinations belong to other handlers (⌘⇧P is
      // the perf overlay), and Ctrl is not ⌘ here: Ctrl+K deletes to the end
      // of the line in a Mac text field. These do work from inside a text
      // field, though: no text means anything by ⌘K or ⌘1.
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const k = keysRef.current;
      // The top bar is hidden in visuals-only. A launcher opened there would
      // be invisible and still take the next Esc.
      if (k.immersive) return;

      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (k.launcherOpen) {
          setLauncher(LAUNCHER_CLOSED);
        } else {
          setLauncher({ kind: 'open', focusSearch: true, focusTool: null });
          setRoutingOpen(false);
        }
        return;
      }

      // By physical key: a layout that puts the digits on the shifted row
      // (AZERTY) reports e.key '&' for ⌘1.
      const digit = /^Digit([1-9])$/.exec(e.code);
      const card = digit ? cardForShortcut(k.cards, Number(digit[1])) : null;
      if (!card) return;
      e.preventDefault();
      setRoutingOpen(false);
      if (card.availability.kind === 'ready') {
        setLauncher(LAUNCHER_CLOSED);
        k.pickTool(card.id);
      } else {
        // Picking it would do nothing, and silently. Show the card instead,
        // focused, so its reason can be read.
        setLauncher({ kind: 'open', focusSearch: false, focusTool: card.id });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* Whether the pointer has sat still over the visuals long enough to hide.
   * VisualizerBanner owns when this flips — it owns the pointer events — but
   * the flag lives up here because it hides two things that are siblings of
   * the banner rather than children: the pointer over the visuals, and the
   * immersive Settings/Exit chips. See .app[data-cursor-idle] in App.css. */
  const [cursorIdle, setCursorIdle] = useState(false);

  const handleTogglePanel = useCallback((): void => {
    setPanelOpen((v) => !v);
  }, []);
  // Tune and the immersive Settings chip both land on Visuals with nothing
  // highlighted: they are about the picture, not a searched-for row.
  const handleTuneVisuals = useCallback((): void => {
    setSettingsCategory('visuals');
    setPanelOpen(true);
  }, []);
  const handleExpandVisuals = useCallback((): void => {
    handlePickTool('visuals');
  }, [handlePickTool]);
  const handleTogglePlaythrough = useCallback((): void => {
    setPlaythrough((v) => !v);
  }, []);

  /* The wordmark's one-click bypass.
   *
   * Only meaningful if something is coming out: the Mac's output is pointed
   * at BlackHole so we can capture it, so an app that is not playing is not
   * "unprocessed", it is silent. Engaging therefore turns Live on when it is
   * off, and leaving puts it back -- but only if we are the ones who turned
   * it on and it is still on. Toggling Live by hand while bypassed is the
   * newer decision and wins, the same way a moved volume slider drops a
   * stale pin. */
  const liveForcedRef = useRef(false);
  useEffect(() => {
    if (!playthrough) liveForcedRef.current = false;
  }, [playthrough]);

  const handleToggleRawBypass = useCallback((): void => {
    if (effects.state.abBypass) {
      if (liveForcedRef.current) setPlaythrough(false);
      liveForcedRef.current = false;
    } else if (!playthrough) {
      liveForcedRef.current = true;
      setPlaythrough(true);
    }
    effects.toggleAbBypass();
  }, [effects, playthrough]);

  // Collapse the right column so the visualizer + EQ get the whole width.
  // Lives on `.app` rather than `.workspace` because HoverOverlayPanel is
  // fixed-positioned and has to stop short of the right column — it reads
  // the same --right-col-w, and a class further down wouldn't reach it.
  //
  // Persisted, like playthrough above: this is a layout choice about how you
  // want the app to look, and it survived neither a relaunch nor one of dev
  // mode's reloads.
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(
    () => localStorage.getItem(RIGHT_COLLAPSED_KEY) === 'true',
  );
  const toggleRightCollapsed = useCallback((): void => {
    setRightCollapsed((v) => !v);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(RIGHT_COLLAPSED_KEY, String(rightCollapsed));
    } catch (err) {
      // Same as playthrough above: the column is already collapsed or not,
      // and only the next launch forgets which.
      console.error('App: right-column persist failed', err);
    }
  }, [rightCollapsed]);

  return (
    <HeardPlaybackContext.Provider value={heard}>
    <FrameBudgetContext.Provider value={frameBudget}>
    <div
      className="app"
      data-immersive={settings.immersive ? 'true' : 'false'}
      data-stems={stemsOpen ? 'true' : 'false'}
      data-space={space.kind}
      data-right-collapsed={rightCollapsed ? 'true' : 'false'}
      data-viz-strip={showVizStrip ? 'true' : 'false'}
      data-cursor-idle={cursorIdle ? 'true' : 'false'}
      data-visuals={!isActive ? 'paused' : reducedInBackground ? 'reduced' : 'full'}
      style={themeStyle}
    >
      <AlbumBackdrop url={settings.albumArtBackdrop ? albumImageUrl : null} />
      <UpdateBanner />
      <LearnMutedBanner visible={learnMuteFlag && !learnerActive} onUnmute={unmuteAfterLearning} />
      <LearnPausedBanner learner={learner} />
      <UpdatedNotice />
      <UpdateDialog />
      <ChromeBar
        sourceMode={audioSource.mode}
        sourceDeviceId={audioSource.deviceId}
        sourceBusy={audioSource.busy}
        sourceError={audioSource.error}
        onUseSystemAudio={handleUseSystemAudio}
        onUseDevice={audioSource.useDevice}
        onDisconnect={audioSource.disconnect}
        outputDeviceId={audioOutput.outputDeviceId}
        onSelectOutput={audioOutput.setOutputDevice}
        sinkVolume={sinkVolume}
        rawBypass={effects.state.abBypass}
        onToggleRawBypass={handleToggleRawBypass}
        panelOpen={panelOpen}
        onTogglePanel={handleTogglePanel}
        launcherOpen={launcher.kind === 'open'}
        launcherFocusSearch={launcher.kind === 'open' && launcher.focusSearch}
        launcherFocusTool={launcher.kind === 'open' ? launcher.focusTool : null}
        onLauncherChange={handleLauncherChange}
        cards={cards}
        // Auto DJ keeps running when you leave its screen; the dot is what
        // keeps it from running unseen.
        toolsDot={autoDjOn && space.kind !== 'dj'}
        onPickTool={handlePickTool}
        onPickSetting={handlePickSetting}
        routingOpen={routingOpen}
        onRoutingChange={handleRoutingChange}
        stemsInert={stemsOpen}
      />

      <main className={`main-area ${showPlayerBar ? 'has-player-bar' : ''}`}>
        {needsOnboarding ? (
          <SpotifyOnboarding
            clientId={library.clientId}
            authed={library.authed}
            authing={library.authing}
            authError={library.authError}
            saveClientId={library.saveClientId}
            resetClientId={library.resetClientId}
            connect={library.connect}
          />
        ) : (
          <div className="workspace">
            {/* The last major pane without a boundary. It hosts useAiEnhancer
                and EqResponseCurve behind 24 props, and a throw in any of them
                reached the root boundary — whose only recovery is a full
                reload, taking the audio graph, the Spotify poll state and the
                scroll position with it. That is exactly what SectionBoundary
                exists to avoid. */}
            <SectionBoundary label="EQ panel">
            <EqSection
              onMeasurement={setLiveMeasurement}
              trackMemory={trackMemory}
              loudnessTapRef={loudnessTapRef}
              onsetTapRef={onsetTapRef}
              measureGateRef={measureGateRef}
              learnLufsRef={learnLufsRef}
              measuringTrackIdOverride={learner.measuring ? learner.measuring.trackId : undefined}
              eq={eq}
              enhancer={enhancer}
              effects={effects}
              preEqAnalyserL={preEqAnalyserL}
              preEqAnalyserR={preEqAnalyserR}
              chromaAnalyser={chromaAnalyser}
              analyser={analyser}
              analyserL={analyserL}
              analyserR={analyserR}
              limiter={limiter}
              aiDeltaRef={aiDeltaRef}
              aiEffectsRef={aiEffectsRef}
              aiStatusRef={aiStatusRef}
              baselineRef={baselineRef}
              // Visual only (curve halo, activity bars, meters); AI Enhance
              // does not read it, so the sound is the same either way.
              active={isActive && !reducedInBackground && space.kind === 'listen'}
              playthrough={playthrough}
              togglePlaythrough={handleTogglePlaythrough}
              hasSource={hasSource}
              accent={accent}
              paletteId={settings.palette}
              paletteOverride={albumPalette}
            />
            </SectionBoundary>

            <SectionBoundary label="Spotify panel">
              <SpotifySection
                dj={djBridge}
                djHost={djHost}
                active={isActive}
                showLyrics={settings.showLyrics}
                collapsed={rightCollapsed}
                onToggleCollapsed={toggleRightCollapsed}
              />
            </SectionBoundary>
          </div>
        )}
      </main>

      {/* Before the strip in the column: the DJ screen fills the main area's
          place and the visualizer strip stays below it. */}
      {space.kind === 'dj' && <div className="dj-space" ref={setDjHost} />}

      {showVizStrip && (
        <SectionBoundary label="visualizer">
        <VisualizerBanner
          analyser={analyser}
          analyserL={visualAnalyserL}
          analyserR={visualAnalyserR}
          settings={resolved}
          active={isActive && !stemsOpen}
          paletteOverride={albumPalette}
          quality={visualizerKnobs}
          onCursorIdleChange={setCursorIdle}
          onTune={handleTuneVisuals}
          onExpand={handleExpandVisuals}
        />
        </SectionBoundary>
      )}

      {stemsOpen && (
        <SectionBoundary label="Stems screen">
          <StemsScreen
            session={stemsSession}
            active={isActive}
            lyricsShown={settings.showLyrics}
          />
        </SectionBoundary>
      )}

      {showPlayerBar && (
        <SectionBoundary label="player bar">
          <NowPlayingBar />
        </SectionBoundary>
      )}

      <SettingsPanel
        trackMemory={trackMemory}
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        category={settingsCategory}
        onCategory={setSettingsCategory}
        highlight={settingsHighlight}
        autoDjOn={autoDjOn}
        learnerActive={learnerActive}
        settings={resolved}
        resolveFor={resolveFor}
        activeStage={activeStage}
        update={update}
        updateVisual={updateVisual}
        resetActiveProfile={resetActiveProfile}
        reset={reset}
        quality={quality}
        spotifyAuthed={library.authed}
        onReconnectSpotify={library.connect}
        onSignOutSpotify={library.signOut}
        paletteOverride={albumPalette}
      />

      {(settings.immersive || stemsOpen) && settings.showLyrics && (
        <ImmersiveLyrics
          active={isActive}
          kinetic={settings.kineticLyrics}
          loudnessTapRef={loudnessTapRef}
          stemEnvelopes={stemsOpen ? stemsSession.envelopes : null}
        />
      )}

      {settings.immersive && (
        <div className="immersive-controls">
          <button
            className="immersive-chip"
            onClick={() => (panelOpen ? handleTogglePanel() : handleTuneVisuals())}
            aria-pressed={panelOpen}
            title="Visual settings"
          >
            Settings
          </button>
          <button
            className="immersive-chip"
            onClick={() => update('immersive', false)}
            title="Exit visuals-only mode (Esc)"
          >
            Exit visuals
          </button>
        </div>
      )}

      <TrayBridge />
      <NotchBridge albumPalette={albumPalette} />

      <PerfOverlay />
    </div>
    </FrameBudgetContext.Provider>
    </HeardPlaybackContext.Provider>
  );
}


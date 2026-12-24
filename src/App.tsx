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
import {
  STEMS_CLOSED,
  isStemsOpen,
  stemsButtonState,
  stemsDelayMs,
  stemsEngineDelayS,
  stemsReducer,
} from './audio/stemsMachine';
import { StemsScreen } from './components/StemsScreen';
import { HeardPlaybackContext, useHeardPlaybackState, useHeardValue } from './state/useHeardPlayback';
import { useStemsSession } from './state/useStemsSession';
import { useAudioOutput } from './audio/useAudioOutput';
import { useAudioSource } from './audio/useAudioSource';
import { useCaptureStall } from './audio/useCaptureStall';
import { useSinkVolumePin } from './audio/useSinkVolumePin';
import { useCaptureCompensation } from './audio/useCaptureCompensation';
import { useAutoSelectDevices } from './audio/useAutoSelectDevices';
import { useVisibility } from './hooks/useVisibility';
import { useWindowPresence } from './hooks/useWindowPresence';
import { useChromePeek } from './hooks/useChromePeek';
import { BACKGROUND_FRAME_CAP_HZ, FrameBudgetContext } from './hooks/frameBudget';
import { PerfOverlay, useRenderCount } from './perf';
import { resolveSystemCapture, useSettings } from './state/settings';
import { useQuality } from './state/quality';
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
  const [playthrough, setPlaythrough] = useState<boolean>(
    () => localStorage.getItem(PLAYTHROUGH_KEY) === 'true',
  );
  const { settings, resolved, update, updateVisual, reset, resetActiveProfile } =
    useSettings();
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
  // back for the visuals and the measurements only. See the hook.
  const captureCompensationDb = useCaptureCompensation(
    audioSource.mode,
    audioSource.deviceId,
    !!audioSource.stream,
  );
  // The same, for what is being heard. The Stems visuals and the lyric line's
  // vocal onsets read stems captured D ago, under the slider as it was then.
  // Given the live value, every volume move rescaled them D before it was
  // heard: from 100% to 50% put 32 dB on stems captured at full level, and
  // they read that far high until the change arrived. The engine keeps the
  // live value and delays its own taps in scheduleCompensation. With Stems
  // closed D is 0 and this is the live value.
  const heardCompensationDb = useHeardValue(captureCompensationDb, stemsDelayMs(stems));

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
   * What the overlay's DJ view needs, gathered in one object.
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
  // The DJ view filling the window. Owned here rather than in SpotifySection
  // because it takes the app's own chrome away: the top bar tucks out of
  // sight until the pointer reaches for it, and the player bar's controls
  // move into the DJ view, so the bar itself goes.
  const [djStage, setDjStage] = useState(false);
  const chromePeek = useChromePeek(djStage);
  const showPlayerBar = library.authed && !djStage;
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
  // The DJ stage hides the top bar this button lives in, and would sit under
  // the Stems screen, so it is left first.
  const handleOpenStems = useCallback((): void => {
    setDjStage(false);
    stemsSession.open();
  }, [stemsSession.open]);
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

  // Esc leaves visuals-only mode or the Stems screen. Registered only while
  // one is up so we don't add a global key listener for a mode that is
  // usually off, and so Esc keeps its normal meaning (closing the settings
  // panel) otherwise.
  const closeStems = stemsSession.close;
  useEffect(() => {
    if (!settings.immersive && !stemsOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // One Esc should undo one thing. With the drawer open, Esc closes it
      // and stays put; then Stems exits; then visuals-only mode.
      if (panelOpen) setPanelOpen(false);
      else if (stemsOpen) closeStems();
      else update('immersive', false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings.immersive, stemsOpen, panelOpen, update, closeStems]);

  /* Whether the pointer has sat still over the visuals long enough to hide.
   * VisualizerBanner owns when this flips — it owns the pointer events — but
   * the flag lives up here because it hides two things that are siblings of
   * the banner rather than children: the pointer over the visuals, and the
   * immersive Settings/Exit chips. See .app[data-cursor-idle] in App.css. */
  const [cursorIdle, setCursorIdle] = useState(false);

  const handleEnterImmersive = useCallback((): void => {
    update('immersive', true);
  }, [update]);
  const handleTogglePanel = useCallback((): void => {
    setPanelOpen((v) => !v);
  }, []);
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
      data-right-collapsed={rightCollapsed ? 'true' : 'false'}
      data-viz-strip={showVizStrip ? 'true' : 'false'}
      data-dj-stage={djStage ? 'true' : 'false'}
      data-chrome-peek={chromePeek ? 'true' : 'false'}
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
        onEnterImmersive={handleEnterImmersive}
        stems={stemsButton}
        onOpenStems={handleOpenStems}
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
              active={isActive && !reducedInBackground && !stemsOpen}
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
                djStage={djStage}
                onDjStage={setDjStage}
                active={isActive}
                showLyrics={settings.showLyrics}
                collapsed={rightCollapsed}
                onToggleCollapsed={toggleRightCollapsed}
              />
            </SectionBoundary>
          </div>
        )}
      </main>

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
        />
        </SectionBoundary>
      )}

      {stemsOpen && (
        <SectionBoundary label="Stems screen">
          <StemsScreen
            session={stemsSession}
            active={isActive}
            panelOpen={panelOpen}
            onTogglePanel={handleTogglePanel}
            captureCompensationDb={heardCompensationDb}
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
        settings={resolved}
        update={update}
        updateVisual={updateVisual}
        resetActiveProfile={resetActiveProfile}
        reset={reset}
        quality={quality}
        spotifyAuthed={library.authed}
        onReconnectSpotify={library.connect}
        onSignOutSpotify={library.signOut}
      />

      {(settings.immersive || stemsOpen) && settings.showLyrics && (
        <ImmersiveLyrics
          active={isActive}
          kinetic={settings.kineticLyrics}
          loudnessTapRef={loudnessTapRef}
          stemEnvelopes={stemsOpen ? stemsSession.envelopes : null}
          vocalOffsetDb={heardCompensationDb}
        />
      )}

      {settings.immersive && (
        <div className="immersive-controls">
          <button
            className="immersive-chip"
            onClick={handleTogglePanel}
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


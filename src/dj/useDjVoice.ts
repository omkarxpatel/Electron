/**
 * Speaking the commentary over the music, and getting out of the way again.
 *
 * The speech arrives from main as a WAV buffer rather than being spoken
 * aloud there — `electron/speech.ts` explains why at length, but the short
 * version is that anything played to the default output device in Live mode
 * goes into BlackHole, which is our own input. Playing it here instead means
 * it reaches the same output the music does, and no measurement tap ever
 * sees it.
 *
 * Ducking happens at `duckGain`, never at `masterGain`. masterGain is the
 * user's volume and a literal multiplier by design; moving it from underneath
 * them would make the label a lie.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** How far the music drops under the voice, in dB. Enough to hear a sentence
 *  over a chorus without the track feeling like it stopped. */
const DUCK_DB = -11;

/** Ramp times. Down fast enough that the first word is not buried, up slowly
 *  enough that the music swells back rather than snapping. */
const DUCK_IN_S = 0.18;
const DUCK_OUT_S = 0.55;

/** Held after the last word before the music comes back, so the recovery is
 *  not racing the tail of the sentence. */
const HOLD_S = 0.15;

export type VoiceState =
  | { kind: 'idle' }
  | { kind: 'rendering' }
  /** Rendered and waiting for its moment — Auto DJ's line at a changeover. */
  | { kind: 'scheduled' }
  | { kind: 'speaking' }
  /** Nothing to speak through: the app is not the thing making the sound, so
   *  the caller should show the sentence instead. */
  | { kind: 'unavailable'; reason: string };

/** A sentence rendered to audio, not yet spoken. */
export interface PreparedSpeech {
  text: string;
  buffer: AudioBuffer;
  durationMs: number;
}

export interface DjVoice {
  state: VoiceState;
  /** Render and speak. Resolves true if it was actually spoken. */
  say: (text: string) => Promise<boolean>;
  /** Render only. Null when there is nowhere to speak or rendering failed. */
  prepare: (text: string) => Promise<PreparedSpeech | null>;
  /** Speak a rendered sentence now, or at an AudioContext time. */
  play: (speech: PreparedSpeech, opts?: { at?: number; duckDb?: number }) => boolean;
  stop: () => void;
}

/**
 * @param enabled whether the user wants commentary spoken at all.
 * @param audible whether the app is currently the thing making the sound. If
 *   the user is listening to Spotify directly rather than through the app's
 *   output there is nothing to duck and nowhere to put the voice, so this
 *   degrades to text rather than talking to an output nobody is listening to.
 */
export function useDjVoice(options: {
  enabled: boolean;
  audible: boolean;
  duckGainRef: { current: GainNode | null };
  voiceGainRef: { current: GainNode | null };
}): DjVoice {
  const { enabled, audible, duckGainRef, voiceGainRef } = options;
  const [state, setState] = useState<VoiceState>({ kind: 'idle' });
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  /** Bumped on every new request so a slow render that lands after the user
   *  has moved on is discarded rather than spoken over the next track. */
  const generationRef = useRef(0);

  const release = useCallback(
    (duck: GainNode | null) => {
      if (!duck) return;
      const ctx = duck.context;
      const at = ctx.currentTime + HOLD_S;
      duck.gain.cancelScheduledValues(ctx.currentTime);
      duck.gain.setValueAtTime(duck.gain.value, ctx.currentTime);
      duck.gain.setTargetAtTime(1, at, DUCK_OUT_S / 3);
    },
    [],
  );

  const stop = useCallback(() => {
    generationRef.current++;
    const source = sourceRef.current;
    sourceRef.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already finished; stop() on a stopped source throws.
      }
      source.disconnect();
    }
    release(duckGainRef.current);
    setState({ kind: 'idle' });
  }, [duckGainRef, release]);

  // A teardown mid-sentence would otherwise leave the music ducked forever.
  useEffect(() => stop, [stop]);

  /** Why there is nowhere to speak, or null if there is. */
  const unavailableReason = useCallback((): string | null => {
    if (!enabled) return 'Commentary is off';
    // The distinction matters to the user: one is fixable by turning
    // playthrough on, the other means Live mode is not running at all.
    if (!audible) return "You're listening to Spotify directly, so there's nothing to talk over";
    if (!voiceGainRef.current || !duckGainRef.current) return 'Audio engine is not running';
    return null;
  }, [enabled, audible, voiceGainRef, duckGainRef]);

  /**
   * Render a sentence without speaking it. Auto DJ renders its line when the
   * pick is queued, half a minute out, because the line has to finish before
   * the switch and only the rendered audio knows how long it is.
   */
  const prepare = useCallback(
    async (text: string): Promise<PreparedSpeech | null> => {
      const reason = unavailableReason();
      if (reason) {
        setState({ kind: 'unavailable', reason });
        return null;
      }
      let result: { ok: boolean; wav?: Uint8Array; reason?: string };
      try {
        result = (await window.api.speech.render(text)) as typeof result;
      } catch (err) {
        console.error('speech.render failed:', err);
        setState({ kind: 'unavailable', reason: 'Could not render speech' });
        return null;
      }
      if (!result.ok || !result.wav) {
        setState({ kind: 'unavailable', reason: result.reason ?? 'Could not render speech' });
        return null;
      }
      const voice = voiceGainRef.current;
      if (!voice) return null;
      try {
        // A copy, because decodeAudioData detaches the ArrayBuffer it is
        // given and this one came across IPC.
        const bytes = new Uint8Array(result.wav);
        const buffer = await voice.context.decodeAudioData(bytes.buffer as ArrayBuffer);
        return { text, buffer, durationMs: buffer.duration * 1000 };
      } catch (err) {
        console.error('decoding speech failed:', err);
        setState({ kind: 'unavailable', reason: 'Could not decode speech' });
        return null;
      }
    },
    [unavailableReason, voiceGainRef],
  );

  /**
   * Speak something already rendered, now or at `at` (AudioContext seconds).
   * The duck lands as the first word does, not before: ducked early, the
   * outgoing song would sit turned down for no reason.
   */
  const play = useCallback(
    (speech: PreparedSpeech, opts?: { at?: number; duckDb?: number }): boolean => {
      const voice = voiceGainRef.current;
      const duck = duckGainRef.current;
      const reason = unavailableReason();
      if (reason || !voice || !duck) {
        setState({ kind: 'unavailable', reason: reason ?? 'Audio engine is not running' });
        return false;
      }
      stop();
      const generation = generationRef.current;
      const ctx = voice.context;
      const now = ctx.currentTime;
      const at = Math.max(now, opts?.at ?? now);
      const target = Math.pow(10, (opts?.duckDb ?? DUCK_DB) / 20);

      const source = ctx.createBufferSource();
      source.buffer = speech.buffer;
      source.connect(voice);
      sourceRef.current = source;

      duck.gain.cancelScheduledValues(now);
      duck.gain.setValueAtTime(duck.gain.value, now);
      duck.gain.setValueAtTime(duck.gain.value, Math.max(now, at - DUCK_IN_S));
      duck.gain.linearRampToValueAtTime(target, Math.max(now + 0.01, at));

      source.onended = () => {
        if (generation !== generationRef.current) return;
        sourceRef.current = null;
        release(duck);
        setState({ kind: 'idle' });
      };
      source.start(at);
      const waitMs = (at - now) * 1000;
      if (waitMs > 50) {
        setState({ kind: 'scheduled' });
        window.setTimeout(() => {
          if (generation === generationRef.current && sourceRef.current === source) setState({ kind: 'speaking' });
        }, waitMs);
      } else {
        setState({ kind: 'speaking' });
      }
      return true;
    },
    [voiceGainRef, duckGainRef, unavailableReason, stop, release],
  );

  const say = useCallback(
    async (text: string): Promise<boolean> => {
      stop();
      const generation = ++generationRef.current;
      setState({ kind: 'rendering' });
      const speech = await prepare(text);
      // A slow render that lands after the user has moved on is discarded
      // rather than spoken over the next track.
      if (!speech || generation !== generationRef.current) return false;
      return play(speech);
    },
    [stop, prepare, play],
  );

  return { state, say, prepare, play, stop };
}

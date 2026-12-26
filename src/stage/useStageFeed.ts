import { useEffect, useRef } from 'react';
import { onFeedPort } from './feedClient';
import { computeFeatures, createFeatureState } from './features';
import { estimateTempo } from '../audio/tempo';
import type { OnsetTap } from '../audio/onsetTap';
import type { AiEnhancerStatus } from '../audio/useAiEnhancer';
import type { Palette } from '../visualizers/palettes';
import type { FeedMessage } from './types';

// This file runs in the MAIN window and must import only pure modules. The
// scene (and with it three.js) lives behind the stage entry; one value import
// of it here would put the whole renderer into the main bundle.

// ── Constants ─────────
/**
 * A timer, not rAF: the page's rAF stops when the main window is minimized or
 * covered, and the show must keep going on the second display (spec D3).
 */
const FEED_INTERVAL_MS = 1000 / 60;
const TEMPO_INTERVAL_MS = 500;
/** What a bin reads when both channels are exactly silent (log10 of 0 is -Infinity). */
const SILENT_DB = -200;

export interface StageFeedTrack {
  id: string | null;
  title: string;
  artist: string;
  isPlaying: boolean;
}

export interface StageFeedInput {
  visualAnalyserL: AnalyserNode | null;
  visualAnalyserR: AnalyserNode | null;
  onsetTapRef: React.RefObject<OnsetTap | null>;
  aiStatusRef: React.RefObject<AiEnhancerStatus | null>;
  track: StageFeedTrack | null;
  albumPalette: Palette | null;
}

/**
 * Feeds the Stage window the music over the MessagePort main hands us. No
 * timer exists until a port arrives, so with no Stage open this costs nothing.
 */
export function useStageFeed(i: StageFeedInput): void {
  // The live inputs are read through a ref: the timer must not be torn down
  // every time the engine hands over a new analyser or a poll swaps `track`.
  const live = useRef(i);
  live.current = i;
  const send = useRef<{ post: (() => void) | null }>({ post: null });

  const trackId = i.track?.id ?? null;
  const title = i.track?.title ?? '';
  const artist = i.track?.artist ?? '';
  const isPlaying = i.track?.isPlaying ?? false;
  // Joined so a cross-fade through new Palette objects with the same colours posts nothing.
  const paletteKey = i.albumPalette ? i.albumPalette.stops.map((s) => s.color).join() : '';

  useEffect(() => {
    let port: MessagePort | null = null;
    let timer: number | null = null;
    let lastKey: string | null = null;
    const features = createFeatureState();
    let binsL = new Float32Array(0);
    let binsR = new Float32Array(0);
    let bpm: number | null = null;
    let bpmConfidence = 0;
    let lastTempoMs = -Infinity;

    const postTrack = (): void => {
      if (!port) return;
      const { track, albumPalette, aiStatusRef } = live.current;
      lastKey = aiStatusRef.current?.key?.camelot ?? null;
      const m: FeedMessage = {
        kind: 'track',
        id: track?.id ?? null,
        title: track?.title ?? '',
        artist: track?.artist ?? '',
        key: lastKey,
        palette: albumPalette ? albumPalette.stops.map((s) => s.color) : null,
        isPlaying: track?.isPlaying ?? false,
      };
      port.postMessage(m);
    };

    // Also where a change of AI key is noticed: it is a ref rewritten in place, so no render announces it.
    const tick = (): void => {
      if (!port) return;
      const { visualAnalyserL: aL, visualAnalyserR: aR, onsetTapRef, aiStatusRef } = live.current;
      if ((aiStatusRef.current?.key?.camelot ?? null) !== lastKey) postTrack();
      if (!aL || !aR) return;
      const n = aL.frequencyBinCount;
      if (binsL.length !== n) {
        binsL = new Float32Array(n);
        binsR = new Float32Array(n);
      }
      aL.getFloatFrequencyData(binsL);
      aR.getFloatFrequencyData(binsR);
      // Average the channels' POWER, not their dB: a hard-panned sound would
      // otherwise read 3 dB louder than it is, and a silent side would drag
      // the other to -Infinity.
      for (let k = 0; k < n; k++) {
        const p = (Math.pow(10, binsL[k] / 10) + Math.pow(10, binsR[k] / 10)) / 2;
        binsL[k] = p > 0 ? 10 * Math.log10(p) : SILENT_DB;
      }
      const nowMs = performance.now();
      if (nowMs - lastTempoMs >= TEMPO_INTERVAL_MS) {
        lastTempoMs = nowMs;
        const tap = onsetTapRef.current;
        const env = tap ? tap.envelope() : null;
        const est = tap && env ? estimateTempo(env, tap.envelopeHz) : null;
        bpm = est ? est.bpm : null;
        bpmConfidence = est ? est.confidence : 0;
      }
      const out = computeFeatures(features, binsL, aL.context.sampleRate, aL.fftSize, nowMs / 1000);
      const m: FeedMessage = { kind: 'audio', t: nowMs / 1000, features: out.features, spectrum: out.spectrum, bpm, bpmConfidence };
      port.postMessage(m);
    };

    // Unmount only detaches: feedClient holds the port for the next subscriber,
    // and StrictMode mounts, unmounts and mounts again, so closing it here
    // would hand the remount a dead port and leave the stage with no feed.
    const drop = (close: boolean): void => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      if (close) port?.close();
      port = null;
      send.current.post = null;
    };

    const offPort = onFeedPort((p) => {
      // A new port means the Stage window reloaded or reopened; the old one
      // goes nowhere and must not keep a timer posting into it.
      if (p === port) return;
      drop(true);
      port = p;
      send.current.post = postTrack;
      postTrack();
      timer = window.setInterval(tick, FEED_INTERVAL_MS);
    });
    const offClosed = window.api?.stage?.onClosed(() => drop(true));
    return () => {
      offPort();
      offClosed?.();
      drop(false);
    };
  }, []);

  // Posts on any change of track, palette or playing state; the key is caught by the timer.
  useEffect(() => {
    send.current.post?.();
  }, [trackId, title, artist, isPlaying, paletteKey]);
}

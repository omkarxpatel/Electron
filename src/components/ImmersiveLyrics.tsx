import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useHeardPlayback } from '../state/useHeardPlayback';
import { useLyrics } from '../lyrics/useLyrics';
import { findCurrentLineIndex, type LyricLine } from '../lyrics/parseLrc';
import {
  findVocalOnset,
  onVocalOnset,
  ONSET_REFRACTORY_S,
  startClock,
  timeLine,
  wordFill,
  wordPop,
  type LyricWord,
  type WordClock,
} from '../lyrics/wordTiming';
import { laneValue, type EnvelopeRing } from '../audio/stemEnvelopes';
import { ENVELOPE_INTERVAL_MS, STEM_ORDER } from '../audio/stemsTiming';
import type { LoudnessTap } from '../audio/loudnessTap';

/**
 * One line of synced lyrics, floated over the visualizer in immersive mode
 * and on the Stems screen.
 *
 * Deliberately minimal: no panel, no scrollback, no next-line preview. The
 * point of visuals-only mode is the visual, so this is an accent on it rather
 * than a second thing to read. Renders nothing at all unless time-synced
 * lyrics exist — plain unsynced text has no line to be "current", and dumping
 * a paragraph over the stage would defeat the purpose.
 *
 * Clock handling mirrors LyricsPane: Spotify's `progress_ms` only arrives on
 * the 1.5s poll, so it's used as an anchor and wall-clock time is added on top
 * to interpolate between polls. Without that, lines would step in 1.5s jumps.
 *
 * Kinetic (Settings → Display, since v1.6.3): the line lights word by word as
 * it is sung, the landing word pops, and the line grows with the music's
 * short-term loudness. How each word is timed is in src/lyrics/wordTiming.ts.
 * Everything per-frame goes straight onto the elements as CSS variables, so
 * React renders once per line, not once per frame.
 */

interface Props {
  /** Paused when the window is hidden. */
  active: boolean;
  kinetic: boolean;
  loudnessTapRef: { current: LoudnessTap | null };
  /** The Stems screen's per-stem levels while it is open, else null. Its
   *  vocal lane times the words to the singer. */
  stemEnvelopes: EnvelopeRing | null;
  /** The capture compensation in dB. The Stems player is fed ahead of it,
   *  so the vocal lane reads low by the Mac's volume slider. The value for
   *  what is heard: the lane's audio was captured D ago (useHeardValue). */
  vocalOffsetDb: number;
}

const VOCALS = STEM_ORDER.indexOf('vocals');
/** One line change needs nothing finer; it keeps the plain line off the
 *  frame budget the visualizer is using. */
const LINE_TICK_MS = 100;
/** The kinetic line moves every frame, but above 60 Hz nobody sees a word's
 *  fade any smoother. */
const KINETIC_TICK_MS = 15;
/** How much the line grows per LU the music is above its own running
 *  average. +6 LU, a drop over a verse, gives about 1.07. */
const LOUD_SCALE_PER_LU = 0.012;
const LOUD_SCALE_MIN = 0.94;
const LOUD_SCALE_MAX = 1.08;
/** Smoothing on that scale: short-term loudness is a 3 s window and steps
 *  every 100 ms, which reads as a twitch without it. */
const LOUD_SMOOTH_S = 0.35;
const LOUD_READ_MS = 100;
/** The running average the loudness is compared with. Not the meter's
 *  integratedLufs(): that walks every block since its last reset, which only
 *  AI Enhance ever calls, so read at 10 Hz it cost 4 ms a call three hours
 *  into a session and kept growing. */
const LOUD_BASELINE_S = 20;

interface Shown {
  id: number;
  /** Which line of the lyrics this is. */
  line: number;
  text: string;
  /** Null when not kinetic. */
  words: LyricWord[] | null;
}

function timedFor(lines: LyricLine[], idx: number) {
  const line = lines[idx];
  return line ? timeLine(line, lines[idx + 1]?.time ?? null) : null;
}

export function ImmersiveLyrics({ active, kinetic, loudnessTapRef, stemEnvelopes, vocalOffsetDb }: Props) {
  const { playback } = useHeardPlayback();
  const track = playback?.item ?? null;
  const lyrics = useLyrics(
    track?.name ?? null,
    track?.artists?.[0]?.name ?? null,
    track?.album?.name,
    track?.duration_ms,
  );

  const lines = lyrics.lines;

  const [idx, setIdx] = useState(-1);
  const idxRef = useRef(-1);

  // Anchor + wall clock, re-synced on every poll.
  const anchorMsRef = useRef(playback?.progress_ms ?? 0);
  const anchorAtRef = useRef(performance.now());
  const playingRef = useRef(!!playback?.is_playing);

  useEffect(() => {
    if (playback?.progress_ms != null) {
      anchorMsRef.current = playback.progress_ms;
      anchorAtRef.current = performance.now();
    }
    playingRef.current = !!playback?.is_playing;
  }, [playback?.progress_ms, playback?.is_playing]);

  // Read by the frame loop, which must not restart on every prop change.
  const envelopesRef = useRef(stemEnvelopes);
  envelopesRef.current = stemEnvelopes;
  const vocalOffsetDbRef = useRef(vocalOffsetDb);
  vocalOffsetDbRef.current = vocalOffsetDb;

  // The DOM the frame loop writes to. `wordsLineRef` says which line the
  // word elements currently belong to: the loop can move to a new line a
  // render before React has put its words on screen.
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wordElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const wordsLineRef = useRef(-1);

  useEffect(() => {
    if (!active || lines.length === 0) {
      setIdx(-1);
      idxRef.current = -1;
      return;
    }
    let raf = 0;
    let last = 0;
    let clock: WordClock | null = null;
    let clockIdx = -1;
    // Per line, so a re-anchor that steps the clock back a few tens of ms
    // never un-lights a word.
    let fills: number[] = [];
    let lastHead = -1;
    let lastCount = 0;
    // Kept across lines: a rise seen just before a line's stamp would
    // otherwise be taken again as the new line's first word.
    let lastOnset = -Infinity;
    let loud = 1;
    let loudTarget = 1;
    let loudBaseline = NaN;
    let lastLoudRead = 0;
    // Only what changed is written: every setProperty is a style recalc on
    // that element, and most words sit at 0 or 1 most of the time.
    const written = new WeakMap<HTMLElement, Map<string, string>>();
    const write = (el: HTMLElement, prop: string, value: string) => {
      let props = written.get(el);
      if (!props) written.set(el, (props = new Map()));
      if (props.get(prop) === value) return;
      props.set(prop, value);
      el.style.setProperty(prop, value);
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < (kinetic ? KINETIC_TICK_MS : LINE_TICK_MS)) return;
      const dt = (now - last) / 1000;
      last = now;
      const since = playingRef.current ? performance.now() - anchorAtRef.current : 0;
      const t = (anchorMsRef.current + since) / 1000;
      const next = findCurrentLineIndex(lines, t);
      if (next !== idxRef.current) {
        idxRef.current = next;
        setIdx(next);
      }
      if (!kinetic) return;

      if (next !== clockIdx) {
        clockIdx = next;
        const timed = timedFor(lines, next);
        clock = timed ? startClock(timed.starts, timed.end) : null;
        fills = [];
      }

      // ── The singer, when Stems has separated them ──
      const ring = envelopesRef.current;
      if (ring && ring.count > 0 && ring.head !== lastHead) {
        // Only the points that arrived since the last look, so one rise is
        // judged once. A ring that was cleared starts over.
        const fresh = lastHead < 0 || ring.count < lastCount
          ? ring.count
          : (ring.head - lastHead + ring.capacity) % ring.capacity;
        lastHead = ring.head;
        lastCount = ring.count;
        const age = findVocalOnset(
          (a) => laneValue(ring, VOCALS, a),
          ENVELOPE_INTERVAL_MS,
          fresh,
          vocalOffsetDbRef.current,
        );
        // A seek back puts the last onset in the future.
        if (lastOnset > t + 1) lastOnset = -Infinity;
        if (clock && age >= 0) {
          const at = t - (age * ENVELOPE_INTERVAL_MS) / 1000;
          if (at - lastOnset >= ONSET_REFRACTORY_S) {
            lastOnset = at;
            clock = onVocalOnset(clock, at);
          }
        }
      }

      // ── The line's size, from the music's loudness ──
      if (now - lastLoudRead >= LOUD_READ_MS) {
        lastLoudRead = now;
        const st = loudnessTapRef.current?.meter.shortTermLufs() ?? -Infinity;
        if (Number.isFinite(st)) {
          loudBaseline = Number.isFinite(loudBaseline)
            ? loudBaseline + (st - loudBaseline) * (1 - Math.exp(-(LOUD_READ_MS / 1000) / LOUD_BASELINE_S))
            : st;
          loudTarget = Math.min(
            LOUD_SCALE_MAX,
            Math.max(LOUD_SCALE_MIN, 1 + (st - loudBaseline) * LOUD_SCALE_PER_LU),
          );
        } else {
          loudTarget = 1;
        }
      }
      loud += (loudTarget - loud) * (1 - Math.exp(-Math.min(dt, 0.25) / LOUD_SMOOTH_S));
      if (containerRef.current) write(containerRef.current, '--kl-loud', loud.toFixed(3));

      // ── The words ──
      if (!clock || wordsLineRef.current !== clockIdx) return;
      const { starts, end } = clock;
      let landing = -1;
      for (let i = 0; i < starts.length; i++) if (starts[i] <= t) landing = i;
      const els = wordElsRef.current;
      for (let i = 0; i < starts.length; i++) {
        const el = els[i];
        if (!el) continue;
        const f = Math.max(fills[i] ?? 0, wordFill(starts, end, i, t));
        fills[i] = f;
        const p = i === landing ? wordPop(starts[i], t) : 0;
        write(el, '--f', f.toFixed(2));
        write(el, '--p', p < 0.01 ? '0' : p.toFixed(2));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, lines, kinetic, loudnessTapRef]);

  const text = idx >= 0 ? (lines[idx]?.text?.trim() ?? '') : '';
  const words = useMemo(
    () => (kinetic && idx >= 0 ? (timedFor(lines, idx)?.words ?? null) : null),
    [kinetic, lines, idx],
  );

  // A line has to outlive its own replacement to fade out. React swaps the
  // node the instant `idx` changes, so the outgoing text is parked here and
  // rendered alongside the incoming one until its animation finishes. Gaps
  // between lines go through the same path: `text` becomes '' and the old
  // line still gets to leave rather than blinking off.
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState<Shown | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    setShown((prev) => {
      // The same words again (a repeated chorus line) stay on screen; in
      // kinetic mode they light again from the start, because the frame loop
      // starts a fresh clock for the new line.
      if (prev?.text === text && (prev.words === null) === (words === null)) {
        return prev.words === words && prev.line === idx ? prev : { ...prev, line: idx, words };
      }
      if (prev) setLeaving(prev);
      return text ? { id: ++seqRef.current, line: idx, text, words } : null;
    });
  }, [text, words, idx]);

  useEffect(() => {
    // The word elements on screen are this line's from now on. Taken from
    // what was rendered, not from `idx`, which can run a render ahead.
    wordsLineRef.current = shown?.words ? shown.line : -1;
  }, [shown]);

  useEffect(() => {
    if (!leaving) return;
    // Must outlast the fade-out duration in CSS, or the node is pulled
    // mid-animation and the line snaps away instead of dissolving.
    const t = window.setTimeout(() => setLeaving(null), 460);
    return () => window.clearTimeout(t);
  }, [leaving]);

  if (!shown && !leaving) return null;

  const render = (line: Shown, isLeaving: boolean) => {
    if (!line.words) return line.text;
    return line.words.map((w, i) => (
      <Fragment key={i}>
        <span
          className="kl-word"
          ref={isLeaving ? undefined : (el) => { wordElsRef.current[i] = el; }}
        >
          {w.text}
        </span>
        {w.spaceAfter ? ' ' : null}
      </Fragment>
    ));
  };

  return (
    <div
      className="immersive-lyrics"
      data-kinetic={kinetic ? 'true' : undefined}
      ref={containerRef}
      aria-hidden
    >
      {leaving && (
        <span key={`out-${leaving.id}`} className="is-leaving">
          {render(leaving, true)}
        </span>
      )}
      {shown && <span key={shown.id}>{render(shown, false)}</span>}
    </div>
  );
}

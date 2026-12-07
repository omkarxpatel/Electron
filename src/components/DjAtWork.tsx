import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AiEffectTargets, AiEnhancerStatus } from '../audio/useAiEnhancer';
import { buildBandCoefs, logSpacedFrequencies, responseCurveDb } from '../audio/biquadResponse';
import { frequenciesFor, qFor, type EQState } from '../state/eq';
import type { EnhancerState } from '../state/enhancer';
import type { TransitionNodes } from '../dj/seam';
import { FILTER_REST_HZ, FILTER_SWEPT_HZ, SEAM_DUCK_DB, styleLabel, type TransitionStyle } from '../dj/transitions';
import { describeAiStatus } from './EqPanel';

/**
 * Where the DJ view reads what the AI is doing to the sound.
 *
 * All refs, built once in App. The values move up to ten times a second, and
 * lifting any of them into App's state would re-render the whole tree at that
 * rate — the reason App only lifts two numbers of the enhancer's status. This
 * card polls them itself and re-renders only itself.
 */
export interface AtWorkSources {
  statusRef: { current: AiEnhancerStatus | null };
  deltaRef: { current: number[] };
  effectsRef: { current: AiEffectTargets };
  eqRef: { current: EQState };
  enhancerRef: { current: EnhancerState };
  transitionRef: { current: TransitionNodes | null };
  duckGainRef: { current: GainNode | null };
  /** False while the window is hidden or covered: nothing here is worth a
   *  timer's work when nobody can see it. */
  activeRef: { current: boolean };
}

/** Ten readings a second: smooth enough to follow a nine-second filter sweep
 *  and the one-bar echo, cheap enough to leave running while the view is up. */
const POLL_MS = 100;
/** Points along the mini curve. The EQ panel draws 320 across a full-width
 *  canvas; this is a fifth of the width. */
const CURVE_POINTS = 96;
const CURVE_FREQS = logSpacedFrequencies(CURVE_POINTS);
/** dB either side of zero, labelled on the card. AI Enhance usually moves a
 *  band a few dB, which is a few pixels on the EQ panel's ±24 — so the card
 *  zooms to ±6 and steps out to ±12 (the enhancer's TOTAL_CEILING) only when
 *  the curve needs it. Stepped and labelled rather than fitted to the curve:
 *  an autoscaled plot makes a 1 dB tilt look like a 10 dB one. */
const CURVE_DB_NEAR = 6;
const CURVE_DB_FAR = 12;
/** The stage's high-pass rests at 5 Hz, which is no filter at all. A little
 *  above rest still reads as off, so the row doesn't flicker on the tail of
 *  the return sweep. */
const HIGHPASS_OFF_HZ = FILTER_REST_HZ * 1.2;

interface Reading {
  eqOn: boolean;
  eqLive: boolean;
  bypass: boolean;
  bandCount: EQState['bandCount'];
  bands: number[];
  preamp: number;
  bass: number;
  treble: number;
  status: string;
  /** Width and exciter, only while AI Enhance is actually driving them. */
  fx: { width: number; exciter: number } | null;
  highpassHz: number;
  echoSend: number;
  level: number;
  duckDb: number;
}

function read(s: AtWorkSources): Reading {
  const eq = s.eqRef.current;
  const enh = s.enhancerRef.current;
  const status = s.statusRef.current;
  // The same sum the EQ panel draws and the engine applies: the user's
  // baseline plus the AI's delta, clamped to the slider range.
  const delta = eq.aiEnhance ? s.deltaRef.current : null;
  const bands = eq.bands.map((v, i) => Math.max(-12, Math.min(12, v + (delta?.[i] ?? 0))));
  const fx = s.effectsRef.current;
  const n = s.transitionRef.current;
  const duck = s.duckGainRef.current?.gain.value ?? 1;
  return {
    eqOn: eq.aiEnhance,
    eqLive: eq.aiEnhance && !!status && status.settled && !status.idle,
    bypass: eq.bypass,
    bandCount: eq.bandCount,
    bands,
    preamp: eq.preamp,
    bass: enh.bypass ? 0 : enh.bass,
    treble: enh.bypass ? 0 : enh.treble,
    status: eq.aiEnhance ? describeAiStatus(eq.aiProfile, status) : 'AI Enhance is off',
    fx: eq.aiEnhance && eq.aiEffects && fx.active ? { width: fx.width, exciter: fx.exciter } : null,
    // AudioParam.value reads back the value the audio thread computed last
    // quantum, automation included — so these are what the stage is doing
    // now, not what was scheduled.
    highpassHz: n ? n.filter.frequency.value : FILTER_REST_HZ,
    echoSend: n ? n.send.gain.value : 0,
    level: n ? n.dry.gain.value : 1,
    duckDb: 20 * Math.log10(Math.max(1e-4, duck)),
  };
}

/** What changed enough to show. Rounded to what the card can display, so a
 *  curve settling by hundredths of a dB doesn't re-render it every tick. */
function signature(r: Reading): string {
  return [
    r.eqOn, r.eqLive, r.bypass, r.bandCount, r.status,
    r.bands.map((b) => b.toFixed(1)).join(','), r.preamp.toFixed(1), r.bass.toFixed(1), r.treble.toFixed(1),
    r.fx ? `${Math.round(r.fx.width)}/${Math.round(r.fx.exciter)}` : '-',
    Math.round(r.highpassHz), r.echoSend.toFixed(2), r.level.toFixed(2), r.duckDb.toFixed(1),
  ].join('|');
}

function useReading(sources: AtWorkSources): Reading {
  const [reading, setReading] = useState(() => read(sources));
  const lastRef = useRef(signature(reading));
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!sources.activeRef.current) return;
      const next = read(sources);
      const sig = signature(next);
      if (sig === lastRef.current) return;
      lastRef.current = sig;
      setReading(next);
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [sources]);
  return reading;
}

const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

interface Props {
  sources: AtWorkSources;
  /** How Auto DJ will hand over, or null with Auto DJ off. */
  style: TransitionStyle | null;
  autoOn: boolean;
}

/**
 * What the AI is doing to the sound, live: the EQ curve AI Enhance is
 * applying, the effects it drives, and the transition stage during a
 * handover. Every number is read off the running audio graph or the
 * enhancer's own output, never recomputed from a plan, so the card cannot
 * show a sweep that didn't happen.
 */
export function DjAtWork({ sources, style, autoOn }: Props) {
  const r = useReading(sources);
  const gradId = useId();

  const curve = useMemo(() => {
    const coefs = buildBandCoefs(r.bands, frequenciesFor(r.bandCount), qFor(r.bandCount), r.preamp, r.bass, r.treble);
    const W = 200;
    const H = 56;
    const dbs = CURVE_FREQS.map((f) => (r.bypass ? 0 : responseCurveDb(f, coefs)));
    const range = dbs.some((db) => Math.abs(db) > CURVE_DB_NEAR) ? CURVE_DB_FAR : CURVE_DB_NEAR;
    const y = (db: number) => H / 2 - (Math.max(-range, Math.min(range, db)) / range) * (H / 2 - 2);
    const pts = dbs.map((db, i) => `${((i / (CURVE_POINTS - 1)) * W).toFixed(1)},${y(db).toFixed(1)}`);
    return { line: `M${pts.join('L')}`, area: `M0,${H / 2}L${pts.join('L')}L${W},${H / 2}Z`, zero: H / 2, range };
  }, [r.bands, r.bandCount, r.preamp, r.bass, r.treble, r.bypass]);

  const filterOn = r.highpassHz > HIGHPASS_OFF_HZ;
  const echoOn = r.echoSend > 0.005;
  const levelDown = r.level < 0.99;
  const ducked = r.duckDb < -0.5;
  const mixing = filterOn || echoOn || levelDown || ducked;
  // The voice line plays before the outro starts, so for a few seconds the
  // duck is the only thing moving. Saying "handing over" then would be early.
  const mixState = !mixing
    ? autoOn ? `next: ${styleLabel(style)}` : 'Auto DJ off'
    : filterOn || echoOn || levelDown ? 'handing over now' : 'DJ speaking';

  return (
    <section className="dj-work" aria-label="What the AI is doing to the sound">
      <div className="dj-work-cell" data-live={r.eqLive ? 'true' : 'false'}>
        <div className="dj-work-head">
          <h3 className="dj-why-title">EQ</h3>
          <span className="dj-work-state">{r.status}</span>
        </div>
        <div className="dj-work-plot">
        <span className="dj-work-scale">±{curve.range} dB</span>
        <svg className="dj-work-curve" viewBox="0 0 200 56" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className="dj-work-grad-edge" />
              <stop offset="0.5" className="dj-work-grad-mid" />
              <stop offset="1" className="dj-work-grad-edge" />
            </linearGradient>
          </defs>
          <line className="dj-work-zero" x1="0" x2="200" y1={curve.zero} y2={curve.zero} vectorEffect="non-scaling-stroke" />
          <path className="dj-work-area" d={curve.area} fill={`url(#${gradId})`} />
          <path className="dj-work-line" d={curve.line} vectorEffect="non-scaling-stroke" />
        </svg>
        </div>
      </div>

      <div className="dj-work-cell" data-live={r.fx ? 'true' : 'false'}>
        <div className="dj-work-head">
          <h3 className="dj-why-title">Effects</h3>
          <span className="dj-work-state">{r.fx ? 'set by AI' : 'Auto effects off'}</span>
        </div>
        {r.fx ? (
          <div className="dj-work-rows">
            {/* Same ranges as the Effects knobs: width 0–200 with 100 as
                untouched, exciter 0–100. A bar on its own scale would make a
                small widening look like a large one. */}
            <Row label="Width" fraction={r.fx.width / 200} value={`${Math.round(r.fx.width)}%`} />
            <Row label="Exciter" fraction={r.fx.exciter / 100} value={`${Math.round(r.fx.exciter)}%`} />
          </div>
        ) : (
          <p className="dj-work-note">Switch on Auto effects in the EQ to let the AI set stereo width and the bass exciter.</p>
        )}
      </div>

      <div className="dj-work-cell" data-live={mixing ? 'true' : 'false'}>
        <div className="dj-work-head">
          <h3 className="dj-why-title">Mixing</h3>
          <span className="dj-work-state">
            {mixState}
          </span>
        </div>
        <div className="dj-work-rows">
          {/* Log scale, rest to full sweep, because that is how the sweep
              moves and how pitch is heard. */}
          <Row
            label="High-pass"
            fraction={filterOn ? Math.log(r.highpassHz / FILTER_REST_HZ) / Math.log(FILTER_SWEPT_HZ / FILTER_REST_HZ) : 0}
            value={filterOn ? hz(r.highpassHz) : 'off'}
          />
          <Row label="Echo send" fraction={r.echoSend} value={echoOn ? `${Math.round(r.echoSend * 100)}%` : 'off'} />
          <Row label="Song level" fraction={r.level} value={`${Math.round(r.level * 100)}%`} />
          <Row
            label="Under voice"
            fraction={r.duckDb / SEAM_DUCK_DB}
            value={ducked ? `−${Math.abs(r.duckDb).toFixed(0)} dB` : '0 dB'}
          />
        </div>
      </div>
    </section>
  );
}

function Row({ label, fraction, value }: { label: string; fraction: number; value: string }) {
  return (
    <div className="dj-work-row">
      <span className="dj-work-row-label">{label}</span>
      <span className="dj-work-bar" aria-hidden>
        <span className="dj-work-fill" style={{ width: `${Math.round(clamp01(fraction) * 100)}%` }} />
      </span>
      <span className="dj-work-row-value">{value}</span>
    </div>
  );
}

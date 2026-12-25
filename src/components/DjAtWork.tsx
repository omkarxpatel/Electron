import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { AiEffectTargets, AiEnhancerStatus } from '../audio/useAiEnhancer';
import type { LoudnessTap } from '../audio/loudnessTap';
import type { OnsetTap } from '../audio/onsetTap';
import { logSpacedFrequencies } from '../audio/biquadResponse';
import { frequenciesFor, type EQState } from '../state/eq';
import type { TransitionNodes } from '../dj/seam';
import { ECHO_FEEDBACK, FILTER_REST_HZ, SEAM_DUCK_DB, styleLabel, type TransitionStyle } from '../dj/transitions';
import { describeAiStatus } from './EqPanel';

/**
 * Where the DJ view reads what the AI is doing to the sound.
 *
 * All refs, built once in App. The values move many times a second, and
 * lifting any of them into App's state would re-render the whole tree at that
 * rate — the reason App only lifts two numbers of the enhancer's status. This
 * card reads them itself and re-renders only itself.
 */
export interface AtWorkSources {
  statusRef: { current: AiEnhancerStatus | null };
  deltaRef: { current: number[] };
  effectsRef: { current: AiEffectTargets };
  eqRef: { current: EQState };
  transitionRef: { current: TransitionNodes | null };
  duckGainRef: { current: GainNode | null };
  /** The post-limiter analyser the visualizer reads. After the transition
   *  stage, so a filter sweep drains the drawn spectrum as it drains the
   *  sound. Already compensated for the macOS slider. */
  analyserRef: { current: AnalyserNode | null };
  /** What the macOS slider took off the capture, dB. The transition stage
   *  sits on the uncompensated sound path, so the echo meter adds this back
   *  or it would read 30 dB low at half volume. */
  compensationDbRef: { current: number };
  /** The BS.1770 tap on the raw input, for the handover view's loudness
   *  trace. Upstream of the transition stage, so a fade or a kill never
   *  shows as the song getting quieter: the lanes show those. */
  loudnessTapRef: { current: LoudnessTap | null };
  /** The onset envelope, for the key wheel's pulse on the playing song. */
  onsetTapRef: { current: OnsetTap | null };
  /** False while the window is hidden or covered, or the DJ view is not on
   *  screen (`whileShown`): nothing here is worth a timer's work when nobody
   *  can see it. */
  activeRef: { readonly current: boolean };
}

/**
 * `sources` live only while `shownRef` is true as well as while the window
 * is visible. Written for the Spotify overlay, which closes by going
 * transparent rather than unmounting: while the DJ was one of its views, the
 * handover view and the key wheel kept drawing at 30 fps behind a closed
 * overlay, with the AI plot, the sampler and the polls, for as long as the
 * window was visible. The DJ screen is now a space that unmounts when left,
 * so there it is the backstop rather than the only guard.
 */
export function whileShown(sources: AtWorkSources, shownRef: { readonly current: boolean }): AtWorkSources {
  const visible = sources.activeRef;
  return {
    ...sources,
    activeRef: {
      get current() {
        return visible.current && shownRef.current;
      },
    },
  };
}

// ── Timing ─────────

/** Readings for the meters: smooth enough under 100 ms CSS transitions. */
const POLL_MS = 100;
/** The plot's frame cap. It is a readout, not the visualizer; 30 fps is
 *  smooth for a spectrum and slewing EQ bars at a quarter of the cost of the
 *  display's 120. */
const PLOT_FRAME_MS = 33;
/** How often a hidden or covered window checks whether it is back, instead
 *  of keeping a requestAnimationFrame loop alive for nobody. */
const IDLE_RECHECK_MS = 250;

// ── Plot ─────────

const PLOT_POINTS = 160;
const PLOT_FREQS = logSpacedFrequencies(PLOT_POINTS);
const LOG_MIN = Math.log(20);
const LOG_MAX = Math.log(20000);
/** dB either side of zero for the EQ bars, labelled on the plot. AI Enhance
 *  usually moves a band a few dB, which is a few pixels on the EQ panel's
 *  ±24 — so this zooms to ±6 and steps out to ±12 (the enhancer's
 *  TOTAL_CEILING) only when a band needs it. Stepped and labelled rather
 *  than fitted: an autoscaled plot makes a 1 dB tilt look like ten. */
const CURVE_DB_NEAR = 6;
const CURVE_DB_FAR = 12;
/** Below this a band is drawn as a dot, not a stem: nothing is being done. */
const FLAT_BAND_DB = 0.15;
/** The EQ is the AI's work, so it is drawn in the DJ's own colours rather
 *  than the album accent the music is filled with: cyan for a boost, coral
 *  for a cut. Taken from the accent, a palette drained to grey by dark
 *  artwork drew the bars the same grey as the music behind them. A manual
 *  EQ, with AI Enhance off, stays neutral. */
const BOOST_RGBA = (a: number) => `rgba(73, 214, 255, ${a})`;
const CUT_RGBA = (a: number) => `rgba(255, 138, 107, ${a})`;
const MANUAL_RGBA = (a: number) => `rgba(255, 255, 255, ${a * 0.55})`;
/** The spectrum's drawn range, per FFT bin, dBFS. Read as floats rather than
 *  through getByteFrequencyData: the byte path clips at the analyser's
 *  maxDecibels (-30), so loud bass sat flat against the top and a filter
 *  sweep could cut 20 dB out of it without the drawing moving at all. */
const SPECTRUM_FLOOR_DB = -90;
const SPECTRUM_CEIL_DB = -20;
const OCTAVE_LABELS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const PAD_TOP = 18;
const PAD_BOTTOM = 18;

/** The stage's high-pass rests at 5 Hz, which is no filter at all. A little
 *  above rest still reads as off, so the wall doesn't flicker on the tail of
 *  the return sweep. */
const HIGHPASS_OFF_HZ = FILTER_REST_HZ * 1.2;

// ── Meters ─────────

/** Echo meter floor. Below this the delay line is ringing out inaudibly. */
const ECHO_FLOOR_DB = -60;
/** One dot per repeat. At 45% feedback the sixth is 21 dB down: past it
 *  there is nothing worth drawing. */
const ECHO_DOTS = 6;
/** Exciter bars, falling off like the harmonics it adds. */
const EXCITER_BARS = [1, 0.78, 0.6, 0.45, 0.32];

interface Reading {
  eqOn: boolean;
  eqLive: boolean;
  status: string;
  /** Width and exciter, only while AI Enhance is actually driving them. */
  fx: { width: number; exciter: number } | null;
  highpassHz: number;
  echoDb: number;
  /** Seconds between repeats: the loop's delay plus the quantum in front. */
  beatS: number;
  level: number;
  duckDb: number;
}

const echoBuf = new Float32Array(256);

function read(s: AtWorkSources): Reading {
  const eq = s.eqRef.current;
  const status = s.statusRef.current;
  const fx = s.effectsRef.current;
  const n = s.transitionRef.current;
  const duck = s.duckGainRef.current?.gain.value ?? 1;
  let echoDb = -Infinity;
  if (n) {
    n.echoTap.getFloatTimeDomainData(echoBuf);
    let sum = 0;
    for (let i = 0; i < echoBuf.length; i++) sum += echoBuf[i] * echoBuf[i];
    echoDb = 10 * Math.log10(sum / echoBuf.length + 1e-12) + s.compensationDbRef.current;
  }
  return {
    eqOn: eq.aiEnhance,
    eqLive: eq.aiEnhance && !!status && status.settled && !status.idle,
    status: eq.aiEnhance ? describeAiStatus(eq.aiProfile, status) : 'AI Enhance is off',
    fx: eq.aiEnhance && eq.aiEffects && fx.active ? { width: fx.width, exciter: fx.exciter } : null,
    // AudioParam.value reads back the value the audio thread computed last
    // quantum, automation included — so these are what the stage is doing
    // now, not what was scheduled.
    highpassHz: n ? n.filter.frequency.value : FILTER_REST_HZ,
    echoDb,
    beatS: n ? n.delay.delayTime.value + n.pre.delayTime.value : 0.5,
    level: n ? n.dry.gain.value : 1,
    duckDb: 20 * Math.log10(Math.max(1e-4, duck)),
  };
}

/** What changed enough to show, rounded to what the meters display, so a
 *  reading that moved by hundredths doesn't re-render the card. */
function signature(r: Reading): string {
  return [
    r.eqOn, r.eqLive, r.status,
    r.fx ? `${Math.round(r.fx.width)}/${Math.round(r.fx.exciter)}` : '-',
    Math.round(r.highpassHz), Math.max(ECHO_FLOOR_DB, Math.round(r.echoDb)), r.beatS.toFixed(3),
    r.level.toFixed(2), r.duckDb.toFixed(1),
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

// ── Colour ─────────

/** Turn whatever CSS gave us (#hex, rgb()) into an rgba() builder, via the
 *  canvas's own parser so every colour syntax the palette might use works. */
export function rgbaOf(probe: CanvasRenderingContext2D, css: string): (a: number) => string {
  probe.fillStyle = '#000';
  probe.fillStyle = css || '#c98a7a';
  const v = String(probe.fillStyle);
  let r = 201, g = 138, b = 122;
  if (v.startsWith('#') && v.length === 7) {
    r = parseInt(v.slice(1, 3), 16);
    g = parseInt(v.slice(3, 5), 16);
    b = parseInt(v.slice(5, 7), 16);
  } else {
    const m = v.match(/[\d.]+/g);
    if (m && m.length >= 3) [r, g, b] = m.slice(0, 3).map(Number);
  }
  return (a) => `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * The plot: the music's spectrum, the EQ bands over it, and during a filter
 * handover the high-pass wall sweeping up from the bass.
 *
 * Drawn on its own loop straight from the refs — not through React — so the
 * bars and the spectrum move at the frame cap rather than in the meters'
 * 100 ms steps. No shadowBlur: glow is charged per draw call and was the
 * single largest GPU cost this app has had.
 */
function usePlot(canvasRef: { current: HTMLCanvasElement | null }, sources: AtWorkSources): void {
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = (): void => {
      dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    // The accent follows the album art, so re-read it now and then rather
    // than once.
    let accent = rgbaOf(ctx, '');
    let bright = rgbaOf(ctx, '');
    let coloursAt = -Infinity;

    // Spectrum: a bin range per plot point, rebuilt if the analyser changes.
    let binAnalyser: AnalyserNode | null = null;
    let bins = new Float32Array(0);
    let binLo = new Int32Array(0);
    let binHi = new Int32Array(0);
    const spec = new Float32Array(PLOT_POINTS);

    const fToX = (f: number): number => ((Math.log(f) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * w;

    let raf = 0;
    let timer = 0;
    let last = 0;
    let stopped = false;

    const schedule = (): void => {
      if (stopped) return;
      if (sources.activeRef.current) raf = requestAnimationFrame(frame);
      else timer = window.setTimeout(schedule, IDLE_RECHECK_MS);
    };

    const frame = (now: number): void => {
      if (now - last < PLOT_FRAME_MS) {
        schedule();
        return;
      }
      last = now;
      draw(now);
      schedule();
    };

    const draw = (now: number): void => {
      if (w <= 0 || h <= 0) return;
      if (now - coloursAt > 1000) {
        const cs = getComputedStyle(canvas);
        accent = rgbaOf(ctx, cs.getPropertyValue('--accent').trim());
        bright = rgbaOf(ctx, cs.getPropertyValue('--accent-bright').trim());
        coloursAt = now;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const plotH = h - PAD_TOP - PAD_BOTTOM;
      const baseY = PAD_TOP + plotH;
      const midY = PAD_TOP + plotH / 2;

      // ── grid and axis ──
      ctx.font = '10px -apple-system, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const every = w < 420 ? 2 : 1;
      OCTAVE_LABELS.forEach((f, i) => {
        const x = fToX(f);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(Math.round(x), PAD_TOP, 1, plotH);
        if (i % every === 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, h - 4);
        }
      });
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      for (let x = 0; x < w; x += 6) ctx.fillRect(x, Math.round(midY), 3, 1);

      // ── high-pass wall, behind the music it is cutting ──
      const n = sources.transitionRef.current;
      const hp = n ? n.filter.frequency.value : FILTER_REST_HZ;
      if (hp > HIGHPASS_OFF_HZ) {
        const x = Math.max(1, fToX(hp));
        const g = ctx.createLinearGradient(0, 0, x, 0);
        g.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
        g.addColorStop(1, accent(0.22));
        ctx.fillStyle = g;
        ctx.fillRect(0, PAD_TOP, x, plotH);
        ctx.fillStyle = bright(0.95);
        ctx.fillRect(x - 1, PAD_TOP, 2, plotH);
        ctx.font = '600 11px -apple-system, system-ui, sans-serif';
        const label = `High-pass ${hz(hp)}`;
        const tw = ctx.measureText(label).width;
        ctx.textAlign = x + 8 + tw < w ? 'left' : 'right';
        ctx.fillText(label, x + (ctx.textAlign === 'left' ? 8 : -8), PAD_TOP + 14);
      }

      // ── spectrum ──
      const analyser = sources.analyserRef.current;
      if (analyser) {
        if (analyser !== binAnalyser) {
          binAnalyser = analyser;
          bins = new Float32Array(analyser.frequencyBinCount);
          binLo = new Int32Array(PLOT_POINTS);
          binHi = new Int32Array(PLOT_POINTS);
          const binHz = analyser.context.sampleRate / analyser.fftSize;
          for (let i = 0; i < PLOT_POINTS; i++) {
            const lo = i === 0 ? PLOT_FREQS[0] : Math.sqrt(PLOT_FREQS[i - 1] * PLOT_FREQS[i]);
            const hi = i === PLOT_POINTS - 1 ? PLOT_FREQS[i] : Math.sqrt(PLOT_FREQS[i] * PLOT_FREQS[i + 1]);
            binLo[i] = Math.min(bins.length - 1, Math.floor(lo / binHz));
            binHi[i] = Math.min(bins.length - 1, Math.max(binLo[i], Math.ceil(hi / binHz)));
          }
        }
        analyser.getFloatFrequencyData(bins);
        for (let i = 0; i < PLOT_POINTS; i++) {
          let m = -Infinity;
          for (let b = binLo[i]; b <= binHi[i]; b++) if (bins[b] > m) m = bins[b];
          const v = clamp01((m - SPECTRUM_FLOOR_DB) / (SPECTRUM_CEIL_DB - SPECTRUM_FLOOR_DB));
          spec[i] = spec[i] * 0.45 + v * 0.55;
        }
      } else {
        for (let i = 0; i < PLOT_POINTS; i++) spec[i] *= 0.85;
      }
      const sg = ctx.createLinearGradient(0, PAD_TOP, 0, baseY);
      sg.addColorStop(0, accent(0.5));
      sg.addColorStop(1, accent(0.04));
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(0, baseY);
      for (let i = 0; i < PLOT_POINTS; i++) ctx.lineTo(fToX(PLOT_FREQS[i]), baseY - spec[i] * plotH * 0.95);
      ctx.lineTo(w, baseY);
      ctx.closePath();
      ctx.fill();

      // ── EQ bands ──
      // One stem per band, up from the centre for a boost and down for a cut:
      // the same values as the EQ panel's sliders, the user's baseline plus
      // the AI's delta, clamped to the slider range. Replaced a response
      // curve that, at 31 bands, rippled between centres and read as a
      // zigzag rather than a correction.
      const eq = sources.eqRef.current;
      const delta = eq.aiEnhance ? sources.deltaRef.current : null;
      const freqs = frequenciesFor(eq.bandCount);
      let peak = 0;
      const bands = eq.bands.map((v, i) => {
        const b = Math.max(-12, Math.min(12, v + (delta?.[i] ?? 0)));
        peak = Math.max(peak, Math.abs(b));
        return b;
      });
      const range = peak > CURVE_DB_NEAR ? CURVE_DB_FAR : CURVE_DB_NEAR;
      const half = plotH / 2 - 8;
      const slot = w / bands.length;
      const stemW = Math.max(2, Math.min(4, slot * 0.16));
      const headR = Math.max(3, Math.min(5.5, slot * 0.22));
      if (!eq.bypass) {
        bands.forEach((b, i) => {
          const x = Math.max(headR, Math.min(w - headR, fToX(freqs[i])));
          // A band with nothing to do is a faint dot on the centre line:
          // drawn as a 2 px bar it read as a dashed line through the plot.
          if (Math.abs(b) < FLAT_BAND_DB) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
            ctx.beginPath();
            ctx.arc(x, midY, 1.6, 0, Math.PI * 2);
            ctx.fill();
            return;
          }
          const tipY = midY + (b >= 0 ? -1 : 1) * (Math.min(range, Math.abs(b)) / range) * half;
          const colour = !eq.aiEnhance ? MANUAL_RGBA : b >= 0 ? BOOST_RGBA : CUT_RGBA;
          // A stem that brightens toward its head, so the eye reads the
          // value at the tip rather than the length of a block.
          const g = ctx.createLinearGradient(0, midY, 0, tipY);
          g.addColorStop(0, colour(0.06));
          g.addColorStop(1, colour(0.7));
          ctx.fillStyle = g;
          ctx.fillRect(x - stemW / 2, Math.min(midY, tipY), stemW, Math.abs(tipY - midY));
          ctx.fillStyle = colour(1);
          ctx.beginPath();
          ctx.arc(x, tipY, headR, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      ctx.font = '10px -apple-system, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(`EQ ±${range} dB`, 0, 11);
    };

    schedule();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [canvasRef, sources]);
}

interface Props {
  sources: AtWorkSources;
  /** How Auto DJ will hand over: null with Auto DJ off, before it has
   *  picked, or for a straight cut. `hasPick` tells the last two apart. */
  style: TransitionStyle | null;
  autoOn: boolean;
  hasPick: boolean;
}

/**
 * What the AI is doing to the sound, live: the EQ bands AI Enhance is
 * applying over the music it is applied to, the effects it drives, and the
 * transition stage during a handover. Every number is read off the running
 * audio graph or the enhancer's own output, never recomputed from a plan, so
 * the card cannot show a sweep that didn't happen.
 */
export function DjAtWork({ sources, style, autoOn, hasPick }: Props) {
  const r = useReading(sources);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  usePlot(canvasRef, sources);

  const filterOn = r.highpassHz > HIGHPASS_OFF_HZ;
  const echoOn = r.echoDb > ECHO_FLOOR_DB + 10;
  const levelDown = r.level < 0.99;
  const ducked = r.duckDb < -0.5;
  // The voice line plays before the outro starts, so for a few seconds the
  // duck is the only thing moving. Saying "handing over" then would be early.
  const handing = filterOn || echoOn || levelDown;
  const mixState = handing
    ? 'Handing over now'
    : ducked
      ? 'DJ speaking'
      : !autoOn
        ? 'Auto DJ off'
        : hasPick
          ? `Next: ${styleLabel(style)}`
          : // style is null before the pick too, and styleLabel(null) is
            // "Straight cut": the chip claimed a cut before a song was chosen.
            'Choosing the next song';
  const echoLevel = clamp01((r.echoDb - ECHO_FLOOR_DB) / -ECHO_FLOOR_DB);

  return (
    <section className="dj-work" aria-label="What the AI is doing to the sound">
      <header className="dj-work-head">
        <h3 className="dj-why-title">What the AI is doing</h3>
        <span className="dj-work-chip" data-live={handing || ducked ? 'true' : 'false'}>
          <span className="dj-work-chip-dot" aria-hidden />
          {mixState}
        </span>
      </header>

      <div className="dj-work-legend">
        <span className="dj-work-key" data-kind="music">Music</span>
        <span className="dj-work-key" data-kind="eq">EQ boost</span>
        <span className="dj-work-key" data-kind="cut">EQ cut</span>
        <span className="dj-work-key" data-kind="hp">High-pass</span>
        <span className="dj-work-status" data-live={r.eqLive ? 'true' : 'false'}>{r.status}</span>
      </div>

      <div className="dj-work-plot">
        <canvas ref={canvasRef} className="dj-work-canvas" aria-hidden />
      </div>

      <div className="dj-work-meters">
        <div className="dj-work-meter" data-live={r.fx ? 'true' : 'false'} title={r.fx ? undefined : 'Switch on Auto effects in the EQ to let the AI set this'}>
          <span className="dj-work-meter-head">
            <span className="dj-work-meter-label">Width</span>
            <span className="dj-work-meter-value">{r.fx ? `${Math.round(r.fx.width)}%` : 'auto off'}</span>
          </span>
          {/* The image spans the knob's own range: 0 is mono, 100 the
              track as mixed, 200 the widest the knob goes. */}
          <span className="dj-stereo" aria-hidden>
            <span className="dj-stereo-side">L</span>
            <span className="dj-stereo-field">
              <span className="dj-stereo-image" style={{ width: `${Math.round(clamp01((r.fx?.width ?? 100) / 200) * 100)}%` }} />
            </span>
            <span className="dj-stereo-side">R</span>
          </span>
        </div>

        <div className="dj-work-meter" data-live={r.fx ? 'true' : 'false'} title={r.fx ? undefined : 'Switch on Auto effects in the EQ to let the AI set this'}>
          <span className="dj-work-meter-head">
            <span className="dj-work-meter-label">Exciter</span>
            <span className="dj-work-meter-value">{r.fx ? `${Math.round(r.fx.exciter)}%` : 'auto off'}</span>
          </span>
          <span className="dj-exciter" aria-hidden>
            {EXCITER_BARS.map((k, i) => (
              <span key={i} className="dj-exciter-bar" style={{ height: `${Math.max(6, Math.round(clamp01(((r.fx?.exciter ?? 0) / 100) * k * 1.6) * 100))}%` }} />
            ))}
          </span>
        </div>

        <div className="dj-work-meter" data-live={echoOn ? 'true' : 'false'}>
          <span className="dj-work-meter-head">
            <span className="dj-work-meter-label">Echo</span>
            <span className="dj-work-meter-value">{echoOn ? `${Math.round(r.echoDb)} dB` : 'off'}</span>
          </span>
          {/* One dot per repeat, each as much fainter as the feedback makes
              it. The pulse walks along them one per beat, at the delay's
              own time: that is when each repeat arrives. */}
          <span
            className="dj-echo"
            aria-hidden
            style={{ '--beat': `${r.beatS.toFixed(3)}s`, '--dots': ECHO_DOTS } as CSSProperties}
          >
            {Array.from({ length: ECHO_DOTS }, (_, i) => (
              <span
                key={i}
                className="dj-echo-dot"
                style={{
                  opacity: echoOn ? 0.25 + 0.75 * echoLevel * Math.pow(ECHO_FEEDBACK, i * 0.6) : 0.18,
                  animationDelay: `calc(var(--beat) * ${i})`,
                }}
              />
            ))}
          </span>
        </div>

        <div className="dj-work-meter" data-live={levelDown || ducked ? 'true' : 'false'}>
          <span className="dj-work-meter-head">
            <span className="dj-work-meter-label">Level</span>
            <span className="dj-work-meter-value">{Math.round(r.level * 100)}%</span>
          </span>
          <span className="dj-faders" aria-hidden>
            <span className="dj-fader" title="Song level">
              <span className="dj-fader-fill" style={{ height: `${Math.round(clamp01(r.level) * 100)}%` }} />
            </span>
            {/* How far the music is dipped under the voice, drawn down from
                the top: a dip, not a level. Full at the DJ's own -16 dB. */}
            <span className="dj-fader" data-dir="down" title="Dipped under the voice">
              <span className="dj-fader-fill" style={{ height: `${Math.round(clamp01(r.duckDb / SEAM_DUCK_DB) * 100)}%` }} />
            </span>
            <span className="dj-fader-note">{ducked ? `voice −${Math.abs(r.duckDb).toFixed(0)} dB` : ''}</span>
          </span>
        </div>
      </div>
    </section>
  );
}

import { useEffect, useId, useRef } from 'react';

/**
 * What the DJ is doing, as the avatar shows it:
 *
 * - idle: nothing to do, blinks now and then
 * - listen: Auto DJ is waiting on the song before it picks, eyes wander
 * - speak: the voice line is playing, the visor shows a talking meter
 * - mix: a handover is under way, its headphones light on the beat
 */
export type DjMood = 'idle' | 'listen' | 'speak' | 'mix';

/** Where the avatar hears the music. The same refs the DJ view's plot reads. */
export interface AvatarAudio {
  analyserRef: { current: AnalyserNode | null };
  activeRef: { current: boolean };
}

interface Props {
  mood: DjMood;
  audio: AvatarAudio;
  /** Seconds per beat of the song playing, for the sway. Null when the
   *  tempo isn't known: it sways at 120 BPM then. */
  beatS: number | null;
}

// ── Groove ─────────

/** A readout's frame rate, not the visualizer's: the motion is a few pixels
 *  and reads as smooth well below the display's 120. */
const GROOVE_FRAME_MS = 33;
/** How often a hidden window checks whether it is back. */
const IDLE_RECHECK_MS = 250;
/** The kick's band, Hz. Wide enough for a sub kick, narrow enough that a
 *  bass line holding a note doesn't read as one long hit. */
const KICK_LO_HZ = 40;
const KICK_HI_HZ = 140;
/** Kick level mapped onto 0..1, dBFS per bin. The analyser is post-limiter
 *  and compensated for the macOS slider, so these hold at any volume. */
const KICK_FLOOR_DB = -62;
const KICK_CEIL_DB = -26;
/** Overall level for the motion's depth, from the midrange. Below the floor
 *  the music is stopped or nearly silent and the avatar stands still. */
const BODY_LO_HZ = 200;
const BODY_HI_HZ = 2000;
const BODY_FLOOR_DB = -78;
const BODY_CEIL_DB = -40;
/** Pixels and degrees at full level. Small on purpose: it is a character
 *  nodding along, and a face bouncing 10 px would pull the eye off the
 *  decks beside it. */
const BOB_PX = 5;
/** How far above its recent average the kick must rise for a full nod. A
 *  kick drum peaks 6 to 10 dB over the bass between hits, about a third of
 *  the 36 dB the kick range spans. */
const KICK_GAIN = 3;
const SWAY_DEG = 4;
const HAND_PX = 9;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Nod on the kick, sway on the tempo, hands pumping in turn.
 *
 * The kick comes from the analyser, so the nod lands on the hits the
 * listener hears rather than on a metronome that drifts against them. The
 * sway is a slow sine at half the song's tempo: its phase can't be known
 * from a spectrum, and a slow sway out of phase reads as relaxed where a
 * fast one reads as wrong. Its depth follows how loud the music is, so a
 * paused song leaves the avatar standing still with nothing else to check.
 *
 * Written straight to SVG transform attributes from refs: thirty React
 * renders a second for a few pixels of motion would be the expensive way.
 */
function useGroove(audio: AvatarAudio, beatS: number | null) {
  const grooveRef = useRef<SVGGElement>(null);
  const handLRef = useRef<SVGGElement>(null);
  const handRRef = useRef<SVGGElement>(null);
  const beatRef = useRef(0.5);
  beatRef.current = beatS && beatS > 0 ? beatS : 0.5;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let timer = 0;
    let last = 0;
    let stopped = false;
    let bins = new Float32Array(0);
    let kick = 0;
    let kickAvg = 0;
    let body = 0;

    const band = (an: AnalyserNode, lo: number, hi: number): number => {
      const binHz = an.context.sampleRate / an.fftSize;
      const a = Math.max(1, Math.floor(lo / binHz));
      const b = Math.min(bins.length - 1, Math.ceil(hi / binHz));
      let m = -Infinity;
      for (let i = a; i <= b; i++) if (bins[i] > m) m = bins[i];
      return m;
    };

    const draw = (now: number) => {
      const an = audio.analyserRef.current;
      let k = 0;
      let v = 0;
      if (an) {
        if (bins.length !== an.frequencyBinCount) bins = new Float32Array(an.frequencyBinCount);
        an.getFloatFrequencyData(bins);
        k = clamp01((band(an, KICK_LO_HZ, KICK_HI_HZ) - KICK_FLOOR_DB) / (KICK_CEIL_DB - KICK_FLOOR_DB));
        v = clamp01((band(an, BODY_LO_HZ, BODY_HI_HZ) - BODY_FLOOR_DB) / (BODY_CEIL_DB - BODY_FLOOR_DB));
      }
      // Fast up, slow down: a kick snaps the head down and it eases back.
      kick = k > kick ? kick + (k - kick) * 0.7 : kick * 0.82 + k * 0.18;
      body = body * 0.9 + v * 0.1;
      // The nod is the kick rising above the bass's own recent level, not
      // the level itself. Driven by the level, a steady sub bass held the
      // head down 4.5 px for as long as it played and nothing nodded: the
      // test signal's held tone showed exactly that.
      kickAvg = kickAvg * 0.94 + k * 0.06;
      const hit = clamp01((kick - kickAvg) * KICK_GAIN);
      const t = now / 1000;
      const beat = beatRef.current;
      const sway = Math.sin((t / (beat * 2)) * Math.PI * 2) * SWAY_DEG * body;
      const pump = Math.sin((t / beat) * Math.PI);
      grooveRef.current?.setAttribute(
        'transform',
        `translate(0 ${(hit * BOB_PX * body).toFixed(2)}) rotate(${sway.toFixed(2)} 60 104)`,
      );
      const dx = (sway * 0.8).toFixed(2);
      handLRef.current?.setAttribute('transform', `translate(${dx} ${(-HAND_PX * hit * Math.max(0, pump) * body).toFixed(2)})`);
      handRRef.current?.setAttribute('transform', `translate(${dx} ${(-HAND_PX * hit * Math.max(0, -pump) * body).toFixed(2)})`);
    };

    const schedule = () => {
      if (stopped) return;
      if (audio.activeRef.current) raf = requestAnimationFrame(frame);
      else timer = window.setTimeout(schedule, IDLE_RECHECK_MS);
    };
    const frame = (now: number) => {
      if (now - last >= GROOVE_FRAME_MS) {
        last = now;
        draw(now);
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [audio]);

  return { grooveRef, handLRef, handRRef };
}

/**
 * The DJ's face: a rounded robot head with a glass visor and headphones,
 * and two floating hands.
 *
 * Moods are CSS animations on `data-mood`, so React renders once per mood
 * change; the groove is written to transform attributes by useGroove.
 */
export function DjAvatar({ mood, audio, beatS }: Props) {
  // useId's output carries punctuation (":r1:" or "«r1»" depending on the
  // React version) that a url(#…) reference has no business parsing.
  const id = `dj-av-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const shell = `${id}-shell`;
  const glass = `${id}-glass`;
  const { grooveRef, handLRef, handRRef } = useGroove(audio, beatS);
  return (
    <div className="dj-host" data-mood={mood}>
      <svg className="dj-avatar" viewBox="0 0 120 140" role="img" aria-label={`AI DJ, ${MOOD_LABEL[mood]}`}>
        <defs>
          <linearGradient id={shell} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f4f6f8" />
            <stop offset="1" stopColor="#a9b2bd" />
          </linearGradient>
          <linearGradient id={glass} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1b2433" />
            <stop offset="1" stopColor="#04060a" />
          </linearGradient>
        </defs>
        <ellipse cx="60" cy="134" rx="30" ry="4" fill="#000" opacity="0.3" />
        <g ref={grooveRef}>
          <g>
            <line x1="60" y1="30" x2="60" y2="17" stroke="#a9b2bd" strokeWidth="3" strokeLinecap="round" />
            <circle className="dj-av-led" cx="60" cy="13" r="4.5" />
            <path d="M15 66A45 45 0 0 1 105 66" fill="none" stroke="#2a3340" strokeWidth="7" strokeLinecap="round" />
            <rect x="20" y="30" width="80" height="70" rx="27" fill={`url(#${shell})`} />
            <rect x="29" y="41" width="62" height="45" rx="16" fill={`url(#${glass})`} />
            <path d="M36 48Q46 43.5 60 44" stroke="#fff" strokeOpacity="0.28" strokeWidth="3" fill="none" strokeLinecap="round" />
            <g className="dj-av-eyes">
              <rect className="dj-av-eye" x="42" y="53" width="11" height="15" rx="5.5" />
              <rect className="dj-av-eye" x="67" y="53" width="11" height="15" rx="5.5" />
            </g>
            <g className="dj-av-mouth">
              {[0, 1, 2, 3, 4].map((i) => (
                <rect key={i} x={48 + i * 5} y="73" width="3" height="7" rx="1.5" />
              ))}
            </g>
            <rect x="8" y="54" width="16" height="28" rx="7" fill="#2a3340" />
            <rect x="96" y="54" width="16" height="28" rx="7" fill="#2a3340" />
            <rect className="dj-av-led" x="13" y="61" width="4" height="14" rx="2" />
            <rect className="dj-av-led" x="103" y="61" width="4" height="14" rx="2" />
          </g>
        </g>
        <g ref={handLRef}>
          <rect x="16" y="108" width="20" height="16" rx="8" fill={`url(#${shell})`} />
          <rect className="dj-av-led" x="18" y="119" width="16" height="3" rx="1.5" />
        </g>
        <g ref={handRRef}>
          <rect x="84" y="108" width="20" height="16" rx="8" fill={`url(#${shell})`} />
          <rect className="dj-av-led" x="86" y="119" width="16" height="3" rx="1.5" />
        </g>
      </svg>
    </div>
  );
}

const MOOD_LABEL: Record<DjMood, string> = {
  idle: 'waiting',
  listen: 'listening',
  speak: 'speaking',
  mix: 'mixing',
};

import { useId, type CSSProperties } from 'react';

/**
 * What the DJ is doing, as the avatar shows it:
 *
 * - idle: nothing to do, blinks now and then
 * - listen: Auto DJ is waiting on the song before it picks, eyes wander
 * - speak: the voice line is playing, the visor shows a talking meter
 * - mix: a handover is under way, the head bobs on the beat
 */
export type DjMood = 'idle' | 'listen' | 'speak' | 'mix';

interface Props {
  mood: DjMood;
  /** Said in a bubble beside the avatar. Empty hides the bubble. */
  line: string;
  /** Seconds per beat of the song playing, for the bob while it mixes.
   *  Null when the tempo isn't known: it bobs at 120 BPM then. */
  beatS: number | null;
}

/**
 * The DJ's face: a rounded robot head with a glass visor and headphones.
 *
 * Every state is a CSS animation on `data-mood`, so the component renders
 * once per mood change and the motion costs the compositor, not React.
 * Gradient ids come from useId, because two avatars on one page (the stage
 * and a stale panel mid-transition) would otherwise share one gradient and
 * the second would render flat.
 */
export function DjAvatar({ mood, line, beatS }: Props) {
  // useId's output carries punctuation (":r1:" or "«r1»" depending on the
  // React version) that a url(#…) reference has no business parsing.
  const id = `dj-av-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const shell = `${id}-shell`;
  const glass = `${id}-glass`;
  return (
    <div className="dj-host" data-mood={mood} style={{ '--dj-beat': `${(beatS ?? 0.5).toFixed(3)}s` } as CSSProperties}>
      <p className="dj-host-line" aria-live="polite">
        {line}
      </p>
      <svg className="dj-avatar" viewBox="0 0 120 120" role="img" aria-label={`AI DJ, ${MOOD_LABEL[mood]}`}>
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
        <ellipse cx="60" cy="113" rx="26" ry="4" fill="#000" opacity="0.3" />
        <g className="dj-av-bob">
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

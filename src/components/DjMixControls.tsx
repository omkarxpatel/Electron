import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { MixControls } from '../dj/useMixControls';
import type { PadLane } from '../dj/mixControls';
import type { DjSession } from '../dj/useDjSession';
import { FILTER_REST_HZ, ISOLATOR_HIGH_HZ, ISOLATOR_LOW_HZ, type KillBand } from '../dj/transitions';
import type { AtWorkSources } from './DjAtWork';
import './DjMix.css';

// ── Lighting ─────────

/** How often the pads read the stage to light. The same rate as the AI
 *  card's meters: a 100 ms CSS transition hides the steps. */
const LIGHT_POLL_MS = 100;
/** A little above the high-pass's rest, as DjAtWork's wall: the tail of a
 *  return sweep would otherwise flicker the pad on and off. */
const FILTER_LIT_HZ = FILTER_REST_HZ * 1.2;
/** The send is "open" above this. A closed send ramps to exactly 0, so any
 *  real opening clears it within a quantum. */
const SEND_LIT_GAIN = 0.01;

const NO_STAGE_TITLE = 'No audio graph. Turn Live on.';
const NO_TEMPO_TITLE = 'Tempo not measured yet';

/**
 * Light the pads from what the stage is doing, and notice the stage itself
 * coming and going.
 *
 * `data-active` is written straight to the buttons and only when it changes:
 * it moves with every sweep, and ten renders a second of the control row
 * for a colour would be the expensive way. `data-owner` is React's, from the
 * mix state, which only changes on a dispatch; if the poll wrote that too,
 * the two would overwrite each other.
 *
 * `hasStage` is state because `transitionRef` is a ref: nothing re-renders
 * when the stage is built or torn down, and without it all six buttons
 * would look live over a missing graph, where useMixControls quietly drops
 * every press.
 */
function useLighting(
  sources: AtWorkSources,
  filterRef: RefObject<HTMLButtonElement | null>,
  echoRef: RefObject<HTMLButtonElement | null>,
): boolean {
  const [hasStage, setHasStage] = useState(() => sources.transitionRef.current !== null);
  const hasStageRef = useRef(hasStage);
  useEffect(() => {
    let filterLit: boolean | null = null;
    let echoLit: boolean | null = null;
    const id = window.setInterval(() => {
      // Hidden or covered: nothing is looking, so nothing is written.
      if (!sources.activeRef.current) return;
      const n = sources.transitionRef.current;
      if ((n !== null) !== hasStageRef.current) {
        hasStageRef.current = n !== null;
        setHasStage(n !== null);
      }
      const f = n !== null && n.filter.frequency.value > FILTER_LIT_HZ;
      const e = n !== null && n.send.gain.value > SEND_LIT_GAIN;
      if (f !== filterLit && filterRef.current) {
        filterLit = f;
        filterRef.current.dataset.active = String(f);
      }
      if (e !== echoLit && echoRef.current) {
        echoLit = e;
        echoRef.current.dataset.active = String(e);
      }
    }, LIGHT_POLL_MS);
    return () => window.clearInterval(id);
  }, [sources, filterRef, echoRef]);
  return hasStage;
}

// ── Pads ─────────

type Hold = { kind: 'none' } | { kind: 'held'; by: 'pointer' | 'key' };

interface PadProps {
  lane: PadLane;
  label: string;
  mix: MixControls;
  disabled: boolean;
  title: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * A hold-to-play button. Every way a hold can end has to reach `padUp`, or
 * the filter stays swept and the echo send open with nobody holding them:
 * the "song left filtered with nothing on screen to say why" failure.
 */
function Pad({ lane, label, mix, disabled, title, buttonRef }: PadProps) {
  // This button's own hold, apart from the mix state: a held key repeats its
  // keydown many times a second, and padDown re-run under a held pad would
  // restart the sweep from wherever it had got to and retune the echo under
  // its ringing tail.
  const holdRef = useRef<Hold>({ kind: 'none' });
  const { padDown, padUp } = mix;

  const down = (by: 'pointer' | 'key'): void => {
    if (holdRef.current.kind === 'held') return;
    holdRef.current = { kind: 'held', by };
    padDown(lane);
  };
  const up = (): void => {
    if (holdRef.current.kind === 'none') return;
    holdRef.current = { kind: 'none' };
    padUp(lane);
  };
  const upRef = useRef(up);
  upRef.current = up;

  // Chromium stops sending pointer events to a disabled button, so a pad
  // that goes disabled under the finger (the tempo going unknown, the stage
  // being torn down) would never hear its pointerup.
  useEffect(() => {
    if (disabled) upRef.current();
  }, [disabled]);

  // Unmounted mid-hold, the release would otherwise never come. Synchronous,
  // inside the cleanup: nothing is scheduled to run after it.
  useEffect(() => () => upRef.current(), []);

  return (
    <button
      ref={buttonRef}
      type="button"
      className="dj-mix-btn"
      data-kind="pad"
      data-owner={mix.state.lanes[lane].kind}
      disabled={disabled}
      title={title}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
        // The primary button only, and not a ctrl-click: macOS turns that
        // into a context menu, which swallows the pointerup.
        if (e.button !== 0 || e.ctrlKey) return;
        // Captured, so letting go off the button still releases it.
        e.currentTarget.setPointerCapture(e.pointerId);
        down('pointer');
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        // No click from the keyboard: Enter clicks on keydown and Space on
        // keyup, and the pad is a hold, not a click.
        e.preventDefault();
        if (e.repeat) return;
        down('key');
      }}
      onKeyUp={(e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        up();
      }}
      // Tab away, or the window losing focus, over a held key: the keyup goes
      // somewhere else. Leaving the DJ screen unmounts the pad instead, and
      // SpotifySection's releaseAll lets go of it then.
      onBlur={up}
    >
      {label}
    </button>
  );
}

// ── Row ─────────

const KILLS: ReadonlyArray<{ band: KillBand; label: string; title: string }> = [
  { band: 'low', label: 'Low', title: `Low kill: takes out everything below ${ISOLATOR_LOW_HZ} Hz until clicked again` },
  { band: 'mid', label: 'Mid', title: `Mid kill: takes out ${ISOLATOR_LOW_HZ} Hz to ${ISOLATOR_HIGH_HZ / 1000} kHz until clicked again` },
  { band: 'high', label: 'High', title: `High kill: takes out everything above ${ISOLATOR_HIGH_HZ / 1000} kHz until clicked again` },
];

interface Props {
  mix: MixControls;
  onMixNow: () => void;
  mixNowBlocked: string | null;
  mixNowState: DjSession['mixNowState'];
  sources: AtWorkSources;
}

/**
 * Mix now, the two pads and the three kills, under the decks. The pads
 * light with whatever is moving their lane, in the colour of whoever owns
 * it: cyan while the AI is mid-handover, the album accent while it is the
 * user's. That is how the AI is seen "pressing" them.
 */
export function DjMixControls({ mix, onMixNow, mixNowBlocked, mixNowState, sources }: Props) {
  const filterRef = useRef<HTMLButtonElement>(null);
  const echoRef = useRef<HTMLButtonElement>(null);
  const hasStage = useLighting(sources, filterRef, echoRef);

  const mixNowDisabled = !hasStage || mixNowBlocked !== null;
  const echoDisabled = !hasStage || !mix.echoReady;

  return (
    <div className="dj-mix" role="group" aria-label="Mix controls">
      <div className="dj-mix-row">
        <button
          type="button"
          className="dj-mix-btn"
          data-kind="mixnow"
          data-state={mixNowState.kind}
          disabled={mixNowDisabled}
          title={!hasStage ? NO_STAGE_TITLE : (mixNowBlocked ?? 'Hand over to the next song now')}
          onClick={onMixNow}
        >
          {mixNowState.kind === 'queueing' ? 'Queueing\u2026' : 'Mix now'}
        </button>

        <span className="dj-mix-sep" aria-hidden />

        <Pad
          lane="echo"
          label="Echo"
          mix={mix}
          disabled={echoDisabled}
          // Most specific first: with no graph, the tempo is beside the point.
          title={!hasStage ? NO_STAGE_TITLE : !mix.echoReady ? NO_TEMPO_TITLE : 'Hold: echo on the beat. Let go and the tail rings out.'}
          buttonRef={echoRef}
        />
        <Pad
          lane="filter"
          label="Filter"
          mix={mix}
          disabled={!hasStage}
          title={!hasStage ? NO_STAGE_TITLE : 'Hold: sweep the bass away. Let go and it sweeps back.'}
          buttonRef={filterRef}
        />

        <span className="dj-mix-sep" aria-hidden />

        {KILLS.map(({ band, label, title }) => (
          <button
            key={band}
            type="button"
            className="dj-mix-btn"
            data-kind="kill"
            aria-pressed={mix.state.kills[band]}
            disabled={!hasStage}
            title={!hasStage ? NO_STAGE_TITLE : title}
            onClick={() => mix.toggleKill(band)}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Always in the tree, so a screen reader is already watching it when
          the message lands. Empty, it takes no height. The title carries the
          whole message where the full-window stage cuts it to one line. */}
      <p className="dj-mix-error" role="alert" title={mixNowState.kind === 'error' ? mixNowState.message : undefined}>
        {mixNowState.kind === 'error' ? mixNowState.message : ''}
      </p>
    </div>
  );
}

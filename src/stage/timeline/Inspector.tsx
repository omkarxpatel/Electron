import { useEffect, useRef, useState } from 'react';
import { LANES } from '../director';
import { LookFields } from '../perform/PadEditor';
import { LANE_COLORS } from '../perform';
import { formatBarBeat, formatClock, parseBarBeat, parseClock, type BeatGrid, type Block } from '../takeEdit';
import type { CueLook, SongDoc, Take } from '../types';

// ── Constants ─────────
const FORGET_ARM_MS = 3000;
const MS_PER_MINUTE = 60000;
/** Lengths are shown to a thousandth of a beat: enough to round-trip a typed 2.5, short enough to read. */
const BEAT_DECIMALS = 1000;

/** Beats as typed: digits with an optional decimal part. A number field fights a half-typed "2." and snaps back. */
const parseAmount = (s: string): number | null => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : null);

// ── A typed field ─────────
interface TimeFieldProps {
  id: string;
  label: string;
  value: string;
  hint: string;
  /** Shown instead of `hint` after Enter with text that cannot be read. */
  badHint: string;
  /** Applies the text, or returns false when it cannot be read. */
  onCommit: (text: string) => boolean;
}

/**
 * Holds what is typed until Enter or leaving the field, so the block is not
 * moved by every keystroke of a half-typed time. Esc puts the value back.
 */
function TimeField({ id, label, value, hint, badHint, onCommit }: TimeFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const commit = (leaving: boolean): void => {
    if (draft === null) return;
    const ok = draft.trim() === value || onCommit(draft);
    // Leaving with text that cannot be read puts the value back rather than strand it.
    if (ok || leaving) setDraft(null);
    setBad(!ok && !leaving);
  };
  return (
    <label className="f">
      <span>{label}</span>
      <input
        type="text" id={id} inputMode="decimal" autoComplete="off" spellCheck={false} value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(false);
          } else if (e.key === 'Escape') {
            setDraft(null);
            setBad(false);
          }
        }}
        onBlur={() => commit(true)}
      />
      <small className={bad ? 'hint warn' : 'hint'}>{bad ? badHint : hint}</small>
    </label>
  );
}

// ── Inspector ─────────
export interface InspectorProps {
  /** The selected block as drawn, so its times follow a drag; null for the song. */
  block: Block | null;
  /** Why the selected cue lights nothing on this stage (its group or item is gone), or null. */
  why: string | null;
  title: string;
  artist: string;
  doc: SongDoc | null;
  take: Take | null;
  grid: BeatGrid | null;
  /** `lengthMs` null keeps the length. */
  onTime: (startMs: number, lengthMs: number | null) => void;
  onLook: (patch: Partial<CueLook>) => void;
  onDelete: () => void;
  /** Null when there is nothing kept for this song to forget. */
  onForget: (() => void) | null;
  /** Learn while it plays: one setting for every song, kept with the pads. */
  learn: boolean;
  onLearn: (on: boolean) => void;
  /** Null while the song has no beat grid or no sections, which is all the AI's show is written from. */
  onWriteAi: (() => void) | null;
}

export function Inspector(p: InspectorProps) {
  return (
    <aside className="insp" id="insp" aria-label="Cue and song details">
      {p.block ? <CueDetails {...p} block={p.block} /> : <SongDetails {...p} />}
    </aside>
  );
}

function CueDetails({ block: b, why, grid, onTime, onLook, onDelete }: InspectorProps & { block: Block }) {
  const lane = LANES.find((l) => l.id === b.lane)!;
  const lenMs = b.endMs - b.startMs;
  const beatMs = grid ? MS_PER_MINUTE / grid.bpm : 0;
  return (
    <>
      <div className="ihead">
        <span className="sw" style={{ background: LANE_COLORS[b.lane] }} />
        <h3>{lane.name}</h3>
        <span className={b.by === 'ai' ? 'badge ai' : 'badge you'} id="ev-by">{b.by === 'ai' ? 'AI' : 'You'}</span>
      </div>
      <p className="hint top" id="ev-pad">{b.cue.name}{b.shot ? ' · one hit' : ''}</p>
      {why && <p className="hint warn" id="ev-why">{why}</p>}
      {b.by === 'ai' && <p className="hint">The AI wrote this cue. Change anything and it becomes yours.</p>}

      {/* Keyed by span: a draft typed for one cue must not land on the next one picked. */}
      <div className="two" key={b.span}>
        <TimeField
          id="ev-start" label="Starts at" value={formatClock(b.startMs)}
          hint="Minutes, seconds and thousandths. Press Enter to move it."
          badHint="Type a time like 01:23.450."
          onCommit={(t) => {
            const ms = parseClock(t);
            if (ms === null) return false;
            onTime(ms, null);
            return true;
          }}
        />
        {grid && (
          <TimeField
            id="ev-barbeat" label="Bar and beat" value={formatBarBeat(b.startMs, grid)}
            hint="Moves it to the start of that beat."
            badHint="Type a bar, a dot and a beat from 1 to 4, like 6.1."
            onCommit={(t) => {
              const ms = parseBarBeat(t, grid);
              if (ms === null) return false;
              onTime(ms, null);
              return true;
            }}
          />
        )}
        {!b.shot && (
          <TimeField
            id="ev-len" label={grid ? 'Length in beats' : 'Length in ms'}
            value={String(grid ? Math.round((lenMs / beatMs) * BEAT_DECIMALS) / BEAT_DECIMALS : Math.round(lenMs))}
            hint={grid ? 'Four beats is one bar.' : 'This song has no beat grid yet, so length is in milliseconds.'}
            badHint="Type a number, like 4 or 2.5."
            onCommit={(t) => {
              const n = parseAmount(t);
              if (n === null) return false;
              onTime(b.startMs, grid ? n * beatMs : n);
              return true;
            }}
          />
        )}
      </div>

      <h3 className="sub">Look</h3>
      <LookFields lane={b.lane} look={b.cue.look} idPrefix="ev-" onLook={onLook} />

      <div className="acts">
        <button className="btn danger" id="ev-del" onClick={onDelete}>Delete cue</button>
      </div>
      <p className="hint">Removes this cue from the take. Undo brings it back.</p>
    </>
  );
}

function SongDetails({ title, artist, doc, take, onForget, learn, onLearn, onWriteAi }: InspectorProps) {
  // ── Two-step forget ─────────
  const [armed, setArmed] = useState(false);
  const armTimer = useRef(0);
  const trackId = doc?.trackId ?? null;
  useEffect(() => {
    setArmed(false);
    return () => window.clearTimeout(armTimer.current);
  }, [trackId]);
  const onClick = (): void => {
    window.clearTimeout(armTimer.current);
    if (armed) {
      setArmed(false);
      onForget?.();
      return;
    }
    setArmed(true);
    armTimer.current = window.setTimeout(() => setArmed(false), FORGET_ARM_MS);
  };

  const n = doc?.sections.length ?? 0;
  return (
    <>
      <div className="ihead"><h3 id="insp-title">{title || 'No song yet'}</h3></div>
      {artist && <p className="hint top">{artist}</p>}
      <ul className="facts">
        <li><b>{doc?.bpm != null ? Math.round(doc.bpm * 10) / 10 : '—'}</b> BPM</li>
        <li><b>{n}</b> {n === 1 ? 'section' : 'sections'}</li>
        <li>{take ? <b>{take.name}</b> : 'No take yet'}</li>
      </ul>
      <p className="hint">Click a cue to change it, drag it to move it, or drag its ends to resize it. Double-click an empty spot in a lane to add one.</p>
      <label className="chk learn">
        <input type="checkbox" id="learn" checked={learn} onChange={(e) => onLearn(e.target.checked)} /> Learn while it plays
      </label>
      <p className="hint top">Saves each song's sections, tempo and beat as it plays, so the timeline can show them.</p>
      <div className="acts">
        <button className="btn" id="write-ai" disabled={!onWriteAi} onClick={() => onWriteAi?.()}>Write AI cues</button>
      </div>
      <p className="hint top">Turns the AI's show for this song's sections into cues you can edit, as a new take. If the song is playing, the new cues start from the next cue after where it is.</p>
      {!onWriteAi && <p className="hint warn" id="write-ai-why">Play the song once with Learn while it plays on first.</p>}
      <div className="acts">
        <button className="btn danger" id="tl-forget" disabled={!onForget} onClick={onClick}>
          {armed ? 'Click again to forget it' : 'Forget this song'}
        </button>
      </div>
      <p className="hint">Removes this song's takes, beat grid and sections. Undo can't bring them back.</p>
    </>
  );
}

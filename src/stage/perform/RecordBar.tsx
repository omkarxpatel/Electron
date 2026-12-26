import { useEffect, useRef, useState } from 'react';
import type { RecorderMode } from '../replay';
import type { SongsApi } from '../songStore';
import type { Take } from '../types';
import type { LiveShowState } from '../useLiveShow';

// ── Constants ─────────
const DELETE_ARM_MS = 3000;
const MODES: readonly (readonly [RecorderMode, string])[] = [['replace', 'Replace the take'], ['overdub', 'Add to the take']];

/** What a person pressed: one per span, so a tap reads as one cue, not its `on` and its `off`. */
function cueCount(t: Take): number {
  const spans = new Set<string>();
  for (const e of t.events) spans.add(e.span);
  return spans.size;
}

export interface RecordBarProps {
  show: LiveShowState;
  songs: SongsApi;
  mode: RecorderMode;
  onMode: (m: RecorderMode) => void;
  /** Starts or stops a take, as R does. */
  onRecord: () => void;
}

export function RecordBar({ show, songs, mode, onMode, onRecord }: RecordBarProps) {
  const trackId = show.time?.trackId ?? null;
  // A track id to keep the take under, and a length to clamp it to (the runtime checks the same).
  const can = trackId !== null && (show.time?.durationMs ?? 0) > 0;
  const rec = show.recording;
  const doc = trackId === null ? null : songs.doc(trackId);
  const activeId = doc?.activeTakeId ?? null;

  // ── Two-step delete ─────────
  const [armed, setArmed] = useState(false);
  const armTimer = useRef(0);
  useEffect(() => {
    setArmed(false);
    return () => window.clearTimeout(armTimer.current);
  }, [trackId, activeId]);
  const onDelete = (): void => {
    window.clearTimeout(armTimer.current);
    if (armed) {
      setArmed(false);
      if (trackId !== null && activeId !== null) songs.deleteTake(trackId, activeId);
      return;
    }
    setArmed(true);
    armTimer.current = window.setTimeout(() => setArmed(false), DELETE_ARM_MS);
  };

  // Two rows, like the stage picker: the pads under it are what is played, and must stay on screen.
  return (
    <div className="rec-bar">
      <div className="row">
        <button className="btn w" id="rec" aria-pressed={rec} disabled={!rec && !can} onClick={onRecord}>{rec ? 'Stop' : 'Record'}</button>
        <label className="vh" htmlFor="rec-mode">When you record</label>
        {/* Fixed once armed: the take was started as one or the other. */}
        <select id="rec-mode" value={mode} disabled={rec} onChange={(e) => onMode(e.target.value as RecorderMode)}>
          {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <p className="hint">Records every pad you press for this song. Press R to start or stop.</p>
      <p className="hint">Replace starts a new take, and the old one stays in the list. Add plays the take while you record over it.</p>
      {!rec && !can && <p className="hint warn" id="rec-why">Recording needs a song playing.</p>}
      {show.takeFull && <p className="hint warn" id="rec-full">This take is full (4000 cues).</p>}

      <div className="row take-row">
        <label className="vh" htmlFor="take">Take</label>
        {/* Not while recording: the take being recorded over must not change under it. */}
        <select
          id="take" value={activeId ?? ''} disabled={doc === null || rec}
          onChange={(e) => trackId !== null && songs.setActiveTake(trackId, e.target.value || null)}
        >
          <option value="">None: the AI and your pads only</option>
          {doc?.takes.map((t) => {
            const n = cueCount(t);
            return <option key={t.id} value={t.id}>{t.name} · {n} {n === 1 ? 'cue' : 'cues'}</option>;
          })}
        </select>
        <button className="btn danger" id="take-del" disabled={activeId === null || rec} onClick={onDelete}>
          {armed ? 'Click again to delete it' : 'Delete take'}
        </button>
      </div>
      <p className="hint">The take that plays whenever this song comes back.</p>
      {show.takeBlocked === 'version' && (
        <p className="hint warn" id="take-blocked">Your take was recorded on a different version of this song, so it isn't playing.</p>
      )}
      <p className="hint">Delete take removes the chosen take from this song. Pads it is playing have a ring around them. A dashed ring means an AI cue in the take is lighting that pad's kind of light.</p>
    </div>
  );
}

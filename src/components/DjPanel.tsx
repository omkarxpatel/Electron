import { useEffect, useState } from 'react';
import type { SpotifyTrack } from '../spotify/types';
import { usePlayback } from '../spotify/SpotifyProvider';
import { WEIGHT_ENERGY, WEIGHT_HARMONIC, WEIGHT_TEMPO, type HarmonicRelation, type MixScore } from '../audio/mixCompatibility';
import { RELATION_RUNGS } from '../dj/wheel';
import { camelotFor, keyLabel } from '../audio/musicalKey';
import { describeIntent } from '../dj/intent';
import { hitScanCap, type DjPick } from '../dj/useDjSuggestions';
import { pickSentence, type AutoStatus, type DjSession } from '../dj/useDjSession';
import { msUntilQueue, PICK_AFTER_MS } from '../dj/autoDj';
import { planSeam, styleLabel, switchInMs, type TransitionChoice, type TransitionStyle } from '../dj/transitions';
import { pickMediumImage, smallestImage } from '../shared/image';
import { formatDuration } from '../shared/format';
import { useTrackMenu } from '../spotify/useTrackMenu';
import type { OvernightLearner } from '../dj/useOvernightLearner';
import { LearnSheet } from './LearnSheet';
import { LearnStatus } from './LearnStatus';
import { DjAtWork, type AtWorkSources } from './DjAtWork';
import { DjHandover } from './DjHandover';
import { DjKeyWheel } from './DjKeyWheel';
import { DjMixControls } from './DjMixControls';
import { NowPlayingBar } from './NowPlayingBar';
import { DjAvatar, type DjMood } from './DjAvatar';

export type { LiveMeasurement } from '../dj/useDjSession';

/** How many runners-up are worth looking at beside the pick. Past a handful
 *  this stops being a recommendation and starts being the playlist again, in
 *  a new order. */
const RUNNERS_UP = 5;

/** What each term counts for, read from the scorer itself so the screen
 *  cannot drift from the maths it is explaining. */
const pctOf = (w: number) => `${Math.round(w * 100)}%`;
const WEIGHT_LABELS = { key: pctOf(WEIGHT_HARMONIC), tempo: pctOf(WEIGHT_TEMPO), energy: pctOf(WEIGHT_ENERGY) } as const;

interface Props {
  onBack: () => void;
  session: DjSession;
  onPlay: (track: SpotifyTrack) => void;
  learner: OvernightLearner;
  atWork: AtWorkSources;
  /** Filling the whole window rather than the EQ's half of it. */
  stage: boolean;
  onStage: (on: boolean) => void;
}

/** How a relation reads, and how far round the wheel it is, in words. The
 *  ladder beside it in each row is `RELATION_RUNGS` (src/dj/wheel.ts). */
function relationPhrase(relation: HarmonicRelation, steps: number | null): string {
  switch (relation) {
    case 'same':
      return 'same key';
    case 'relative':
      return 'relative key';
    case 'neighbour':
      return 'one step round';
    case 'near':
      return `${Math.abs(steps ?? 2)} steps round`;
    case 'clash':
      return 'keys pull apart';
    default:
      return 'key not measured';
  }
}

function tempoPhrase(deltaBpm: number | null): string {
  if (deltaBpm === null) return 'tempo not measured';
  const d = Math.round(deltaBpm);
  if (d === 0) return 'same tempo';
  return `${d > 0 ? '+' : '−'}${Math.abs(d)} BPM`;
}

function energyPhrase(energy: MixScore['energy']): string {
  if (energy.deltaLufs !== null) {
    const d = Math.round(energy.deltaLufs * 10) / 10;
    if (Math.abs(d) < 1) return 'about as loud';
    return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} LU ${d > 0 ? 'louder' : 'softer'}`;
  }
  const b = energy.deltaBrightnessDb;
  if (Math.abs(b) < 2) return 'similar tone';
  return b > 0 ? 'brighter' : 'warmer';
}

/**
 * The Camelot position, as the wheel draws it.
 *
 * The chip is the one piece of decoration in here that is also the data: a
 * DJ reads 8A and knows every key it will sit under. An unmeasured key gets
 * the same chip, hollow, so a gap in what the app has heard looks like a gap
 * rather than a bad match.
 */
function KeyChip({ camelot, size }: { camelot: string | null; size: 'deck' | 'row' }) {
  return (
    <span className="dj-key" data-size={size} data-known={camelot ? 'true' : 'false'} aria-hidden>
      {camelot ?? '·'}
    </span>
  );
}

/** Decode a stored key code into the label the wheel uses. */
function describeKey(key: number | null): { camelot: string; label: string } | null {
  if (key === null || !Number.isInteger(key) || key < 0 || key >= 24) return null;
  const tonic = key % 12;
  const mode = key >= 12 ? 'minor' : 'major';
  return { camelot: camelotFor(tonic, mode), label: keyLabel(tonic, mode) };
}

const artistsOf = (t: SpotifyTrack) => t.artists.map((a) => a.name).join(', ');

/**
 * Where the playing song is, ticking between polls. The poll is 1.5 s, so a
 * progress bar driven by it alone moves in visible jumps.
 */
function useProgress(): { ms: number; durationMs: number } {
  const { playback } = usePlayback();
  const [now, setNow] = useState(() => performance.now());
  const [anchor, setAnchor] = useState({ ms: 0, at: performance.now() });
  const playing = playback?.is_playing === true;
  useEffect(() => {
    setAnchor({ ms: playback?.progress_ms ?? 0, at: performance.now() });
  }, [playback?.progress_ms, playback?.item?.id]);
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(id);
  }, [playing]);
  const durationMs = playback?.item?.duration_ms ?? 0;
  const ms = Math.min(durationMs || Infinity, anchor.ms + (playing ? Math.max(0, now - anchor.at) : 0));
  return { ms, durationMs };
}

/** What the Up next deck says under the track: where Auto DJ is with it. */
function autoStatusLine(
  status: AutoStatus,
  progressMs: number,
  durationMs: number,
  style: TransitionStyle | null,
  outroMs: number,
): string {
  switch (status.kind) {
    case 'listening': {
      const left = PICK_AFTER_MS - progressMs;
      return left > 1000 ? `Listening · picks in ${formatDuration(left)}` : 'Listening';
    }
    case 'picked': {
      const left = msUntilQueue(progressMs, durationMs);
      return left !== null ? `Picked · queues in ${formatDuration(left)}` : 'Picked · queuing now';
    }
    case 'queueing':
      return 'Queuing…';
    case 'queued': {
      const switchIn = switchInMs(progressMs, durationMs);
      if (style && switchIn <= outroMs && switchIn > -2000) return `Mixing · ${styleLabel(style)}`;
      return `Queued · plays next · ${styleLabel(style)}`;
    }
    case 'blocked':
      return status.reason;
    case 'error':
      return status.message;
    case 'off':
      return 'Best fit right now';
  }
}

/** The host card with Auto DJ off: why the deck shows the song it does
 *  (upNextPick). It said "Showing the best fit" whatever it showed, over Mix
 *  now's pick, Auto DJ's pick left queued, or a song queued earlier. */
function offStatus(from: DjSession['upNextFrom'], hasPick: boolean): string {
  switch (from) {
    case 'mix':
      return 'Auto DJ is off. Mixing into the next song.';
    case 'plan':
      return "Auto DJ is off. Its last pick is in Spotify's queue.";
    case 'queued':
      return "Auto DJ is off. This song is in Spotify's queue.";
    case 'auto':
    case 'best':
      return hasPick ? 'Auto DJ is off. Showing the best fit.' : 'Auto DJ is off.';
  }
}

export function DjPanel({ onBack, session, onPlay, learner, atWork, stage, onStage }: Props) {
  // Suggestions are computed, not a list you can edit — no source to remove
  // from. The row keeps its own button; the menu adds the rest.
  const trackMenu = useTrackMenu();
  const [learnOpen, setLearnOpen] = useState(false);
  const progress = useProgress();
  const learnBusy =
    learner.state.kind === 'running' || learner.state.kind === 'paused' || learner.state.kind === 'ending';

  const { state, from, currentTrack, auto } = session;
  const nowKey = describeKey(from?.key ?? null);
  const picks = state.kind === 'ready' ? state.picks : [];

  // The Up next deck. With Auto DJ on it is the DJ's own pick; off, it is the
  // best fit right now, with a button to queue it — the same screen either
  // way, so turning Auto DJ on changes who presses the button and nothing
  // else. The session says which song that is (upNextPick): a Mix now's own
  // pick while it runs, and a pick already in Spotify's queue over the
  // ranking, so the deck, the handover view and the wheel show the song that
  // is coming rather than one the ranking moved to since.
  const next: DjPick | null = session.upNext;
  const nextKey = describeKey(next?.profile.key ?? null);
  const sentence = next ? pickSentence(next) : null;
  const runnersUp = picks.filter((p) => p.track.id !== next?.track.id).slice(0, RUNNERS_UP);
  const manualStatus = next ? session.queued[next.track.id] : undefined;
  // In Spotify's queue and not yet played, as the session recorded it when
  // Spotify answered. A per-song mark here was never cleared: a song queued
  // once stayed "Up next" and refused Queue for the rest of the session,
  // long after it had played.
  const inSpotifyQueue = (id: string): boolean => session.appQueued.includes(id);
  const nextQueued = next !== null && inSpotifyQueue(next.track.id);
  // Only while the deck shows Auto DJ's pick: a song already queued ahead of
  // it is shown instead, and Swap would change a pick nobody can see.
  const canSwap = auto.on && auto.status.kind === 'picked' && next?.track.id === auto.pick?.track.id;
  const committed = auto.status.kind === 'queued' || auto.status.kind === 'queueing';

  // One rule for the row's button and the wheel's dot. A canvas click does
  // not go through a button's `disabled`, so without this a dot would queue
  // a song that is already queued or pending, or swap in a pick after one
  // was committed.
  const isChoosable = (pick: DjPick): boolean => {
    // Mix now is queueing its pick, or asking Spotify whether it arrived. A
    // song queued now can land ahead of it, and the skip, its outro built
    // for the pick, plays that one instead.
    if (session.mixNowState.kind === 'queueing') return false;
    // A song the app queued earlier plays next (upNextFrom), and Spotify
    // cannot take it back. With Auto DJ on, Pick set a pick the deck was not
    // showing and the seam was built for; off, Queue put a second song behind
    // it to be mixed into while the first one came in.
    if (session.upNextFrom === 'queued') return false;
    if (auto.on) return !committed;
    return session.queued[pick.track.id] !== 'pending' && !inSpotifyQueue(pick.track.id);
  };
  const choosePick = (pick: DjPick): void => {
    if (!isChoosable(pick)) return;
    if (auto.on) auto.choose(pick);
    else void session.queueNow(pick, pickSentence(pick));
  };

  // Which song the pointer is on, in the list or on the wheel.
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const shownIds = [next?.track.id, ...runnersUp.map((p) => p.track.id)];
  // A track that left the list (a new song changed the ranking) must not
  // leave a dot or row lit for something no longer there.
  useEffect(() => {
    if (hoveredId !== null && !shownIds.includes(hoveredId)) setHoveredId(null);
  });

  const outroMs = auto.style ? planSeam(auto.style, from?.bpm ?? null).outroMs : 0;
  const statusText = (s: AutoStatus) => autoStatusLine(s, progress.ms, progress.durationMs, auto.style, outroMs);
  const { playback, savedCurrent, toggleSaveCurrent } = usePlayback();

  // The avatar's mood, from the same facts the status line reads: the voice
  // is playing, the outro window autoStatusLine calls "Mixing" is open, or
  // Auto DJ is still listening before it picks.
  const switchIn = switchInMs(progress.ms, progress.durationMs);
  const mixing = auto.status.kind === 'queued' && auto.style !== null && switchIn <= outroMs && switchIn > -2000;
  const mood: DjMood =
    session.voiceState.kind === 'speaking'
      ? 'speak'
      : mixing
        ? 'mix'
        : auto.on && auto.status.kind === 'listening'
          ? 'listen'
          : 'idle';
  // Only what the DJ is saying, or doing to the sound, goes in the bubble;
  // listening is already the status line under it.
  const moodLine = mood === 'speak' ? (session.spoken ?? '') : mood === 'mix' ? mixLine(auto.style) : '';
  const nowArt = pickMediumImage(currentTrack?.album?.images);
  const nextArt = pickMediumImage(next?.track.album?.images);
  const pct = progress.durationMs > 0 ? Math.min(100, (progress.ms / progress.durationMs) * 100) : 0;

  // Esc shrinks the stage before it closes the panel. Capture phase on the
  // window, so this runs ahead of the panel's own Esc-to-close listener and
  // can stop it: one Esc should undo one step, not both.
  useEffect(() => {
    if (!stage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onStage(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stage, onStage]);

  return (
    <div className="dj-wrap" data-auto={auto.on ? 'true' : 'false'} data-stage={stage ? 'true' : 'false'}>
      {trackMenu.node}
      <div className="dj-topbar">
        <button type="button" className="sp-overlay-back" onClick={onBack}>
          ← Library
        </button>
        <span className="dj-topbar-end">
        <button
          type="button"
          className="dj-stage-btn"
          aria-pressed={stage}
          onClick={() => onStage(!stage)}
          title={stage ? 'Back to the panel (Esc)' : 'Fill the window with the DJ'}
        >
          <IconStage shrink={stage} />
          {stage ? 'Shrink' : 'Expand'}
        </button>
        <button
          type="button"
          className="dj-auto"
          aria-pressed={auto.on}
          onClick={() => auto.setOn(!auto.on)}
          title={
            auto.on
              ? 'Auto DJ picks and queues every next song. Click to take over.'
              : 'Let the DJ pick and queue every next song by itself'
          }
        >
          <span className="dj-auto-dot" aria-hidden />
          Auto DJ
          <span className="dj-auto-state">{auto.on ? 'On' : 'Off'}</span>
        </button>
        </span>
      </div>

      <div className="dj-top">
      <section className="dj-stage" aria-label="Now playing and up next">
        <div className="dj-deck2" data-role="now">
          <span className="dj-deck2-label">Now playing</span>
          <div className="dj-deck2-body">
            {nowArt ? <img className="dj-deck2-art" src={nowArt} alt="" draggable={false} /> : <div className="dj-deck2-art dj-art-empty" />}
            <div className="dj-deck2-text">
              <span className={`dj-deck2-name${stage && currentTrack ? ' has-like' : ''}`}>
                <span className="dj-deck2-title">{currentTrack ? currentTrack.name : 'Nothing playing'}</span>
                {stage && currentTrack && (
                  // The player's own like button is hidden on the stage and
                  // lives here, beside the title it applies to.
                  <button
                    type="button"
                    className="dj-like"
                    onClick={toggleSaveCurrent}
                    disabled={savedCurrent === null}
                    aria-pressed={!!savedCurrent}
                    aria-label={savedCurrent ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
                    title={savedCurrent ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
                  >
                    <IconHeart filled={!!savedCurrent} />
                  </button>
                )}
              </span>
              <span className="dj-deck2-artist">{currentTrack ? artistsOf(currentTrack) : 'Start a song in Spotify'}</span>
              <span className="dj-deck2-facts">
                <KeyChip camelot={nowKey?.camelot ?? null} size="row" />
                <span>{from?.bpm != null ? `${Math.round(from.bpm)} BPM` : 'tempo —'}</span>
                <span className="dj-dot" aria-hidden>·</span>
                <span>{nowKey ? nowKey.label : 'key not measured'}</span>
              </span>
            </div>
          </div>
          {stage ? (
            // The stage takes the player bar away, so its controls live here
            // instead: the same component, so seeking, volume, shuffle modes
            // and the like button behave exactly as they do in the bar.
            <div className="dj-transport">
              <NowPlayingBar />
            </div>
          ) : (
            <>
              <div className="dj-progress" aria-hidden>
                <span className="dj-progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="dj-progress-time">
                {formatDuration(progress.ms)} / {formatDuration(progress.durationMs)}
              </span>
            </>
          )}
        </div>

        <DjHandover
          sources={atWork}
          seamInfoRef={session.seamInfoRef}
          mix={session.mix}
          progressMs={progress.ms}
          durationMs={progress.durationMs}
          playing={playback?.is_playing === true}
          trackId={currentTrack?.id ?? null}
          incoming={next}
          bpm={from?.bpm ?? null}
          score={next ? next.result.score : null}
        />

        <div className="dj-deck2" data-role="next" data-status={auto.status.kind}>
          {/* "Best next" only while it is a suggestion: a song queued or
              being mixed into is next whatever the ranking now says. */}
          <span className="dj-deck2-label">{auto.on || session.upNextFrom !== 'best' ? 'Up next' : 'Best next'}</span>
          <div className="dj-deck2-body">
            {nextArt ? <img className="dj-deck2-art" src={nextArt} alt="" draggable={false} /> : <div className="dj-deck2-art dj-art-empty" />}
            <div className="dj-deck2-text">
              <span className="dj-deck2-name">{next ? next.track.name : auto.on ? 'Choosing…' : 'No pick yet'}</span>
              <span className="dj-deck2-artist">{next ? artistsOf(next.track) : ' '}</span>
              <span className="dj-deck2-facts">
                <KeyChip camelot={nextKey?.camelot ?? null} size="row" />
                <span>{next?.profile.bpm != null ? `${Math.round(next.profile.bpm)} BPM` : 'tempo —'}</span>
                <span className="dj-dot" aria-hidden>·</span>
                <span>{nextKey ? nextKey.label : 'key not measured'}</span>
              </span>
              <div className="dj-next-actions">
                {auto.on ? (
                  <button type="button" className="dj-queue-btn" onClick={auto.swap} disabled={!canSwap} title="Drop this pick for the next best">
                    Swap
                  </button>
                ) : (
                  next &&
                  sentence && (
                    <button
                      type="button"
                      className="dj-queue-btn"
                      onClick={() => {
                        if (isChoosable(next)) void session.queueNow(next, sentence);
                      }}
                      disabled={!isChoosable(next)}
                    >
                      {nextQueued ? 'Queued' : manualStatus === 'pending' ? '…' : 'Queue'}
                    </button>
                  )
                )}
                {!auto.on && !nextQueued && typeof manualStatus === 'string' && manualStatus !== 'pending' && (
                  <span className="dj-next-error">{manualStatus}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <DjMixControls
          mix={session.mix}
          // The same pick the Up next deck shows: mixNow refuses any other.
          onMixNow={() => {
            if (next) void session.mixNow(next);
          }}
          mixNowBlocked={session.mixNowBlocked}
          mixNowState={session.mixNowState}
          sources={atWork}
        />
      </section>

      {/* The DJ gets a card of its own, apart from the songs it is choosing
          between: what it is doing, what it is saying, and where Auto DJ is
          with the next song. Beside the decks, the face read as part of the
          Up next song. */}
      <aside className="dj-host-card" data-mood={mood} data-auto={auto.on ? 'true' : 'false'} data-status={auto.status.kind} aria-label="The AI DJ">
        <div className="dj-host-head">
          <h3 className="dj-why-title">AI DJ</h3>
          <span className="dj-host-mood">{MOOD_TEXT[mood]}</span>
        </div>
        <DjAvatar mood={mood} audio={atWork} beatS={from?.bpm ? 60 / from.bpm : null} />
        <p className="dj-host-line" aria-live="polite">
          {moodLine}
        </p>
        <p className="dj-host-status">{auto.on ? statusText(auto.status) : offStatus(session.upNextFrom, next !== null)}</p>
      </aside>
      </div>

      <DjAtWork sources={atWork} style={auto.on ? auto.style : null} autoOn={auto.on} hasPick={!!next} />

      <div className="dj-body">
        <div className="dj-main">
          <section className="dj-why" aria-label="Why this one">
            <h3 className="dj-why-title">Why this one</h3>
            <p className="dj-why-sentence">
              {sentence ??
                (auto.on && auto.status.kind === 'listening' && picks.length > 0
                  ? // Auto DJ waits 20 s into a song before it picks; saying
                    // nothing had been heard then contradicted the "Heard 39
                    // of 39" right beside it.
                    'Listening to this song first. The pick comes 20 seconds in.'
                  : state.kind === 'ready'
                    ? 'Nothing here has been heard yet. Learn playlists fills this in.'
                    : 'Waiting for something to compare against.')}
            </p>
            {next && (
              <div className="dj-meters">
                <Meter
                  label="Key"
                  weight={WEIGHT_LABELS.key}
                  value={next.result.known.harmonic ? next.result.harmonic.score : null}
                  text={relationPhrase(next.result.known.harmonic ? next.result.harmonic.relation : 'unknown', next.result.harmonic.steps)}
                />
                <Meter
                  label="Tempo"
                  weight={WEIGHT_LABELS.tempo}
                  value={next.result.known.tempo ? next.result.tempo.score : null}
                  text={tempoPhrase(next.result.tempo.deltaBpm)}
                />
                <Meter
                  label="Energy"
                  weight={WEIGHT_LABELS.energy}
                  value={next.result.known.energy ? next.result.energy.score : null}
                  text={energyPhrase(next.result.energy)}
                />
              </div>
            )}
            {next && auto.on && (
              <p className="dj-why-handover">
                <span className="dj-why-handover-label">Hands over with</span>
                <span className="dj-why-handover-style">{styleLabel(auto.style)}</span>
                <span className="dj-why-handover-note">{handoverNote(auto.style, from?.bpm ?? null)}</span>
              </p>
            )}
          </section>

          {session.spoken && (
            <div className="dj-said">
              {/* Shown as well as spoken, always. If the voice could not play —
                  the user is listening to Spotify directly, or `say` failed —
                  this is the whole of the commentary rather than a caption. */}
              <span className="dj-said-label">The DJ said</span>
              <p className="dj-said-text">{session.spoken}</p>
              {session.voiceState.kind === 'unavailable' && (
                <p className="dj-said-note">{session.voiceState.reason}.</p>
              )}
            </div>
          )}

          <div className="dj-controls">
            <select
              className="dj-source"
              value={session.sourceValue}
              onChange={(e) => session.setSourceId(e.target.value)}
              aria-label="Where to pick from"
            >
              <option value="">Pick a playlist or folder…</option>
              {session.folderSources.length > 0 && (
                <optgroup label="Folders">
                  {session.folderSources.map((f) => (
                    <option key={f.id} value={`folder:${f.id}`}>
                      {f.label} ({f.playlists.length} playlists)
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Playlists">
                {session.playlists.map((p) => (
                  <option key={p.id} value={`playlist:${p.id}`}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <input
              type="text"
              className="dj-request-input"
              value={session.request}
              placeholder="something chill · pick up the energy · keep it in this key"
              onChange={(e) => session.setRequest(e.target.value)}
              aria-label="What are you after"
            />
            <select
              className="dj-source dj-transition"
              value={session.transition}
              onChange={(e) => session.setTransition(e.target.value as TransitionChoice)}
              aria-label="How Auto DJ hands one song to the next"
              title="How Auto DJ hands one song to the next. Turn crossfade off in Spotify: the DJ does its own."
            >
              <option value="auto">Auto transition</option>
              <option value="fade">Fade</option>
              <option value="filter">Filter sweep</option>
              <option value="echo">Echo out</option>
              <option value="off">Straight cut</option>
            </select>
            <button
              type="button"
              className="dj-speak"
              onClick={() => session.setSpeakEnabled(!session.speakEnabled)}
              aria-pressed={session.speakEnabled}
              title={session.speakEnabled ? 'Reads each pick aloud' : 'Picks are shown, not spoken'}
            >
              <IconSpeak muted={!session.speakEnabled} />
              Speak it
            </button>
            <button
              type="button"
              className="dj-speak"
              onClick={() => setLearnOpen(true)}
              disabled={learnBusy}
              title="Silently play slices of the songs in playlists you tick, so the DJ learns them"
            >
              Learn playlists
            </button>
          </div>

          <LearnStatus learner={learner} />
          {learnOpen && <LearnSheet learner={learner} playlists={session.playlists} onClose={() => setLearnOpen(false)} />}

          {session.request.trim() !== '' && state.kind === 'ready' && (
            <div className="dj-intent" data-understood={state.intent.empty ? 'false' : 'true'}>
              {state.intent.empty
                ? "Didn't catch that — try faster, slower, chill, more energy, brighter, or keep it in this key."
                : describeIntent(state.intent)}
            </div>
          )}
        </div>

        <aside className="dj-side" aria-label="Also in the running">
          <header className="dj-side-head">
            <h3 className="dj-why-title">Also in the running</h3>
            {state.kind === 'ready' && (
              <span className="dj-coverage-text">
                {/* Said plainly and always. Only tracks the app has heard can
                    be ranked, so a thin pool is the honest explanation for a
                    thin suggestion. */}
                Heard <strong>{state.coverage.heard}</strong> of {state.coverage.total}
                {state.coverage.heard > 0 && <> · {state.coverage.measured} with key and tempo</>}
                {hitScanCap(state.coverage) && <> · stopped at the first {state.coverage.total}</>}
              </span>
            )}
          </header>

          {state.kind === 'idle' && (
            <p className="dj-side-empty">
              {state.reason === 'no-source'
                ? 'Choose a playlist or a folder to pick from.'
                : state.reason === 'nothing-playing'
                  ? 'Start something playing and I can suggest what follows it.'
                  : "I haven't heard this song yet. Give it a few seconds."}
            </p>
          )}
          {state.kind === 'scanning' && <p className="dj-side-empty">Reading the playlist… {state.found || ''}</p>}
          {state.kind === 'error' && <p className="dj-side-empty">Couldn't read that source: {state.message}</p>}
          {state.kind === 'ready' && runnersUp.length === 0 && (
            <p className="dj-side-empty">Nothing else here has been heard yet.</p>
          )}

          <div className="dj-side-body">
          {state.kind === 'ready' && (
            <DjKeyWheel
              nowKey={from?.key ?? null}
              pick={next}
              runners={runnersUp}
              hoveredId={hoveredId}
              onHover={setHoveredId}
              onChoose={choosePick}
              canChoose={isChoosable}
              sources={atWork}
            />
          )}
          {runnersUp.length > 0 && (
            <ul className="dj-list">
              {runnersUp.map((pick) => {
                const key = describeKey(pick.profile.key);
                const rowSentence = pickSentence(pick);
                const status = session.queued[pick.track.id];
                const thumb = smallestImage(pick.track.album?.images);
                const relation = pick.result.known.harmonic ? pick.result.harmonic.relation : 'unknown';
                const rungs = RELATION_RUNGS[relation];
                return (
                  <li
                    key={pick.track.id}
                    className="dj-row"
                    data-relation={relation}
                    data-hover={hoveredId === pick.track.id ? 'true' : 'false'}
                    onMouseEnter={() => setHoveredId(pick.track.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onFocus={() => setHoveredId(pick.track.id)}
                    onBlur={() => setHoveredId(null)}
                  >
                    <span className="dj-ladder" aria-hidden>
                      {[4, 3, 2, 1].map((rung) => (
                        <span key={rung} className="dj-rung" data-lit={rung <= rungs ? 'true' : 'false'} />
                      ))}
                    </span>
                    <button
                      type="button"
                      className="dj-row-main"
                      onClick={() => onPlay(pick.track)}
                      onContextMenu={(e) => trackMenu.open(pick.track, e)}
                      title={rowSentence}
                    >
                      {thumb ? (
                        <img className="sp-track-thumb" src={thumb} alt="" loading="lazy" draggable={false} />
                      ) : (
                        <div className="sp-track-thumb sp-track-thumb-fallback" />
                      )}
                      <KeyChip camelot={key?.camelot ?? null} size="row" />
                      <span className="dj-row-text">
                        <span className="sp-track-name">{pick.track.name}</span>
                        <span className="sp-track-artists">{artistsOf(pick.track)}</span>
                      </span>
                      <span className="dj-row-fit">
                        <span className="dj-fit-key">{relationPhrase(relation, pick.result.harmonic.steps)}</span>
                        <span className="dj-fit-tempo">{tempoPhrase(pick.result.tempo.deltaBpm)}</span>
                      </span>
                    </button>
                    {auto.on ? (
                      <button
                        type="button"
                        className="dj-queue-btn"
                        onClick={() => choosePick(pick)}
                        disabled={!isChoosable(pick)}
                        title={committed ? 'A pick is already queued for this song' : 'Make this the next song'}
                      >
                        Pick
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="dj-queue-btn"
                        onClick={() => choosePick(pick)}
                        disabled={!isChoosable(pick)}
                        title={rowSentence}
                      >
                        {inSpotifyQueue(pick.track.id) ? 'Queued' : status === 'pending' ? '…' : 'Queue'}
                      </button>
                    )}
                    {!inSpotifyQueue(pick.track.id) && typeof status === 'string' && status !== 'pending' && (
                      <span className="dj-row-error">{status}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Why that transition, in a phrase: what it does to the outgoing song. */
function handoverNote(style: TransitionStyle | null, bpm: number | null): string {
  switch (style) {
    case 'echo':
      return bpm ? `the last bar repeats on the beat, ${Math.round(bpm)} BPM, under the next song` : 'the last bar repeats under the next song';
    case 'filter':
      return 'the bass and body drain out of it first, then return on the next song';
    case 'fade':
      return 'the outgoing song fades as the next one rises';
    default:
      return 'Spotify moves straight on';
  }
}

/**
 * One term of the score: its weight, how well this pick does on it, and the
 * fact behind that. A null value is drawn hollow — not measured is not the
 * same claim as a poor match.
 */
function Meter({ label, weight, value, text }: { label: string; weight: string; value: number | null; text: string }) {
  return (
    <div className="dj-meter" data-known={value === null ? 'false' : 'true'}>
      <span className="dj-meter-head">
        <span className="dj-meter-label">{label}</span>
        <span className="dj-meter-weight">{weight}</span>
      </span>
      <span className="dj-meter-bar" aria-hidden>
        <span className="dj-meter-fill" style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
      </span>
      <span className="dj-meter-text">{text}</span>
    </div>
  );
}

const MOOD_TEXT: Record<DjMood, string> = {
  idle: 'Waiting',
  listen: 'Listening',
  speak: 'Speaking',
  mix: 'Mixing',
};

/** What the avatar says while a handover runs: what the outgoing song is
 *  going through, in a few words. */
function mixLine(style: TransitionStyle | null): string {
  switch (style) {
    case 'echo':
      return 'Echo out, on the beat.';
    case 'filter':
      return 'Draining the bass out.';
    case 'fade':
      return 'Fading across.';
    default:
      return '';
  }
}

function IconHeart({ filled }: { filled: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
      <path d="M12 20.5s-7.5-4.6-9.6-9.2C.9 8 3 4.5 6.5 4.5c2 0 3.5 1.2 5.5 3.3 2-2.1 3.5-3.3 5.5-3.3 3.5 0 5.6 3.5 4.1 6.8-2.1 4.6-9.6 9.2-9.6 9.2z" />
    </svg>
  );
}

/** Corner arrows out to expand, in to shrink. */
function IconStage({ shrink }: { shrink: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {shrink ? (
        <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
      ) : (
        <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
      )}
    </svg>
  );
}

/**
 * Speaker, with the waves struck through when commentary is off. One glyph
 * carrying both states, so the toggle doesn't need a label change to say
 * which way it is set.
 */
function IconSpeak({ muted }: { muted: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M16 9l5 6M21 9l-5 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 6a9 9 0 0 1 0 12" />
        </>
      )}
    </svg>
  );
}

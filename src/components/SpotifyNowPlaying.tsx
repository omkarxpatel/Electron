import { memo, useEffect, useRef, useState } from 'react';
import { useRenderCount } from '../perf';
import type { SpotifyPlaybackState, SpotifyImage } from '../spotify/types';
import { formatDuration as formatTime } from '../shared/format';
import { requestOverlayNav } from '../spotify/navigation';
import { shouldRestartTrack } from '../spotify/useSpotify';
import { useFrameBudget } from '../hooks/frameBudget';
import { frameDue } from '../state/quality';
import { seekPending } from '../state/heardPlayback';

interface Props {
  playback: SpotifyPlaybackState | null;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (ms: number) => void;
  setVolume: (percent: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleSaveCurrent: () => void;
  savedCurrent: boolean | null;
  /** Spotify's own play state, for the play/pause icon only. `playback` is
   *  what is being heard; togglePlay decides from the live state, so an icon
   *  that followed the heard one would still read "pause" for D seconds after
   *  a pause and a second press would resume playback. */
  livePlaying: boolean;
  /** When the heard snapshot arrived, to tell if a seek has been heard yet. */
  heardReceivedAtMs: number;
  /** How far behind Spotify the sound is. 0 with Stems closed. */
  delayMs: number;
  /** The playing track isn't in the playlist that's open — i.e. Smart Shuffle
   *  spliced it in. Computed by NowPlayingBar, which has the track list. */
  suggested: boolean;
  /** Right-click on the now-playing item. The menu itself is built and
   *  rendered by NowPlayingBar, which has the contexts it needs; this
   *  component stays presentational. */
  onTrackContextMenu?: (e: React.MouseEvent) => void;
}

// Selects by measured area rather than relying on Spotify's image ordering,
// which this file has never trusted. `pickSmallestImage` used to take the
// smallest of them; the art is now bigger than the ~64px entry Spotify puts
// last, so it asks for the smallest one that is still big enough to render
// sharp, and only falls back to the largest available when none is.
function pickArtAtLeast(images: SpotifyImage[], minPx: number): SpotifyImage | null {
  if (!images || images.length === 0) return null;
  let best: SpotifyImage | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  let largest: SpotifyImage = images[0];
  let largestArea = -1;
  for (const img of images) {
    // A missing dimension is treated as big enough rather than as infinite:
    // Spotify omits width/height on some covers, and calling those unusable
    // would drop the only image we have.
    const w = img.width ?? minPx;
    const h = img.height ?? minPx;
    const area = w * h;
    if (area > largestArea) {
      largestArea = area;
      largest = img;
    }
    if (w >= minPx && h >= minPx && area < bestArea) {
      bestArea = area;
      best = img;
    }
  }
  return best ?? largest;
}

// The restart-vs-previous rule itself lives in useSpotify, so the tray, the
// notch HUD and the arrow keys apply the same one. A second click within
// DOUBLE_CLICK_MS overrides it and goes back regardless — the mouse-only
// escape hatch for "no, I really did mean the previous track".
const DOUBLE_CLICK_MS = 400;
// Ignore polling for this long after a commit so the slider doesn't snap to a
// stale value while Spotify catches up.
const POLL_LOCKOUT_MS = 1100;

export type ShuffleMode = 'off' | 'on' | 'smart';

const RESTRICTED_HINT = 'Spotify is blocking this right now — it refuses the command in this context';

const SHUFFLE_TITLE: Record<ShuffleMode | 'blocked', string> = {
  off: 'Playing in order — click to shuffle',
  on: 'Shuffle on — click to play in order',
  // Deliberately says where it came from: we can read Smart Shuffle but the
  // Web API has no way to set it, so promising a click would switch it on
  // would be a lie.
  smart: 'Smart Shuffle — shuffled with suggested tracks. Turn it on or off in the Spotify app; clicking here plays in order',
  blocked: RESTRICTED_HINT,
};

export const SpotifyNowPlaying = memo(SpotifyNowPlayingImpl);

function SpotifyNowPlayingImpl({
  playback,
  togglePlay,
  next,
  previous,
  seek,
  setVolume,
  toggleShuffle,
  cycleRepeat,
  toggleSaveCurrent,
  savedCurrent,
  livePlaying,
  heardReceivedAtMs,
  delayMs,
  suggested,
  onTrackContextMenu,
}: Props) {
  useRenderCount('SpotifyNowPlaying');
  const duration = playback?.item?.duration_ms ?? 0;
  const isPlaying = !!playback?.is_playing;

  // Three display states, two settable ones. Smart Shuffle can only be read
  // (see SpotifyPlaybackState.smart_shuffle), so a click cycles off <-> on
  // and Smart Shuffle simply renders when Spotify reports it.
  const shuffleMode: ShuffleMode = playback?.smart_shuffle
    ? 'smart'
    : playback?.shuffle_state
      ? 'on'
      : 'off';
  // Spotify answers a disallowed toggle with 403 "Restriction violated". The
  // old button fired anyway, lit up optimistically, then snapped back when the
  // rollback landed — indistinguishable from a broken control. Read the flag
  // instead. It clears on its own, so the button re-enables without a reload.
  const disallows = playback?.actions?.disallows;
  const shuffleBlocked = disallows?.toggling_shuffle === true;
  const repeatBlocked =
    disallows?.toggling_repeat_context === true || disallows?.toggling_repeat_track === true;

  /* ── Progress slider runs UNCONTROLLED, same pattern as the volume slider.
   *    The progress ms is stored in a ref; a RAF loop (only while playing)
   *    mutates the input's value + the elapsed-time text + the --fill CSS var
   *    directly on the DOM. No React render per tick → no cascading re-renders
   *    on the rest of the player bar (album art, transport buttons, etc.). */
  const progressInputRef = useRef<HTMLInputElement>(null);
  const elapsedTimeRef = useRef<HTMLSpanElement>(null);
  const localProgressRef = useRef<number>(playback?.progress_ms ?? 0);
  const draggingRef = useRef<boolean>(false);
  const seekLockUntilRef = useRef<number>(0);
  const lastPrevClickRef = useRef<number>(0);
  // Where the last in-app seek was aimed, kept while Stems delays the sound.
  const [seekMark, setSeekMark] = useState<{ targetMs: number; sentAtMs: number } | null>(null);

  /* Volume slider — also uncontrolled. */
  const volumeInputRef = useRef<HTMLInputElement>(null);
  const volumePercentRef = useRef<HTMLSpanElement>(null);
  const volumeDraggingRef = useRef<boolean>(false);
  const volumeLockUntilRef = useRef<number>(0);

  // Apply a progress value to the slider DOM. Called by both the RAF loop and
  // the poll-sync effect; centralizing here means the rules (max clamp, fill,
  // text) live in one place.
  const applyProgressToDom = (ms: number): void => {
    localProgressRef.current = ms;
    const clamped = duration > 0 ? Math.min(ms, duration) : ms;
    const input = progressInputRef.current;
    if (input) {
      input.value = String(clamped);
      const pct = duration > 0 ? (clamped / duration) * 100 : 0;
      input.style.setProperty('--fill', `${pct}%`);
    }
    if (elapsedTimeRef.current) {
      elapsedTimeRef.current.textContent = formatTime(clamped);
    }
  };

  // Sync to authoritative poll value unless dragging or just-after-seek.
  useEffect(() => {
    if (draggingRef.current) return;
    if (Date.now() < seekLockUntilRef.current) return;
    if (playback?.progress_ms != null) {
      applyProgressToDom(playback.progress_ms);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback?.progress_ms, duration]);

  // RAF-driven progress tick. Wakes on every display refresh while playing;
  // reads/writes DOM directly with zero React state changes. Auto-suspends
  // when paused, and when nobody can see the window: it was the one loop
  // App's `active` never reached, so a covered window kept repainting at
  // 120 Hz for a progress bar. The next poll puts the bar right on return.
  const { active: visualsActive, frameCapHz } = useFrameBudget();
  const frameCapHzRef = useRef(frameCapHz);
  frameCapHzRef.current = frameCapHz;
  useEffect(() => {
    if (!isPlaying || !visualsActive) return;
    let rafId = 0;
    let lastTick = performance.now();
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const now = performance.now();
      // Progress advances by elapsed time, so skipping frames only lowers
      // the rate. frameDue, not a bare comparison: see FRAME_CAP_SLACK_MS.
      if (!frameDue(now, lastTick, frameCapHzRef.current)) return;
      const dt = now - lastTick;
      lastTick = now;
      if (draggingRef.current) return;
      if (Date.now() < seekLockUntilRef.current) return;
      const max = duration > 0 ? duration : localProgressRef.current + dt;
      const next = Math.min(localProgressRef.current + dt, max);
      applyProgressToDom(next);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, duration, visualsActive]);

  // Volume poll-sync (unchanged behavior).
  useEffect(() => {
    if (volumeDraggingRef.current) return;
    if (Date.now() < volumeLockUntilRef.current) return;
    const v = playback?.device?.volume_percent;
    if (v == null) return;
    const input = volumeInputRef.current;
    if (input) {
      input.value = String(v);
      input.style.setProperty('--fill', `${v}%`);
    }
    if (volumePercentRef.current) {
      volumePercentRef.current.textContent = `${v}%`;
    }
  }, [playback?.device?.volume_percent]);

  const track = playback?.item ?? null;
  // 128px minimum for a 64px box on a 2x display. Spotify's smallest entry is
  // ~64px, which was fine at the old 48px and upscales visibly at 64.
  const albumImage = track ? pickArtAtLeast(track.album.images, 128) : null;
  const currentVolume = playback?.device?.volume_percent ?? 50;

  const commitSeek = (): void => {
    const v = Number(progressInputRef.current?.value ?? localProgressRef.current);
    if (delayMs > 0) {
      // The old spot plays out for D more seconds. Moving the thumb to the
      // target now would show a position nobody is hearing, then snap back
      // when the next poll lands and invite a second seek. Leave the thumb on
      // the heard position and mark the target until it is heard.
      seek(v);
      setSeekMark({ targetMs: v, sentAtMs: Date.now() });
      draggingRef.current = false;
      return;
    }
    seekLockUntilRef.current = Date.now() + POLL_LOCKOUT_MS;
    seek(v);
    localProgressRef.current = v;
    draggingRef.current = false;
  };

  const onProgressInput = (e: React.ChangeEvent<HTMLInputElement>): void => {
    draggingRef.current = true;
    const v = Number(e.currentTarget.value);
    const pct = duration > 0 ? (Math.min(v, duration) / duration) * 100 : 0;
    e.currentTarget.style.setProperty('--fill', `${pct}%`);
    if (elapsedTimeRef.current) {
      elapsedTimeRef.current.textContent = formatTime(v);
    }
  };

  /** Smart previous: past 3s and single-clicked → restart current track.
   *  In first 3s OR double-clicked → go to previous track. */
  const handlePrevious = (): void => {
    const now = Date.now();
    const isDoubleClick = now - lastPrevClickRef.current < DOUBLE_CLICK_MS;
    lastPrevClickRef.current = now;
    // The bar interpolates position every frame, so it has a better figure
    // than the poll-based one previousOrRestart would fall back to — and it
    // needs the decision synchronously to move the slider on the same tick.
    if (isDoubleClick || !shouldRestartTrack(localProgressRef.current)) {
      previous();
    } else {
      seekLockUntilRef.current = Date.now() + POLL_LOCKOUT_MS;
      seek(0);
      applyProgressToDom(0);
    }
  };

  const onVolumeInput = (e: React.ChangeEvent<HTMLInputElement>): void => {
    volumeDraggingRef.current = true;
    const v = Number(e.currentTarget.value);
    e.currentTarget.style.setProperty('--fill', `${v}%`);
    if (volumePercentRef.current) {
      volumePercentRef.current.textContent = `${v}%`;
    }
  };

  const commitVolume = (e: React.SyntheticEvent<HTMLInputElement>): void => {
    const v = Number(e.currentTarget.value);
    volumeLockUntilRef.current = Date.now() + POLL_LOCKOUT_MS;
    setVolume(v);
    volumeDraggingRef.current = false;
  };

  const initialProgress = playback?.progress_ms ?? 0;
  const initialFillPct = duration > 0 ? (Math.min(initialProgress, duration) / duration) * 100 : 0;

  return (
    <footer className="sp-player-bar">
      <div className="sp-player-left" onContextMenu={onTrackContextMenu}>
        {albumImage ? (
          <img className="sp-player-art" src={albumImage.url} alt="" />
        ) : (
          <div className="sp-player-art sp-player-art-fallback" />
        )}
        <div className="sp-player-info">
          {/* Title opens the album, each artist name opens that artist. Both
              are plain buttons rather than links — there's no URL to go to,
              the overlay just drills in. */}
          {track ? (
            <button
              type="button"
              className="sp-player-track sp-player-link"
              onClick={() => track.album?.id && requestOverlayNav({ kind: 'album', albumId: track.album.id })}
              disabled={!track.album?.id}
              title={`Go to ${track.album?.name ?? 'album'}`}
            >
              {track.name}
            </button>
          ) : (
            <div className="sp-player-track">—</div>
          )}
          <div className="sp-player-artist">
            {suggested ? (
              <span
                className="sp-suggested-badge"
                title="Smart Shuffle picked this — it isn't in the playlist you have open"
              >
                Suggested
              </span>
            ) : null}
            {track
              ? track.artists.map((a, i) => (
                  <span key={`${a.id}-${i}`}>
                    {i > 0 ? ', ' : null}
                    <button
                      type="button"
                      className="sp-player-link"
                      onClick={() => a.id && requestOverlayNav({ kind: 'artist', artistId: a.id })}
                      disabled={!a.id}
                      title={`Go to ${a.name}`}
                    >
                      {a.name}
                    </button>
                  </span>
                ))
              : null}
          </div>
        </div>
        <button
          type="button"
          className="sp-icon-btn sp-icon-btn-heart"
          onClick={toggleSaveCurrent}
          disabled={!track || savedCurrent === null}
          aria-label={savedCurrent ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
          aria-pressed={!!savedCurrent}
          title={savedCurrent ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
          data-active={savedCurrent ? 'true' : 'false'}
        >
          <IconHeart filled={!!savedCurrent} />
        </button>
      </div>

      <div className="sp-player-center">
        <div className="sp-player-buttons">
          <button
            type="button"
            className="sp-icon-btn sp-icon-btn-toggle"
            onClick={toggleShuffle}
            disabled={!playback || shuffleBlocked}
            aria-label="Shuffle"
            aria-pressed={shuffleMode !== 'off'}
            title={SHUFFLE_TITLE[shuffleBlocked ? 'blocked' : shuffleMode]}
            data-active={shuffleMode !== 'off' ? 'true' : 'false'}
            data-mode={shuffleMode}
          >
            <IconShuffle mode={shuffleMode} />
          </button>
          <button
            type="button"
            className="sp-icon-btn"
            onClick={handlePrevious}
            aria-label="Previous"
            title="Single-click past 3s restarts the track. Double-click or click within 3s goes to the previous track."
          >
            <IconPrev />
          </button>
          <button
            type="button"
            className="sp-icon-btn sp-icon-btn-primary"
            onClick={togglePlay}
            aria-label="Play/Pause"
          >
            {livePlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button
            type="button"
            className="sp-icon-btn"
            onClick={next}
            aria-label="Next"
            title="Next track"
          >
            <IconNext />
          </button>
          <button
            type="button"
            className="sp-icon-btn sp-icon-btn-toggle"
            onClick={cycleRepeat}
            disabled={!playback || repeatBlocked}
            aria-label="Repeat"
            title={
              repeatBlocked
                ? RESTRICTED_HINT
                : playback?.repeat_state === 'track'
                  ? 'Repeat: this track'
                  : playback?.repeat_state === 'context'
                    ? 'Repeat: queue'
                    : 'Repeat off'
            }
            data-active={
              playback?.repeat_state && playback.repeat_state !== 'off' ? 'true' : 'false'
            }
          >
            <IconRepeat mode={playback?.repeat_state ?? 'off'} />
          </button>
        </div>
        <div className="sp-player-progress">
          <span ref={elapsedTimeRef} className="sp-time">
            {formatTime(initialProgress)}
          </span>
          <div className="sp-progress-track">
          <input
            ref={progressInputRef}
            type="range"
            className="sp-progress-input"
            min={0}
            max={duration}
            defaultValue={initialProgress}
            step={1000}
            disabled={!track}
            style={{ ['--fill' as string]: `${initialFillPct}%` }}
            onChange={onProgressInput}
            onMouseUp={commitSeek}
            onTouchEnd={commitSeek}
            onKeyUp={commitSeek}
          />
          {delayMs > 0 && seekMark && duration > 0 && seekPending(seekMark.sentAtMs, heardReceivedAtMs) ? (
            <span
              className="np-seek-marker"
              style={{ left: `${(Math.min(seekMark.targetMs, duration) / duration) * 100}%` }}
              title="Where you seeked to. You will hear it shortly."
              aria-hidden
            />
          ) : null}
          </div>
          <span className="sp-time">{formatTime(duration)}</span>
        </div>
      </div>

      <div className="sp-player-right">
        <span className="sp-volume-icon" aria-hidden>
          <IconVolume mute={currentVolume === 0} />
        </span>
        <input
          ref={volumeInputRef}
          type="range"
          className="sp-volume-input"
          min={0}
          max={100}
          defaultValue={currentVolume}
          style={{ ['--fill' as string]: `${currentVolume}%` }}
          onChange={onVolumeInput}
          onMouseUp={commitVolume}
          onTouchEnd={commitVolume}
          onKeyUp={commitVolume}
          aria-label="Volume"
        />
        <span ref={volumePercentRef} className="sp-volume-percent">
          {currentVolume}%
        </span>
      </div>
    </footer>
  );
}

/* ────────────────────────────────────────────────────────────────
   Inline SVG icons — bigger and crisper than the Unicode glyphs
   that were here before, and they inherit `currentColor` so the
   palette accent applies cleanly via CSS.
   ──────────────────────────────────────────────────────────────── */

function IconPlay() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M7 5.14v13.72c0 .79.87 1.27 1.54.85l10.8-6.86c.62-.4.62-1.31 0-1.71L8.54 4.29C7.87 3.87 7 4.35 7 5.14z" />
    </svg>
  );
}

function IconPause() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function IconPrev() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 6h2v12H6z" />
      <path d="M20 5.14v13.72c0 .79-.87 1.27-1.54.85L9.66 13.85a1 1 0 010-1.7l8.8-5.86c.67-.42 1.54.06 1.54.85z" />
    </svg>
  );
}

function IconNext() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16 6h2v12h-2z" />
      <path d="M4 5.14v13.72c0 .79.87 1.27 1.54.85l8.8-5.86a1 1 0 000-1.7l-8.8-5.86C4.87 3.87 4 4.35 4 5.14z" />
    </svg>
  );
}

function IconHeart({ filled }: { filled: boolean }) {
  if (filled) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M12 21s-7.5-4.6-9.5-9.5C1 7.5 4 4 7.5 4c1.9 0 3.5 1 4.5 2.5C13 5 14.6 4 16.5 4 20 4 23 7.5 21.5 11.5 19.5 16.4 12 21 12 21z" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
      <path d="M12 21s-7.5-4.6-9.5-9.5C1 7.5 4 4 7.5 4c1.9 0 3.5 1 4.5 2.5C13 5 14.6 4 16.5 4 20 4 23 7.5 21.5 11.5 19.5 16.4 12 21 12 21z" />
    </svg>
  );
}

/**
 * Crossed arrows in every state, as Spotify does it: off and on are the same
 * glyph and differ only by colour (white vs accent), and Smart Shuffle adds
 * sparkles so the third state is distinguishable from the second — which
 * colour alone could not carry.
 */
function IconShuffle({ mode }: { mode: ShuffleMode }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M16 4l4 4-4 4" />
      <path d="M20 8H17.5c-2 0-3.4 1-4.5 2.5L10.5 14c-1.1 1.5-2.5 2.5-4.5 2.5H4" />
      <path d="M4 8h2c2 0 3.4 1 4.5 2.5" />
      <path d="M13.5 14c1.1 1.5 2.5 2.5 4.5 2.5h2" />
      <path d="M16 20l4-4-4-4" />
      {mode === 'smart' ? (
        <>
          <path d="M6.2 3.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6L4 5.4l1.6-.6z" fill="currentColor" strokeWidth="0.7" />
          <path d="M20.4 18.2l.45 1.2 1.2.45-1.2.45-.45 1.2-.45-1.2-1.2-.45 1.2-.45z" fill="currentColor" strokeWidth="0.7" />
        </>
      ) : null}
    </svg>
  );
}

function IconRepeat({ mode }: { mode: 'off' | 'track' | 'context' }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M17 2l3 3-3 3" />
      <path d="M3 11V9a4 4 0 014-4h13" />
      <path d="M7 22l-3-3 3-3" />
      <path d="M21 13v2a4 4 0 01-4 4H4" />
      {mode === 'track' ? (
        <text x="12" y="14.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none">1</text>
      ) : null}
    </svg>
  );
}

function IconVolume({ mute }: { mute: boolean }) {
  if (mute) {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M3 9v6h4l5 5V4L7 9H3z" />
        <path d="M22.5 12l-2.5 2.5 1.4 1.4L24 13.4 26.4 16l1.4-1.4L25.4 12l2.5-2.5L26.4 8 24 10.6 21.4 8 20 9.5z" transform="translate(-7 0)" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M3 9v6h4l5 5V4L7 9H3z" />
      <path
        d="M14 7.5c2 1 3.5 2.6 3.5 4.5s-1.5 3.5-3.5 4.5"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}

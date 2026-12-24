import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HoverOverlayPanel } from './HoverOverlayPanel';
import { SectionBoundary } from './SectionBoundary';
import { SpotifyTrackList } from './SpotifyTrackList';
import { prefetchLyrics } from '../lyrics/useLyrics';
import { getQueue } from '../spotify/api';
import { useLibrary, usePlayback } from '../spotify/SpotifyProvider';
import { useHeardPlayback } from '../state/useHeardPlayback';
import { useTransportShortcuts } from '../spotify/useTransportShortcuts';
import type { SpotifyTrack } from '../spotify/types';
import { onOverlayNav } from '../spotify/navigation';
import type { TrackProfile } from '../audio/trackProfile';
import type { LiveMeasurement } from './DjPanel';
import type { OvernightLearner } from '../dj/useOvernightLearner';
import { useDjSession } from '../dj/useDjSession';
import { anyLatched, overlayMayClose } from '../dj/mixControls';
import { useUpNextHandoff } from '../spotify/useUpNextHandoff';
import type { TransitionNodes } from '../dj/seam';
import { whileShown, type AtWorkSources } from './DjAtWork';

/** Passed through to SpotifyOverlay's DJ view untouched. Declared here so
 *  App and the overlay agree on one shape rather than two. */
export interface DjBridge {
  live: LiveMeasurement | null;
  recall: (trackId: string | null) => TrackProfile | null;
  audible: boolean;
  duckGainRef: { current: GainNode | null };
  voiceGainRef: { current: GainNode | null };
  transitionRef: { current: TransitionNodes | null };
  learner: OvernightLearner;
  /** The Stems screen is open: Auto DJ and Mix now may not start, and the
   *  mix controls let go. */
  stemsOpen: boolean;
  /** Auto DJ went on or off, for the Stems button's disabled state. */
  onAutoDjChange: (on: boolean) => void;
  /** A Mix now started or finished queueing and mixing, for the same button. */
  onMixBusyChange: (busy: boolean) => void;
  /** What the DJ view's "AI at work" card reads. */
  atWork: AtWorkSources;
}

/**
 * The right column of the post-auth workspace: music-icon overlay trigger,
 * track list, lyrics. Also owns the HoverOverlayPanel (library / search /
 * queue) — it's a sibling rather than a child because the panel is fixed-
 * positioned, and the trigger button + panel share state.
 *
 * State owned here (not lifted to App):
 *   - overlay open/close + grace-period close timer
 *   - lyrics prefetch effect (fires on currentlyPlayingId change)
 *
 * Reads from PlaybackContext + LibraryContext directly so App doesn't have
 * to thread a dozen spotify props through.
 */

// Lazy-loaded post-auth chunks. SpotifyOverlay (library + search + queue +
// album-detail) and LyricsPane (lrclib + ovh + LRC parser) are only used
// after the user authenticates Spotify. Splitting them out trims the cold-
// start parse cost. Suspense fallback is `null` because both render in
// container slots that already have their own empty states.
const SpotifyOverlay = lazy(() =>
  import('./SpotifyOverlay').then((m) => ({ default: m.SpotifyOverlay })),
);
const LyricsPane = lazy(() =>
  import('./LyricsPane').then((m) => ({ default: m.LyricsPane })),
);

interface Props {
  /** Window-visibility flag — RAF-driven children gate on it to suspend
   *  while the window is hidden. */
  active: boolean;
  /** Everything the overlay's DJ view needs, threaded straight through.
   *  Owned by App because the single `useTrackMemory` instance lives there
   *  and the audio graph's nodes are its refs. */
  dj: DjBridge;
  /** The DJ view filling the window. App owns it because it hides App's own
   *  top bar and player bar; the panel this widens is ours. */
  djStage: boolean;
  onDjStage: (on: boolean) => void;
  /** When false the lyrics pane is not mounted at all, so its lazy chunk is
   *  never fetched and the track list reclaims the vertical space. */
  showLyrics: boolean;
  /** Right column slid away so the visualizer + EQ get the full width. The
   *  panel stays mounted — collapsing must not drop the Spotify poll, the
   *  lyrics prefetch or the track list's scroll position. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export function SpotifySection({ active, showLyrics, collapsed, onToggleCollapsed, dj, djStage, onDjStage }: Props) {
  const library = useLibrary();
  const playback = usePlayback();
  // Lyrics follow the sound; the DJ and up-next reads below stay live.
  const heard = useHeardPlayback();
  // Here rather than in the queue page: the hand-off has to keep running
  // whether or not that page is open, and this section is mounted for as
  // long as Spotify is. Auto DJ is mounted here for the same reason.
  useUpNextHandoff(playback.playback);

  // Whether the transport is playing the source this list is showing, which
  // is what lets the header button show Pause. Compared on the context uri
  // rather than on the playing track: a track can appear in many playlists,
  // so "the current track is in this list" would light up the wrong header.
  //
  // Liked Songs can't be detected this way and stays showing Play — it is
  // started as a bare uri list, so Spotify reports no context at all.
  const sourcePlaying =
    playback.playback?.is_playing === true &&
    library.source?.kind === 'playlist' &&
    playback.playback.context?.uri === library.source.playlist.uri;
  // Space / ← / →. Registered here because this section is only mounted once
  // Spotify is connected, so the keys do nothing before there's a player.
  useTransportShortcuts();
  const currentlyPlayingId = useMemo(
    () => playback.playback?.item?.id ?? null,
    [playback.playback?.item?.id],
  );
  // The DJ lives here rather than in its screen, so Auto DJ keeps picking
  // with the overlay closed. See useDjSession.
  const djSession = useDjSession({
    playlists: library.playlists,
    playback: playback.playback,
    live: dj.live,
    recall: dj.recall,
    audible: dj.audible,
    duckGainRef: dj.duckGainRef,
    voiceGainRef: dj.voiceGainRef,
    transitionRef: dj.transitionRef,
    learner: dj.learner,
    stemsOpen: dj.stemsOpen,
  });
  const mixLatched = anyLatched(djSession.mix.state);
  const mixLatchedRef = useRef(false);
  mixLatchedRef.current = mixLatched;
  const releaseMix = djSession.mix.releaseAll;
  const autoDjOn = djSession.auto.on;
  const onAutoDjChange = dj.onAutoDjChange;
  useEffect(() => onAutoDjChange(autoDjOn), [autoDjOn, onAutoDjChange]);
  // A Mix now's seam is timed from live playback, and Stems plays the sound D
  // behind it: opened mid-run, the outro and the switch land D early on what
  // is heard. The Stems button waits for the run instead.
  const mixBusy = djSession.mixNowState.kind === 'queueing' || djSession.mixNowState.kind === 'mixing';
  const onMixBusyChange = dj.onMixBusyChange;
  useEffect(() => onMixBusyChange(mixBusy), [mixBusy, onMixBusyChange]);
  /** Uri of whatever the player is playing FROM, so the library can mark that
   *  tile. Memoised on the uri rather than read straight off `playback`: the
   *  library grid is memo'd, and handing it a value that changes on every
   *  poll would re-render every tile once a second. */
  const playingContextUri = useMemo(
    () => playback.playback?.context?.uri ?? null,
    [playback.playback?.context?.uri],
  );

  // Overlay state + handlers — see App.tsx's previous comment for the rationale.
  const [overlayOpen, setOverlayOpen] = useState<boolean>(false);
  const overlayCloseTimerRef = useRef<number | null>(null);
  // What the DJ view draws from, live only while the overlay is open as well
  // as while the window is visible (whileShown). The full-window stage needs
  // nothing more: it exists only while the overlay is open, since closing
  // drops it (below).
  const overlayOpenRef = useRef(overlayOpen);
  overlayOpenRef.current = overlayOpen;
  const appAtWork = dj.atWork;
  const djAtWork = useMemo(() => whileShown(appAtWork, overlayOpenRef), [appAtWork]);
  // While Auto DJ is on and its screen is showing, moving the mouse away
  // must not close it: the screen is what you watch the DJ work on, and it
  // used to vanish 300 ms after the pointer left for the player bar. The
  // close button and Esc still close it.
  const djShowingRef = useRef(false);
  const autoDjOnRef = useRef(autoDjOn);
  autoDjOnRef.current = autoDjOn;
  // The DJ view's full-window stage, owned by App (it hides App's chrome).
  // Only meaningful while that view is showing, so leaving it — or closing
  // the panel — always drops it.
  const setDjStage = onDjStage;
  const djStageRef = useRef(false);
  djStageRef.current = djStage;
  // The mix controls live on the DJ view, so leaving it or closing the panel
  // lets go of every kill and held pad. Left latched, a kill on a hidden
  // panel is a band missing with nothing to say why.
  const handleDjShowing = useCallback((showing: boolean): void => {
    djShowingRef.current = showing;
    if (!showing) {
      setDjStage(false);
      releaseMix();
    }
  }, [setDjStage, releaseMix]);
  useEffect(() => {
    if (!overlayOpen) {
      setDjStage(false);
      releaseMix();
    }
  }, [overlayOpen, setDjStage, releaseMix]);
  // Opening Stems hides the DJ view with the rest of the main area, which
  // leaves it as surely as closing it: a kill latched there would stay on the
  // delayed sound with no button to bring the band back.
  const stemsOpen = dj.stemsOpen;
  useEffect(() => {
    if (stemsOpen) releaseMix();
  }, [stemsOpen, releaseMix]);
  const cancelOverlayClose = useCallback((): void => {
    if (overlayCloseTimerRef.current !== null) {
      window.clearTimeout(overlayCloseTimerRef.current);
      overlayCloseTimerRef.current = null;
    }
  }, []);
  const requestOverlayClose = useCallback((): void => {
    cancelOverlayClose();
    // A panel filling the window has nowhere for the pointer to go but the
    // visualizer strip and the player bar; closing it for that would make
    // the stage impossible to use with Auto DJ off.
    // A latched kill or held pad keeps it open too. Closing lets go of them
    // (above), and a kill that dropped the moment the pointer wandered to the
    // player bar would not be a latch.
    const mayClose = overlayMayClose({
      autoOn: autoDjOnRef.current,
      djShowing: djShowingRef.current,
      stage: djStageRef.current,
      latched: mixLatchedRef.current,
    });
    if (!mayClose) return;
    overlayCloseTimerRef.current = window.setTimeout(() => {
      setOverlayOpen(false);
      overlayCloseTimerRef.current = null;
    }, 300);
  }, [cancelOverlayClose]);
  const openOverlay = useCallback((): void => {
    cancelOverlayClose();
    setOverlayOpen(true);
  }, [cancelOverlayClose]);
  const closeOverlay = useCallback((): void => {
    cancelOverlayClose();
    setOverlayOpen(false);
  }, [cancelOverlayClose]);
  useEffect(() => () => cancelOverlayClose(), [cancelOverlayClose]);

  // Pointer-out is the only thing that asks to close, and a latch refuses it.
  // Let go of the latch (a song change clears kills, too) with the pointer
  // already gone, and nothing would ask again: the panel would sit open
  // until Esc. The trigger counts as inside, or a latch cleared while the
  // pointer rests on it would close the panel out from under it.
  const pointerInsideRef = useRef(false);
  const enterOverlay = useCallback((): void => {
    pointerInsideRef.current = true;
    openOverlay();
  }, [openOverlay]);
  const leaveOverlay = useCallback((): void => {
    pointerInsideRef.current = false;
    requestOverlayClose();
  }, [requestOverlayClose]);
  const mixLatchedBeforeRef = useRef(mixLatched);
  useEffect(() => {
    const was = mixLatchedBeforeRef.current;
    mixLatchedBeforeRef.current = mixLatched;
    if (was && !mixLatched && overlayOpen && !pointerInsideRef.current) requestOverlayClose();
  }, [mixLatched, overlayOpen, requestOverlayClose]);

  // "Go to album" from a track row. The album view lives inside the overlay,
  // so this opens the panel and hands it the album to drill into. The nonce
  // is what makes asking for the *same* album twice register as a new
  // request — the overlay resets itself to the library view on every open,
  // so without it the second trip would land back on the library.
  const [albumRequest, setAlbumRequest] = useState<{ albumId: string; nonce: number } | null>(
    null,
  );
  const [artistRequest, setArtistRequest] = useState<
    { artistId: string; nonce: number } | null
  >(null);
  const navNonceRef = useRef(0);

  const openAlbum = useCallback(
    (albumId: string): void => {
      navNonceRef.current += 1;
      setArtistRequest(null);
      setAlbumRequest({ albumId, nonce: navNonceRef.current });
      openOverlay();
    },
    [openOverlay],
  );
  const openArtist = useCallback(
    (artistId: string): void => {
      navNonceRef.current += 1;
      setAlbumRequest(null);
      setArtistRequest({ artistId, nonce: navNonceRef.current });
      openOverlay();
    },
    [openOverlay],
  );

  const handleGoToAlbum = useCallback(
    (track: SpotifyTrack): void => {
      const albumId = track.album?.id;
      if (!albumId) return;
      openAlbum(albumId);
    },
    [openAlbum],
  );

  // The first credited artist, which is the one the track is filed under.
  // Features get no entry of their own here — a submenu per track for the
  // handful of collaborations that have one is more menu than it is worth.
  const handleGoToArtist = useCallback(
    (track: SpotifyTrack): void => {
      const artistId = track.artists[0]?.id;
      if (!artistId) return;
      openArtist(artistId);
    },
    [openArtist],
  );

  // The player bar is a sibling, not a child — it asks for these by window
  // event rather than through App. See src/spotify/navigation.ts.
  useEffect(
    () =>
      onOverlayNav((target) => {
        if (target.kind === 'album') openAlbum(target.albumId);
        else openArtist(target.artistId);
      }),
    [openAlbum, openArtist],
  );
  const overlayTriggerProps = useMemo(
    () => ({
      onMouseEnter: enterOverlay,
      onMouseLeave: leaveOverlay,
      onClick: () => (overlayOpen ? closeOverlay() : openOverlay()),
      'aria-expanded': overlayOpen,
    }),
    [overlayOpen, openOverlay, enterOverlay, leaveOverlay, closeOverlay],
  );

  // Lyrics prefetch — whenever the current track changes, fetch the queue
  // and prime the lyrics cache for the next ~2 upcoming tracks. By the time
  // the user advances, those lyrics are already in memory and render instantly.
  useEffect(() => {
    if (!library.authed || !currentlyPlayingId) return;
    let cancelled = false;
    // Slight delay so the queue is up-to-date after the track change has
    // propagated through Spotify's servers.
    const t = window.setTimeout(() => {
      void getQueue()
        .then((q) => {
          if (cancelled || !q) return;
          for (const upcoming of q.queue.slice(0, 2)) {
            if (!upcoming) continue;
            const title = upcoming.name;
            const artist = upcoming.artists?.[0]?.name;
            if (!title || !artist) continue;
            prefetchLyrics(title, artist, upcoming.album?.name, upcoming.duration_ms);
          }
        })
        .catch(() => {
          /* queue read failures aren't worth surfacing — silent skip */
        });
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [library.authed, currentlyPlayingId]);

  return (
    <>
      <div className="workspace-right">
        <div className="sp-right-header">
          <button
            type="button"
            className="sp-right-music-icon"
            data-active={overlayOpen ? 'true' : 'false'}
            aria-label="Open Spotify library"
            title="Hover to open library, search & queue"
            {...overlayTriggerProps}
          >
            <IconLibrary />
          </button>
          <button
            type="button"
            className="sp-right-collapse"
            onClick={onToggleCollapsed}
            aria-label="Collapse panel"
            aria-expanded={!collapsed}
            title="Collapse the panel — the visualizer takes the full width"
          >
            <IconChevronRight />
          </button>
        </div>

        <SectionBoundary label="track list">
        <SpotifyTrackList
          source={library.source}
          tracks={library.tracks}
          tracksTotal={library.tracksTotal}
          loading={library.tracksLoading}
          currentlyPlayingId={currentlyPlayingId}
          onPlay={library.playTrack}
          onPlayTracks={library.playTracks}
          onLoadMore={library.loadMoreTracks}
          hasMore={library.tracksNextOffset !== null}
          rawLoadedThrough={library.tracksNextOffset}
          shuffle={playback.playback?.shuffle_state === true}
          sourcePlaying={sourcePlaying}
          onPause={playback.togglePlay}
          playlists={library.playlists}
          userId={library.userId}
          onAddToPlaylist={library.addTrackToPlaylist}
          onRemoveFromSource={library.removeTrackFromSource}
          onRemoveOneCopy={library.removeOneCopyFromPlaylist}
          onGoToAlbum={handleGoToAlbum}
          onGoToArtist={handleGoToArtist}
          onRenamePlaylist={library.renamePlaylist}
          onDeletePlaylist={library.deletePlaylist}
          onMoveTrack={library.moveTrackInPlaylist}
        />
        </SectionBoundary>

        {showLyrics && (
          <SectionBoundary label="lyrics">
            <Suspense fallback={null}>
              <LyricsPane playback={heard.playback} active={active} />
            </Suspense>
          </SectionBoundary>
        )}
      </div>

      {/* Absolutely positioned, so it is not a third grid column — the
          workspace stays a 2-column grid whether or not this is showing. */}
      {collapsed && (
        <button
          type="button"
          className="sp-right-expand"
          onClick={onToggleCollapsed}
          aria-label="Expand panel"
          aria-expanded={false}
          title="Bring the playlist panel back"
        >
          <IconChevronLeft />
        </button>
      )}

      <HoverOverlayPanel
        title="Spotify"
        open={overlayOpen}
        onMouseEnter={enterOverlay}
        onMouseLeave={leaveOverlay}
        onClose={closeOverlay}
        wide={djStage}
      >
        <SectionBoundary label="library panel">
        <Suspense fallback={null}>
          <SpotifyOverlay
            playlists={library.playlists}
            playlistsLoading={library.playlistsLoading}
            playingContextUri={playingContextUri}
            selectedPlaylistId={
              library.source?.kind === 'playlist' ? library.source.playlist.id : null
            }
            onSelectPlaylist={library.selectPlaylist}
            onSelectLikedSongs={library.selectLikedSongs}
            likedSelected={library.source?.kind === 'liked'}
            onCreatePlaylist={library.createPlaylist}
            onRefresh={library.refreshAll}
            searchAll={library.searchAll}
            searchMore={library.searchMore}
            playTrack={library.playTrack}
            playContext={library.playContext}
            currentlyPlayingId={currentlyPlayingId}
            open={overlayOpen}
            onClose={closeOverlay}
            albumRequest={albumRequest}
            artistRequest={artistRequest}
            djSession={djSession}
            learner={dj.learner}
            atWork={djAtWork}
            onDjShowing={handleDjShowing}
            djStage={djStage}
            onDjStage={setDjStage}
          />
        </Suspense>
        </SectionBoundary>
      </HoverOverlayPanel>
    </>
  );
}

/** Chevrons point the way the panel travels: right to tuck it away, left to
 *  pull it back. */
function IconChevronRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function IconChevronLeft() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

function IconLibrary() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

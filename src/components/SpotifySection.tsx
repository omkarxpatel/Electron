import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { useUpNextHandoff } from '../spotify/useUpNextHandoff';
import type { TransitionNodes } from '../dj/seam';
import { whileShown, type AtWorkSources } from './DjAtWork';

/** Passed through to the DJ screen untouched. Declared here so App and the
 *  screen agree on one shape rather than two. */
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
  /** What the DJ screen's "AI at work" card reads. */
  atWork: AtWorkSources;
}

/**
 * The right column of the post-auth workspace: music-icon overlay trigger,
 * track list, lyrics. Also owns the HoverOverlayPanel (library / search /
 * queue) — it's a sibling rather than a child because the panel is fixed-
 * positioned, and the trigger button + panel share state.
 *
 * It also owns the DJ session (Auto DJ, Mix now, the mix controls) and draws
 * the DJ screen, which is a space of its own under the top bar rather than a
 * view in the overlay. The screen is portalled into the host App renders for
 * the DJ space (`djHost`), because the session has to stay here: its inputs
 * come from contexts only this section reads, it must keep running in every
 * space, and a second session would drive Spotify against this one.
 *
 * State owned here (not lifted to App):
 *   - overlay open/close + grace-period close timer
 *   - lyrics prefetch effect (fires on currentlyPlayingId change)
 *   - the DJ session, reported up through `dj.onAutoDjChange` and
 *     `dj.onMixBusyChange` for the Tools dot and the Stems card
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
// The DJ screen rode in SpotifyOverlay's chunk while it was one of the
// overlay's views. Imported here directly it would join the startup bundle,
// key wheel, mix deck and all, for a screen most sessions never open.
const DjPanel = lazy(() => import('./DjPanel').then((m) => ({ default: m.DjPanel })));

interface Props {
  /** Window-visibility flag — RAF-driven children gate on it to suspend
   *  while the window is hidden. */
  active: boolean;
  /** Everything the DJ screen needs, threaded straight through. Owned by App
   *  because the single `useTrackMemory` instance lives there and the audio
   *  graph's nodes are its refs. */
  dj: DjBridge;
  /** Where the DJ screen is drawn while DJ is the space, null otherwise. The
   *  screen is portalled from here rather than rendered by App because the
   *  session it shows lives here: its inputs come from contexts only this
   *  section reads, and a second session would drive Spotify against this
   *  one. */
  djHost: HTMLElement | null;
  /** When false the lyrics pane is not mounted at all, so its lazy chunk is
   *  never fetched and the track list reclaims the vertical space. */
  showLyrics: boolean;
  /** Right column slid away so the visualizer + EQ get the full width. The
   *  panel stays mounted — collapsing must not drop the Spotify poll, the
   *  lyrics prefetch or the track list's scroll position. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export function SpotifySection({ active, showLyrics, collapsed, onToggleCollapsed, dj, djHost }: Props) {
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
  // in every space. See useDjSession.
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
  // The two effects above only ever report a value, never the session ending.
  // Signing out, or a crash in this section, unmounts it with the session
  // gone, and App kept the last report: the Tools dot stayed green, the Stems
  // card said "Turn off Auto DJ to use Stems" with no DJ to turn it off in,
  // and Settings › Launcher kept DJ locked. Both callbacks are App's state
  // setters, so this cleanup runs on unmount only.
  useEffect(
    () => () => {
      onAutoDjChange(false);
      onMixBusyChange(false);
    },
    [onAutoDjChange, onMixBusyChange],
  );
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
  // What the DJ screen draws from, live only while DJ is the space as well as
  // while the window is visible (whileShown). The screen unmounts with its
  // host, so this is the backstop: the key wheel, handover view and AI plot
  // poll and draw at 30 fps, and nothing reading these may keep that going
  // in a space where nobody can see it.
  const djVisibleRef = useRef(djHost !== null);
  djVisibleRef.current = djHost !== null;
  const appAtWork = dj.atWork;
  const djAtWork = useMemo(() => whileShown(appAtWork, djVisibleRef), [appAtWork]);
  // The mix controls live on the DJ screen, so leaving it lets go of every
  // kill and held pad. Keyed on the host rather than on how you left: Tools,
  // ⌘1, Esc and Stems all take it away, and so does a Stems that fails to
  // open, because entering Stems moves the space to Listen first. Signing out
  // unmounts this section instead, and useMixControls lets go on unmount.
  // Left latched, a kill on a screen nobody can see is a band missing with
  // nothing to say why.
  useEffect(() => {
    if (!djHost) releaseMix();
  }, [djHost, releaseMix]);
  // Opening Stems takes the host away too, so the effect above covers it.
  // Kept as a rule of its own because Stems is where a stuck kill costs most:
  // it would stay on the delayed sound with no button to bring the band back.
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
      onMouseEnter: openOverlay,
      onMouseLeave: requestOverlayClose,
      onClick: () => (overlayOpen ? closeOverlay() : openOverlay()),
      'aria-expanded': overlayOpen,
    }),
    [overlayOpen, openOverlay, requestOverlayClose, closeOverlay],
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
        onMouseEnter={openOverlay}
        onMouseLeave={requestOverlayClose}
        onClose={closeOverlay}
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
          />
        </Suspense>
        </SectionBoundary>
      </HoverOverlayPanel>

      {djHost &&
        createPortal(
          <SectionBoundary label="DJ screen">
            <Suspense fallback={null}>
              <DjPanel session={djSession} onPlay={library.playTrack} learner={dj.learner} atWork={djAtWork} />
            </Suspense>
          </SectionBoundary>,
          djHost,
        )}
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

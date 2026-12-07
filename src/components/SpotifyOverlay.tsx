import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useRenderCount } from '../perf';
import {
  getAlbum,
  getArtist,
  getArtistAlbums,
  getArtistTopTracks,
  type AlbumWithTracks,
  type SearchResults,
  type SearchType,
} from '../spotify/api';
import { SpotifyLibrary } from './SpotifyLibrary';
import { SpotifyQueue } from './SpotifyQueue';
import { SpotifyStats } from './SpotifyStats';
import { DjPanel } from './DjPanel';
import type { DjSession } from '../dj/useDjSession';
import type {
  SpotifyAlbum,
  SpotifyArtist,
  SpotifyPlaylist,
  SpotifyTrack,
} from '../spotify/types';
import { useTrackMenu } from '../spotify/useTrackMenu';
import { formatDuration } from '../shared/format';
import type { OvernightLearner } from '../dj/useOvernightLearner';
import type { AtWorkSources } from './DjAtWork';
import { pickMediumImage, smallestImage } from '../shared/image';

type View = 'library' | 'album' | 'artist' | 'queue' | 'stats' | 'dj';

interface Props {
  playlists: SpotifyPlaylist[];
  playlistsLoading: boolean;
  selectedPlaylistId: string | null;
  onSelectPlaylist: (playlist: SpotifyPlaylist) => void;
  onSelectLikedSongs: () => void;
  likedSelected: boolean;
  onCreatePlaylist: (name: string) => Promise<void>;
  /** Re-fetch everything we hold from Spotify. Awaited, so the button can
   *  stay busy until the lists have actually been replaced. */
  onRefresh: () => Promise<void>;
  searchAll: (query: string, signal?: AbortSignal) => Promise<SearchResults>;
  searchMore: (query: string, type: SearchType, offset: number) => Promise<SearchResults>;
  playTrack: (track: SpotifyTrack, contextUri?: string) => void;
  playContext: (contextUri: string) => void;
  currentlyPlayingId: string | null;
  /** Uri the player is playing from, so the library can mark that tile. */
  playingContextUri: string | null;
  /** True when the panel is open. Bumps refresh keys for inner views that
   *  should refetch on each open (saved albums, queue). */
  open: boolean;
  /** Called by the inner views when they want to dismiss the panel — e.g.
   *  after the user clicks a playlist tile, the parent closes the overlay
   *  so the user immediately sees the loaded tracks in the right column. */
  onClose: () => void;
  /** An album or artist to drill straight into, set by "Go to album" on a
   *  track row or by clicking the player bar. `nonce` is what makes a repeat
   *  request for the same target count as a new one. */
  albumRequest: { albumId: string; nonce: number } | null;
  artistRequest: { artistId: string; nonce: number } | null;
  /** The DJ, owned by SpotifySection so it outlives this overlay's views. */
  djSession: DjSession;
  learner: OvernightLearner;
  /** What the DJ view's "AI at work" card reads. */
  atWork: AtWorkSources;
  /** Told whenever the DJ view starts or stops showing, so the panel can stay
   *  open while Auto DJ is on. */
  onDjShowing: (showing: boolean) => void;
  /** The DJ view's full-window stage, owned by SpotifySection because the
   *  panel it widens is SpotifySection's. */
  djStage: boolean;
  onDjStage: (on: boolean) => void;
}

export const SpotifyOverlay = memo(SpotifyOverlayImpl);

function SpotifyOverlayImpl({
  playlists,
  playlistsLoading,
  selectedPlaylistId,
  onSelectPlaylist,
  onSelectLikedSongs,
  likedSelected,
  onCreatePlaylist,
  searchAll,
  searchMore,
  playTrack,
  playContext,
  currentlyPlayingId,
  playingContextUri,
  open,
  onClose,
  albumRequest,
  artistRequest,
  djSession,
  learner,
  atWork,
  onDjShowing,
  djStage,
  onDjStage,
  onRefresh,
}: Props) {
  useRenderCount('SpotifyOverlay');
  const [view, setView] = useState<View>('library');
  const [selectedAlbum, setSelectedAlbum] = useState<AlbumWithTracks | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<
    { artist: SpotifyArtist; albums: SpotifyAlbum[]; topTracks: SpotifyTrack[] } | null
  >(null);
  const [albumLoading, setAlbumLoading] = useState<boolean>(false);
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Bump refreshKey on every open; reset to library view too so the user
  // doesn't reopen straight into a stale drill-in. With Auto DJ on, the DJ
  // is what you came back to watch, so it opens there instead.
  // Read through a ref: as a dependency, switching Auto DJ off from the DJ
  // view would throw you back to the library.
  const autoDjOnRef = useRef(djSession.auto.on);
  autoDjOnRef.current = djSession.auto.on;
  useEffect(() => {
    if (open) {
      setRefreshKey((k) => k + 1);
      setView(autoDjOnRef.current ? 'dj' : 'library');
      setSelectedAlbum(null);
      setSelectedArtist(null);
    }
  }, [open]);
  useEffect(() => {
    onDjShowing(view === 'dj');
  }, [view, onDjShowing]);

  /**
   * Drill into an album asked for from outside the panel.
   *
   * Declared after the open-effect above deliberately: that one resets the
   * view to `library` on every open, and when a track row opens the panel
   * both fire in the same commit. Effects run in declaration order, so this
   * one wins — reverse them and "Go to album" lands on the library instead.
   */
  useEffect(() => {
    if (!albumRequest) return;
    let cancelled = false;
    setAlbumLoading(true);
    void getAlbum(albumRequest.albumId)
      .then((full) => {
        if (cancelled || !full) return;
        setSelectedAlbum(full);
        setView('album');
      })
      .catch((err) => {
        console.error('getAlbum failed:', err);
      })
      .finally(() => {
        if (!cancelled) setAlbumLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [albumRequest]);

  const handleSelectPlaylist = useCallback(
    (playlist: SpotifyPlaylist): void => {
      onSelectPlaylist(playlist);
      onClose();
    },
    [onSelectPlaylist, onClose],
  );

  const handleSelectAlbum = useCallback(async (album: SpotifyAlbum): Promise<void> => {
    setAlbumLoading(true);
    try {
      const full = await getAlbum(album.id);
      if (full) {
        setSelectedAlbum(full);
        setView('album');
      }
    } catch (err) {
      console.error('getAlbum failed:', err);
    } finally {
      setAlbumLoading(false);
    }
  }, []);

  const openArtist = useCallback(async (artistId: string): Promise<void> => {
    setAlbumLoading(true);
    try {
      // topTracks resolves to [] rather than rejecting when the endpoint is
      // not available to this client ID, so it cannot take the page down with
      // it — see getArtistTopTracks.
      const [artist, albums, topTracks] = await Promise.all([
        getArtist(artistId),
        getArtistAlbums(artistId),
        getArtistTopTracks(artistId),
      ]);
      if (!artist) return;
      setSelectedArtist({ artist, albums, topTracks });
      setView('artist');
    } catch (err) {
      console.error('getArtist failed:', err);
    } finally {
      setAlbumLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!artistRequest) return;
    void openArtist(artistRequest.artistId);
  }, [artistRequest, openArtist]);

  const backToLibrary = useCallback((): void => {
    setSelectedAlbum(null);
    setSelectedArtist(null);
    setView('library');
  }, []);

  /**
   * Play a search result inside its album rather than as a bare URI.
   *
   * A one-URI `play` call gives Spotify a context of exactly one track, so
   * playback stopped dead at the end of it. Handing over the album as the
   * context (started at this track) means the music keeps going. It isn't
   * Spotify's own behavior — theirs rolls into an algorithmic radio, which
   * needs /recommendations, withdrawn for new client IDs in Nov 2024.
   */
  const handlePlayTrackFromLibrary = useCallback(
    (t: SpotifyTrack): void => {
      playTrack(t, t.album?.uri);
    },
    [playTrack],
  );

  /** Opens the artist page rather than starting playback. Clicking an artist
   *  anywhere in the app should land in the same place; the page carries its
   *  own Play button, so nothing is lost. */
  const handleSelectArtist = useCallback(
    (artist: SpotifyArtist): void => {
      void openArtist(artist.id);
    },
    [openArtist],
  );

  const handleOpenQueue = useCallback((): void => {
    setView('queue');
  }, []);

  const handleOpenStats = useCallback((): void => {
    setView('stats');
  }, []);

  const handleOpenDj = useCallback((): void => {
    setView('dj');
  }, []);

  /**
   * Manual refresh: everything the hook holds, plus a `refreshKey` bump for
   * the views that only refetch when the panel opens — saved albums, the
   * queue, stats. Without the bump those keep whatever they fetched on open,
   * which is the stale half the user is looking at.
   */
  const handleRefresh = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  /** Picking Liked Songs loads it into the main track list, so the panel
   *  closes the same way choosing a playlist does. */
  const handleSelectLikedSongs = useCallback((): void => {
    onSelectLikedSongs();
    onClose();
  }, [onSelectLikedSongs, onClose]);

  return (
    <div className="sp-overlay-root">
      {view === 'library' && (
        <SpotifyLibrary
          playlists={playlists}
          playlistsLoading={playlistsLoading}
          playingContextUri={playingContextUri}
          selectedPlaylistId={selectedPlaylistId}
          onSelectPlaylist={handleSelectPlaylist}
          onSelectLikedSongs={handleSelectLikedSongs}
          likedSelected={likedSelected}
          onOpenStats={handleOpenStats}
          onCreatePlaylist={onCreatePlaylist}
          onSelectAlbum={handleSelectAlbum}
          onSelectArtist={handleSelectArtist}
          searchAll={searchAll}
          searchMore={searchMore}
          onPlayTrack={handlePlayTrackFromLibrary}
          currentlyPlayingId={currentlyPlayingId}
          onOpenQueue={handleOpenQueue}
          onOpenDj={handleOpenDj}
          refreshKey={refreshKey}
          onRefresh={handleRefresh}
          refreshing={refreshing}
        />
      )}
      {view === 'album' && selectedAlbum && (
        <AlbumDetailView
          album={selectedAlbum}
          onBack={backToLibrary}
          onPlay={(track, contextUri) => playTrack(track, contextUri)}
          onPlayAlbum={() => playContext(selectedAlbum.uri)}
          currentlyPlayingId={currentlyPlayingId}
        />
      )}
      {view === 'artist' && selectedArtist && (
        <ArtistDetailView
          artist={selectedArtist.artist}
          albums={selectedArtist.albums}
          topTracks={selectedArtist.topTracks}
          onBack={backToLibrary}
          onPlay={() => playContext(selectedArtist.artist.uri)}
          onPlayTrack={handlePlayTrackFromLibrary}
          currentlyPlayingId={currentlyPlayingId}
          onSelectAlbum={handleSelectAlbum}
        />
      )}
      {view === 'stats' && (
        <SpotifyStats
          onBack={backToLibrary}
          onPlayTrack={handlePlayTrackFromLibrary}
          refreshKey={refreshKey}
        />
      )}
      {view === 'dj' && (
        <DjPanel
          onBack={backToLibrary}
          session={djSession}
          onPlay={(t) => playTrack(t)}
          learner={learner}
          atWork={atWork}
          stage={djStage}
          onStage={onDjStage}
        />
      )}
      {view === 'queue' && (
        <QueueView
          onBack={backToLibrary}
          onPlay={(t) => playTrack(t)}
          currentlyPlayingId={currentlyPlayingId}
          refreshKey={refreshKey}
        />
      )}
      {albumLoading && (
        <div className="sp-overlay-floating-loader">Opening…</div>
      )}
    </div>
  );
}

/**
 * The colour wash behind an album or artist header: the art itself, blurred
 * past recognition, under a scrim that holds the title's contrast no matter
 * how bright the cover is.
 *
 * It is an <img> rather than a CSS background so the browser decodes it once
 * and composites the blurred result as a layer — the same shape as
 * `.album-backdrop`, which has to survive the visualizer running at 120fps
 * behind the panel.
 */
function DetailWash({ src }: { src: string }) {
  return (
    <div className="sp-album-detail-wash" aria-hidden>
      <img src={src} alt="" draggable={false} />
    </div>
  );
}

interface ArtistDetailViewProps {
  artist: SpotifyArtist;
  albums: SpotifyAlbum[];
  /** Spotify's own "Popular" ranking. Empty when the endpoint is not
   *  available to this client ID, and the section then does not render. */
  topTracks: SpotifyTrack[];
  onBack: () => void;
  onPlay: () => void;
  /** Plays a top track inside its album, so playback carries on past it —
   *  the same reason search results do. */
  onPlayTrack: (track: SpotifyTrack) => void;
  currentlyPlayingId: string | null;
  onSelectAlbum: (album: SpotifyAlbum) => void;
}

/** How many of the ten show before "Show all", as Spotify does. Enough to
 *  recognise the artist by, without burying the discography below the fold. */
const POPULAR_COLLAPSED = 5;

/**
 * An artist's page: their picture, whatever metadata survived, and their
 * discography.
 *
 * No top-tracks list and no related artists — `/artists/{id}/top-tracks` and
 * `/artists/{id}/related-artists` were both removed in Feb 2026, and there is
 * no replacement. `genres` and `followers` render only when present, since
 * post-cutover client IDs get neither.
 */
function ArtistDetailView({
  artist,
  albums,
  topTracks,
  onBack,
  onPlay,
  onPlayTrack,
  currentlyPlayingId,
  onSelectAlbum,
}: ArtistDetailViewProps) {
  const image = artist.images?.[0]?.url ?? artist.images?.[1]?.url;
  const genres = artist.genres?.slice(0, 3).join(' · ');
  const [showAllPopular, setShowAllPopular] = useState(false);
  const popular = showAllPopular ? topTracks : topTracks.slice(0, POPULAR_COLLAPSED);
  // "Go to artist" is left out: it is this page. Top tracks carry a full
  // album object, so "Go to album" works here and is the useful one.
  const trackMenu = useTrackMenu({ omitGoToArtist: true });
  return (
    <div className="sp-album-detail">
      {trackMenu.node}
      <header className="sp-album-detail-header">
        {image ? <DetailWash src={image} /> : null}
        <div className="sp-overlay-back-row">
          <button type="button" className="sp-overlay-back" onClick={onBack}>
            ← Library
          </button>
        </div>
        <div className="sp-album-detail-meta">
          {image ? (
            <img className="sp-album-detail-cover sp-artist-avatar" src={image} alt="" draggable={false} />
          ) : (
            <div className="sp-album-detail-cover sp-artist-avatar sp-library-tile-cover-fallback" />
          )}
          <div className="sp-album-detail-text">
            <div className="sp-track-header-eyebrow">Artist</div>
            <h1 className="sp-album-detail-title">{artist.name}</h1>
            <div className="sp-album-detail-sub">
              {artist.followers ? `${artist.followers.total.toLocaleString()} followers` : null}
              {artist.followers && genres ? ' · ' : null}
              {genres || null}
              {!artist.followers && !genres ? `${albums.length} releases` : null}
            </div>
            <div className="sp-track-header-actions">
              <button type="button" className="sp-track-header-play" onClick={onPlay}>
                <IconPlaySmall />
                Play
              </button>
            </div>
          </div>
        </div>
      </header>
      <div className="sp-album-detail-scroll">
        {/* Absent entirely rather than shown empty: a client ID that cannot
            reach top-tracks would otherwise get a "Popular" heading over
            nothing, which reads as a bug in the app rather than a limit of
            the API. */}
        {topTracks.length > 0 && (
          <section className="sp-popular">
            <h2 className="sp-popular-heading">Popular</h2>
            <table className="sp-track-table">
              <tbody>
                {popular.map((track, index) => (
                  <PopularRow
                    key={track.id}
                    track={track}
                    rank={index + 1}
                    isPlaying={track.id === currentlyPlayingId}
                    onPlay={onPlayTrack}
                    onContextMenu={trackMenu.open}
                  />
                ))}
              </tbody>
            </table>
            {topTracks.length > POPULAR_COLLAPSED && (
              <button
                type="button"
                className="sp-popular-more"
                onClick={() => setShowAllPopular((v) => !v)}
              >
                {showAllPopular ? 'Show less' : `Show all ${topTracks.length}`}
              </button>
            )}
          </section>
        )}
        {albums.length > 0 && <h2 className="sp-popular-heading">Discography</h2>}
        {albums.length === 0 ? (
          <div className="sp-empty-state">
            <div className="sp-empty-sub">No releases to show.</div>
          </div>
        ) : (
          <div className="sp-library-grid">
            {albums.map((album) => (
              <button
                key={album.id}
                type="button"
                className="sp-library-tile"
                onClick={() => onSelectAlbum(album)}
                title={album.name}
              >
                {pickMediumImage(album.images) ? (
                  <img
                    className="sp-library-tile-cover"
                    src={pickMediumImage(album.images)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                ) : (
                  <div className="sp-library-tile-cover sp-library-tile-cover-fallback" />
                )}
                <span className="sp-library-tile-name">{album.name}</span>
                <span className="sp-library-tile-sub">
                  {album.release_date?.slice(0, 4) ?? ''}
                  {album.album_type ? ` · ${album.album_type}` : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One row of the artist's Popular list.
 *
 * No play-count column, though Spotify's own page has one: the Web API does
 * not expose play counts at any tier. It exposes `popularity`, a 0-100 score,
 * which is a different number and would be a lie under that heading. Rank
 * order is the part that is real, so rank order is what this shows.
 */
function PopularRow({
  track,
  rank,
  isPlaying,
  onPlay,
  onContextMenu,
}: {
  track: SpotifyTrack;
  rank: number;
  isPlaying: boolean;
  onPlay: (track: SpotifyTrack) => void;
  onContextMenu: (track: SpotifyTrack, e: React.MouseEvent) => void;
}) {
  const thumb = smallestImage(track.album?.images);
  return (
    <tr
      className="sp-track-row"
      data-play="dblclick"
      data-playing={isPlaying ? 'true' : 'false'}
      onDoubleClick={() => onPlay(track)}
      onContextMenu={(e) => onContextMenu(track, e)}
    >
      <td className="sp-track-index">
        {isPlaying ? (
          <span className="sp-track-playing-icon">♫</span>
        ) : (
          <>
            <span className="sp-track-number">{rank}</span>
            <button
              type="button"
              className="sp-track-play-btn"
              onClick={() => onPlay(track)}
              aria-label={`Play ${track.name}`}
              title={`Play ${track.name}`}
            >
              <IconPlaySmall />
            </button>
          </>
        )}
      </td>
      <td className="sp-track-title-cell">
        <div className="sp-track-title-inner">
          {thumb ? (
            <img className="sp-track-thumb" src={thumb} alt="" loading="lazy" draggable={false} />
          ) : (
            <div className="sp-track-thumb sp-track-thumb-fallback" />
          )}
          <div className="sp-track-text">
            <div className="sp-track-name">{track.name}</div>
            <div className="sp-track-artists">
              {track.explicit ? <span className="sp-track-explicit">E</span> : null}
              {track.album?.name}
            </div>
          </div>
        </div>
      </td>
      <td className="sp-track-duration">{formatDuration(track.duration_ms)}</td>
    </tr>
  );
}

function IconPlaySmall() {
  return (
    <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
      <path d="M1 1.2 9.6 6 1 10.8z" fill="currentColor" />
    </svg>
  );
}

interface AlbumDetailViewProps {
  album: AlbumWithTracks;
  onBack: () => void;
  onPlay: (track: SpotifyTrack, contextUri: string) => void;
  /** Starts the album as a context, so what follows is the rest of the record
   *  rather than nothing — the same thing the artist header's Play does. */
  onPlayAlbum: () => void;
  currentlyPlayingId: string | null;
}

function AlbumDetailView({
  album,
  onBack,
  onPlay,
  onPlayAlbum,
  currentlyPlayingId,
}: AlbumDetailViewProps) {
  const coverUrl = album.images[0]?.url ?? album.images[1]?.url;
  const artistNames = album.artists.map((a) => a.name).join(', ');
  const tracks = album.tracks.items;
  const year = album.release_date?.slice(0, 4);
  // Spotify's smallest image (64px) is the wash source, not the 640px cover.
  // It is already soft once stretched across the header, so the blur behind it
  // can be a third of what .album-backdrop needs — and it is usually cached
  // from the library grid, so the header paints without a second fetch.
  const washUrl = smallestImage(album.images) ?? coverUrl;

  // "Go to album" is left out: it is this album. It would be disabled anyway —
  // Spotify's /albums/{id} inlines its tracks as SimplifiedTrackObjects with
  // no `album` key, whatever AlbumWithTracks claims — but an item that can
  // never fire is worse than no item.
  //
  // This used to be ninety lines of hand-rolled menu sitting next to the
  // shared one, and it had already drifted: its "Add to queue" reported
  // nothing when Spotify refused, so a failed queue looked exactly like a
  // successful one.
  const trackMenu = useTrackMenu({ omitGoToAlbum: true });


  return (
    <div className="sp-album-detail">
      <header className="sp-album-detail-header">
        {washUrl ? <DetailWash src={washUrl} /> : null}
        <div className="sp-overlay-back-row">
          <button type="button" className="sp-overlay-back" onClick={onBack}>
            ← Library
          </button>
        </div>
        <div className="sp-album-detail-meta">
          {coverUrl ? (
            <img className="sp-album-detail-cover" src={coverUrl} alt="" draggable={false} />
          ) : (
            <div className="sp-album-detail-cover sp-library-tile-cover-fallback" />
          )}
          <div className="sp-album-detail-text">
            <div className="sp-track-header-eyebrow">Album</div>
            <h1 className="sp-album-detail-title" title={album.name}>
              {album.name}
            </h1>
            <div className="sp-album-detail-sub">
              <span className="sp-album-detail-byline">{artistNames}</span>
              {year ? <span className="sp-album-detail-dot">·</span> : null}
              {year}
              <span className="sp-album-detail-dot">·</span>
              {album.total_tracks ?? tracks.length} tracks
            </div>
            <div className="sp-track-header-actions">
              <button
                type="button"
                className="sp-track-header-play"
                onClick={onPlayAlbum}
                aria-label={`Play ${album.name}`}
              >
                <IconPlaySmall />
                Play
              </button>
            </div>
          </div>
        </div>
      </header>
      <div className="sp-album-detail-scroll">
        {/* `sp-album-track-table` because the ARTIST page reuses
            .sp-album-detail-scroll for its own Popular table, and that one has
            an artwork column while this one does not. Rules meant for these
            rows have to say so by name or they reach both. */}
        <table className="sp-track-table sp-album-track-table">
          <thead>
            <tr>
              <th className="sp-track-index">#</th>
              <th className="sp-track-head-title">Title</th>
              <th className="sp-track-duration">Duration</th>
            </tr>
          </thead>
          <tbody>
            {tracks.map((track, index) => {
              const isPlaying = track.id === currentlyPlayingId;
              const trackForPlay = track as unknown as SpotifyTrack;
              const trackArtists = track.artists.map((a) => a.name).join(', ');
              // Every track on an album is credited to the album's artist, so
              // printing it on each row just repeats the header once per track
              // — fourteen "Grimes" under "Grimes". Features are the exception,
              // and the one credit on this page worth reading, so the line
              // renders only when the credits actually differ.
              const showArtists = trackArtists !== artistNames;
              return (
                <tr
                  key={`${track.id}-${index}`}
                  className="sp-track-row"
                  data-play="dblclick"
                  data-playing={isPlaying ? 'true' : 'false'}
                  onDoubleClick={() => onPlay(trackForPlay, album.uri)}
                  onContextMenu={(e) => trackMenu.open(trackForPlay, e)}
                >
                  <td className="sp-track-index">
                    {isPlaying ? (
                      <span className="sp-track-playing-icon">♫</span>
                    ) : (
                      <>
                        <span className="sp-track-number">{index + 1}</span>
                        <button
                          type="button"
                          className="sp-track-play-btn"
                          onClick={() => onPlay(trackForPlay, album.uri)}
                          aria-label={`Play ${track.name}`}
                          title={`Play ${track.name}`}
                        >
                          <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
                            <path d="M1 1.2 9.6 6 1 10.8z" fill="currentColor" />
                          </svg>
                        </button>
                      </>
                    )}
                  </td>
                  <td className="sp-track-title-cell">
                    <div className="sp-track-text">
                      <div className="sp-track-name">{track.name}</div>
                      {showArtists || track.explicit ? (
                        <div className="sp-track-artists">
                          {track.explicit ? <span className="sp-track-explicit">E</span> : null}
                          {showArtists ? trackArtists : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td className="sp-track-duration">{formatDuration(track.duration_ms)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {trackMenu.node}
    </div>
  );
}

interface QueueViewProps {
  onBack: () => void;
  onPlay: (track: SpotifyTrack) => void;
  currentlyPlayingId: string | null;
  refreshKey: number;
}

function QueueView({ onBack, onPlay, currentlyPlayingId, refreshKey }: QueueViewProps) {
  return (
    <div className="sp-queue-wrap">
      <div className="sp-overlay-back-row">
        <button type="button" className="sp-overlay-back" onClick={onBack}>
          ← Library
        </button>
      </div>
      <SpotifyQueue
        onPlay={onPlay}
        currentlyPlayingId={currentlyPlayingId}
        refreshKey={refreshKey}
      />
    </div>
  );
}


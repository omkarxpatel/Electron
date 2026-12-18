import { useCallback, useEffect, useState } from 'react';
import { getQueue, invalidateQueueCache, QUEUE_CHANGED_EVENT, wasUserQueued } from '../spotify/api';
import { moveInUpNext, removeFromUpNext, useUpNext } from '../state/upNext';
import { useQueueMode } from '../state/queueMode';
import type { SpotifyTrack } from '../spotify/types';
import { formatDuration } from '../shared/format';
import { smallestImage } from '../shared/image';
import { useTrackMenu } from '../spotify/useTrackMenu';

interface Props {
  onPlay: (track: SpotifyTrack) => void;
  currentlyPlayingId: string | null;
  /** Bumped by the parent whenever the panel opens — refetches the queue
   *  so we always show current state when the user pops the panel open. */
  refreshKey: number;
}

interface QueueState {
  currently_playing: SpotifyTrack | null;
  queue: SpotifyTrack[];
}

export function SpotifyQueue({ onPlay, currentlyPlayingId, refreshKey }: Props) {
  // No `source`: Spotify's queue is not a list you can edit. There is no
  // remove-from-queue endpoint at all, so there is nothing to offer beyond
  // the standard actions. The app's own Up Next above it is editable, and
  // has its own controls rather than menu items.
  const trackMenu = useTrackMenu();
  const upNextOurs = useUpNext();
  // With songs going straight to Spotify nothing lands in Up Next, and an
  // empty section promising that it will is wrong. Still shown while songs
  // left in it from the other mode are being handed over.
  const showUpNext = useQueueMode() === 'handoff' || upNextOurs.length > 0;
  // Drag state, as in SpotifyTrackList: the indices travel in component
  // state because the drag payload is only there to satisfy Firefox.
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const endDrag = useCallback((): void => {
    setDragFrom(null);
    setDragOver(null);
  }, []);
  const handleDrop = useCallback(
    (to: number): void => {
      setDragFrom((from) => {
        if (from !== null) moveInUpNext(from, to);
        return null;
      });
      setDragOver(null);
    },
    [],
  );
  const [data, setData] = useState<QueueState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  // Bumped to trigger a refetch from inside this component — used by the
  // window-level QUEUE_CHANGED event listener so adding a track from the
  // playlist updates the open queue panel without a full close/reopen.
  const [eventTick, setEventTick] = useState<number>(0);

  // Re-fetch whenever the panel re-opens, the currently-playing track
  // changes, or a queue mutation happens elsewhere in the app.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getQueue()
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setData({ currently_playing: null, queue: [] });
        } else {
          setData({
            currently_playing: res.currently_playing,
            queue: res.queue ?? [],
          });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('getQueue failed:', err);
        setData({ currently_playing: null, queue: [] });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, currentlyPlayingId, eventTick]);

  // Listen for in-app queue mutations. Spotify takes a moment to reflect a
  // POST /queue in the GET response, so we invalidate the cache and refetch
  // after a short delay rather than immediately.
  const bumpEventTick = useCallback(() => {
    invalidateQueueCache();
    window.setTimeout(() => setEventTick((n) => n + 1), 400);
  }, []);
  useEffect(() => {
    window.addEventListener(QUEUE_CHANGED_EVENT, bumpEventTick);
    return () => window.removeEventListener(QUEUE_CHANGED_EVENT, bumpEventTick);
  }, [bumpEventTick]);

  if (loading && !data) {
    return (
      <div className="sp-empty-state">
        <div className="sp-empty-sub">Loading queue…</div>
      </div>
    );
  }

  const upNext = data?.queue ?? [];
  const nowPlaying = data?.currently_playing ?? null;

  return (
    <div className="sp-queue-view">
      {trackMenu.node}
      {nowPlaying && (
        <section className="sp-queue-section">
          <h3 className="sp-queue-heading">Now Playing</h3>
          <QueueRow
            track={nowPlaying}
            highlight
            onClick={undefined}
            onContextMenu={(e) => trackMenu.open(nowPlaying, e)}
          />
        </section>
      )}
      {/* The app's own list, and the only part of this page that can be
          edited. Everything here is still ours: it goes to Spotify one song
          at a time, about half a minute before it is needed. */}
      {showUpNext && (
        <section className="sp-queue-section">
          <h3 className="sp-queue-heading">
            Up Next{' '}
            {upNextOurs.length > 0 ? <span className="sp-queue-count">({upNextOurs.length})</span> : null}
          </h3>
          {upNextOurs.length === 0 ? (
            <div className="sp-empty-sub">Nothing waiting. Queue a song and it lands here first.</div>
          ) : (
            <ul className="sp-queue-list">
              {upNextOurs.map((item, index) => (
                <li
                  key={item.id}
                  className="sp-queue-item"
                  draggable
                  data-dragging={dragFrom === index ? 'true' : undefined}
                  data-drop-target={dragOver === index && dragFrom !== index ? 'true' : undefined}
                  onDragStart={(e) => {
                    // Firefox refuses to start a drag with no payload. The
                    // index travels in state, so the contents do not matter.
                    e.dataTransfer.setData('text/plain', String(index));
                    e.dataTransfer.effectAllowed = 'move';
                    setDragFrom(index);
                  }}
                  onDragOver={(e) => {
                    // Without preventDefault the row is treated as an invalid
                    // drop target and onDrop never fires.
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDragOver(index);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDrop(index);
                  }}
                  onDragEnd={endDrag}
                >
                  <span className="sp-queue-grip" aria-hidden="true">
                    ⠿
                  </span>
                  <QueueRow
                    track={item.track}
                    highlight={false}
                    onClick={() => onPlay(item.track)}
                    onContextMenu={(e) => trackMenu.open(item.track, e)}
                  />
                  <button
                    type="button"
                    className="sp-queue-remove"
                    onClick={() => removeFromUpNext(item.id)}
                    aria-label={`Remove ${item.track.name} from Up Next`}
                    title="Remove from Up Next"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Spotify's own queue. Read-only by its API, not by choice: there is
          no remove, no reorder and no clear, so a song that has reached here
          plays unless it is skipped. Shown anyway, because hiding it would
          leave the page disagreeing with what you are about to hear. */}
      <section className="sp-queue-section">
        <h3 className="sp-queue-heading">
          From Spotify{' '}
          {upNext.length > 0 ? <span className="sp-queue-count">({upNext.length})</span> : null}
        </h3>
        {upNext.length === 0 ? (
          <div className="sp-empty-sub">Nothing queued.</div>
        ) : (
          <>
            <p className="sp-queue-locked-note">
              Spotify gives no way to take anything back out of its queue, so these cannot be
              moved or removed — only skipped when they play.
            </p>
            <ul className="sp-queue-list sp-queue-list-locked">
              {upNext.map((track, index) => (
                <li key={`${track.id}-${index}`}>
                  <QueueRow
                    track={track}
                    highlight={track.id === currentlyPlayingId}
                    source={wasUserQueued(track.uri) ? 'queued' : 'auto'}
                    onClick={() => onPlay(track)}
                    onContextMenu={(e) => trackMenu.open(track, e)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

type QueueRowSource = 'queued' | 'auto' | null;

interface QueueRowProps {
  track: SpotifyTrack;
  highlight: boolean;
  /** Where this row came from:
   *    'queued' = added to queue via this app (badge)
   *    'auto'   = context continuation (label)
   *    null     = no badge (e.g. now-playing row) */
  source?: QueueRowSource;
  onClick: (() => void) | undefined;
  onContextMenu: (e: React.MouseEvent) => void;
}

function QueueRow({ track, highlight, source = null, onClick, onContextMenu }: QueueRowProps) {
  const thumb = smallestImage(track.album?.images);
  const artistNames = track.artists.map((a) => a.name).join(', ');
  return (
    <button
      type="button"
      className="sp-queue-row"
      data-playing={highlight ? 'true' : 'false'}
      onClick={onClick}
      /* Not `disabled`: Chromium fires no contextmenu on a disabled control,
         and the now-playing row passes no onClick — so the one row you would
         most expect to right-click was the one row that could not be. Inert
         by hand instead, which also keeps it announced rather than dropping
         it out of the accessibility tree. */
      aria-disabled={!onClick}
      data-inert={!onClick ? 'true' : 'false'}
      tabIndex={onClick ? undefined : -1}
      onContextMenu={onContextMenu}
    >
      {thumb ? (
        <img className="sp-track-thumb" src={thumb} alt="" loading="lazy" draggable={false} />
      ) : (
        <div className="sp-track-thumb sp-track-thumb-fallback" />
      )}
      <div className="sp-track-text">
        <div className="sp-track-name">{track.name}</div>
        <div className="sp-track-artists">
          {track.explicit ? <span className="sp-track-explicit">E</span> : null}
          {artistNames}
        </div>
      </div>
      {source === 'queued' && (
        <span className="sp-queue-badge sp-queue-badge-queued" title="Added to queue from this app">
          Queued
        </span>
      )}
      {source === 'auto' && (
        <span className="sp-queue-badge sp-queue-badge-auto" title="Auto-continuation from the playing context">
          Auto
        </span>
      )}
      <div className="sp-queue-duration">{formatDuration(track.duration_ms)}</div>
    </button>
  );
}

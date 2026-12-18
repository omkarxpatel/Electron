import type { ContextMenuItem } from '../components/ContextMenu';
import type { SpotifyPlaylist, SpotifyTrack } from './types';
import { addToQueue, canEditPlaylist, isMissingScopeError } from './api';
import { enqueueUpNext } from '../state/upNext';
import { getQueueMode, noteSentToSpotify } from '../state/queueMode';
import {
  ensureIndexed,
  isIndexing,
  noteAdded,
  noteRemoved,
  playlistsContaining,
} from './playlistIndex';

/**
 * The one definition of a track's right-click menu.
 *
 * Two places show it — a row in the track list, and the now-playing track in
 * the player bar — and they have to agree. The wording here is not decorative:
 * the remove label tells you how many copies Spotify is about to delete, and
 * the failure text names the one thing that actually fixes a missing scope.
 * Two copies of that drift, and the copy that drifts is the one nobody is
 * looking at.
 */

/** What "Remove from…" acts on. */
export type TrackMenuSource =
  | { kind: 'liked' }
  | { kind: 'playlist'; playlist: SpotifyPlaylist };

export interface TrackMenuOptions {
  track: SpotifyTrack;
  /** Candidates for "Add to playlist"; filtered to the editable ones. */
  playlists: SpotifyPlaylist[];
  userId: string | null;
  /**
   * The list to remove from, or null to leave the item out entirely.
   *
   * null rather than disabled on purpose. The player bar is the case: the
   * track playing is often not from the list you have open, and a greyed
   * "Remove from this playlist" there is worse than no item — it invites you
   * to wonder which playlist it meant, and the honest answer is one you
   * cannot see.
   */
  source: TrackMenuSource | null;
  /** Loaded tracks of `source`, for the duplicate count. Empty is fine. */
  sourceTracks: SpotifyTrack[];
  /**
   * Include a Liked Songs toggle when this is a boolean. null means the
   * saved state hasn't loaded, and the item renders disabled rather than
   * guessing a direction — offering "Save" for something already saved
   * un-saves it on click, which is the opposite of what was asked.
   * undefined leaves the item out.
   */
  saved?: boolean | null;
  onToggleSaved?: () => Promise<void> | void;
  onAddToPlaylist: (playlistId: string, track: SpotifyTrack) => Promise<void>;
  onRemoveFromSource: (track: SpotifyTrack) => Promise<void>;
  /**
   * Which copy of this track the menu was opened on, counted over the copies
   * in playlist order from 0. Undefined where the surface has no row to
   * count — the player bar, a search result — and the per-copy item is then
   * left out, because "this copy" has to mean a row you can see.
   */
  copyIndex?: number;
  /** Drop just `copyIndex`. Omitted leaves the per-copy item out. */
  onRemoveOneCopy?: (track: SpotifyTrack, copyIndex: number) => Promise<void>;
  /**
   * Both omitted where the item would navigate to the view it was opened
   * from. The album page leaves out "Go to album" and the artist page leaves
   * out "Go to artist" — an entry that reloads the page you are looking at
   * reads as broken, and disabling it instead just raises the question of
   * why it is there.
   */
  onGoToAlbum?: (track: SpotifyTrack) => void;
  onGoToArtist?: (track: SpotifyTrack) => void;
  /** Runs a write and reports it — see createEditRunner. */
  runEdit: (okText: string, fn: () => Promise<void>) => void;
  showNotice: (text: string) => void;
}

/**
 * Wraps a playlist write so the result is always visible.
 *
 * A write that fails silently is the worst outcome here: the next move is to
 * open Spotify to check, which is the thing this menu exists to avoid.
 */
export function createEditRunner(
  showNotice: (text: string) => void,
): (okText: string, fn: () => Promise<void>) => void {
  return (okText, fn) => {
    void fn().then(
      () => showNotice(okText),
      (err: unknown) => {
        console.error('playlist edit failed:', err);
        // A missing scope never resolves by retrying — the token was issued
        // before playlist-modify-* was requested, so say what actually fixes
        // it instead of showing a generic failure.
        showNotice(
          isMissingScopeError(err)
            ? 'Reconnect Spotify in Settings to allow playlist edits'
            : 'Spotify rejected that — nothing changed',
        );
      },
    );
  };
}

export function buildTrackMenuItems(opts: TrackMenuOptions): ContextMenuItem[] {
  const {
    track,
    playlists,
    userId,
    source,
    sourceTracks,
    saved,
    onToggleSaved,
    onAddToPlaylist,
    onRemoveFromSource,
    copyIndex,
    onRemoveOneCopy,
    onGoToAlbum,
    onGoToArtist,
    runEdit,
    showNotice,
  } = opts;

  const editable = playlists.filter((p) => canEditPlaylist(p, userId));

  // Reading every playlist is what answers "is it already in there", and it
  // only happens because a menu asked: this function is only reached with a
  // menu open, so a user who never opens one never pays for the crawl.
  //
  // Yes, this kicks off network work from a render-phase useMemo. It is safe
  // because ensureIndexed is idempotent — a double render under StrictMode,
  // or a render React throws away, starts nothing twice. The alternative was
  // the same useEffect duplicated in all three components that own one of
  // these menus. See playlistIndex.ts.
  ensureIndexed(editable);
  const already = playlistsContaining(
    track.uri,
    editable.map((p) => p.id),
  );

  const targets: ContextMenuItem[] = editable.map((p) => ({
    label: p.name,
    // Marked, not disabled. Spotify allows duplicates and sometimes you want
    // one; this says what is true and leaves the choice alone.
    badge: already.has(p.id) ? 'Added' : undefined,
    onClick: () =>
      runEdit(`Added to ${p.name}`, async () => {
        await onAddToPlaylist(p.id, track);
        // Keep the marker honest straight away rather than waiting for the
        // next session's crawl to notice.
        noteAdded(p.id, track.uri);
      }),
  }));

  // Playlists holding the track first, each group still alphabetical-by-arrival
  // within itself. The whole reason to open this submenu is to decide where a
  // track should go, and the ones it is already in are the answer you need
  // before you pick.
  targets.sort((a, b) => Number(!!b.badge) - Number(!!a.badge));

  const items: ContextMenuItem[] = [
    {
      label: 'Add to playlist',
      submenu: {
        items: targets,
        filterPlaceholder: 'Find a playlist',
        emptyLabel: userId ? 'No playlists you can edit' : 'Loading your playlists…',
        // Says why some rows have no marker yet, so a half-filled list reads
        // as "still looking" rather than "definitely not in those".
        footerLabel: isIndexing() ? 'Checking your playlists…' : undefined,
      },
    },
  ];

  if (source) {
    // Spotify's playlist remove ignores the position you pass and deletes
    // every copy of the URI, so the label has to say so when we can see
    // duplicates. Only the loaded span is countable — further copies may lurk
    // past it, which is why the singular wording claims nothing about "just
    // this one". Liked Songs can't hold duplicates at all.
    const copies = sourceTracks.filter((t) => t.uri === track.uri).length;
    const liked = source.kind === 'liked';
    const editable = liked || canEditPlaylist(source.playlist, userId);
    const removeLabel = liked
      ? 'Remove from Liked Songs'
      : copies > 1
        ? `Remove all ${copies} copies from this playlist`
        : 'Remove from this playlist';

    /* With duplicates on screen, "remove" is two different actions and the
     * menu has to offer both. The per-copy one goes first: someone who opened
     * this menu on the second of three rows means that row, and the all-copies
     * item is the one that needs thinking about. */
    if (!liked && copies > 1 && copyIndex !== undefined && onRemoveOneCopy) {
      items.push({
        label: `Remove this copy (${copyIndex + 1} of ${copies})`,
        disabled: !editable,
        title: editable
          ? 'Deletes every copy and puts the others back where they were, because Spotify has no way to delete just one'
          : 'You can only edit playlists you own or collaborate on',
        onClick: () =>
          runEdit('Removed one copy', async () => {
            await onRemoveOneCopy(track, copyIndex);
          }),
      });
    }

    items.push({
      label: removeLabel,
      disabled: !editable,
      title: editable ? undefined : 'You can only edit playlists you own or collaborate on',
      onClick: () =>
        runEdit(liked ? 'Removed from Liked Songs' : 'Removed', async () => {
          await onRemoveFromSource(track);
          // Drop the marker too, or the submenu keeps claiming the track is
          // in a playlist we just took it out of.
          if (!liked) noteRemoved(source.playlist.id, track.uri);
        }),
    });
  }

  if (saved !== undefined && onToggleSaved) {
    items.push({
      label: saved ? 'Remove from Liked Songs' : 'Save to Liked Songs',
      disabled: saved === null,
      onClick: () => {
        void Promise.resolve(onToggleSaved()).then(
          () => showNotice(saved ? 'Removed from Liked Songs' : 'Saved to Liked Songs'),
          (err: unknown) => {
            console.error('toggleSaved failed:', err);
            showNotice('Spotify rejected that — nothing changed');
          },
        );
      },
    });
  }

  items.push({
    // Where it goes is the listener's setting (src/state/queueMode.ts).
    // Straight to Spotify by default, so Spotify handles every skip itself;
    // or into the app's Up Next, handed over about half a minute before it
    // plays (src/state/upNext.ts), which keeps the list editable.
    label: 'Add to queue',
    onClick: () => {
      if (getQueueMode() === 'handoff') {
        enqueueUpNext(track);
        showNotice('Added to Up Next');
        return;
      }
      addToQueue(track.uri).then(
        () => {
          noteSentToSpotify(track.id);
          showNotice('Added to queue');
        },
        (err: unknown) => {
          console.error('Add to queue failed:', err);
          // No active device reads as a 404, and is the one cause worth
          // naming: starting playback anywhere fixes it.
          showNotice(
            String(err).includes('404')
              ? 'No active Spotify device — start playback first'
              : 'Spotify rejected that — nothing was queued',
          );
        },
      );
    },
  });

  // `separator` sits on whichever of the two comes first, so the rule above
  // the navigation group survives either one being left out.
  let needsSeparator = true;
  if (onGoToAlbum) {
    items.push({
      separator: true,
      label: 'Go to album',
      // An album page's tracks arrive as Spotify SimplifiedTrackObjects with
      // no `album` key at all, despite the declared type — so this is a real
      // runtime case, not defensive padding.
      disabled: !track.album?.id,
      onClick: () => onGoToAlbum(track),
    });
    needsSeparator = false;
  }

  if (onGoToArtist) {
    items.push({
      separator: needsSeparator,
      label: 'Go to artist',
      disabled: !track.artists[0]?.id,
      onClick: () => onGoToArtist(track),
    });
    needsSeparator = false;
  }

  items.push({
    separator: needsSeparator,
    label: 'Copy Spotify link',
    onClick: () => {
      void navigator.clipboard
        .writeText(`https://open.spotify.com/track/${track.id}`)
        .then(() => showNotice('Link copied'))
        .catch((err: unknown) => console.error('clipboard write failed:', err));
    },
  });

  return items;
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Album } from '@platen/shared';
import { useAuth } from '../hooks/useAuth';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import { api } from '../lib/api';
import { isShared } from '../lib/invite';
import { IconAlbums, IconChevronLeft, IconLock, IconPlus, IconSpinner, IconUsers } from './Icons';
import './AddToAlbumDialog.css';

interface AddToAlbumDialogProps {
  assetIds: string[];
  onClose: () => void;
  onDone: () => void;
}

export function AddToAlbumDialog({ assetIds, onClose, onDone }: AddToAlbumDialogProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const keyboard = useKeyboardInset();
  const [newAlbumName, setNewAlbumName] = useState('');
  // A shared album: one more step, for something to say with the photos.
  const [sharing, setSharing] = useState<Album | null>(null);
  const [caption, setCaption] = useState('');

  const { data: everyAlbum, isLoading } = useQuery({ queryKey: ['albums'], queryFn: api.albums });
  // Your own, and shared ones that let you add.
  const albums = everyAlbum?.filter((album) => album.canEdit);

  const invalidate = () => {
    // Into a locked album, they leave the page behind this.
    for (const key of ['assets', 'buckets', 'memories']) void queryClient.invalidateQueries({ queryKey: [key] });
    void queryClient.invalidateQueries({ queryKey: ['albums'] });
    void queryClient.invalidateQueries({ queryKey: ['album-assets'] });
    void queryClient.invalidateQueries({ queryKey: ['album-activity'] });
    void queryClient.invalidateQueries({ queryKey: ['photo-social'] });
  };

  const addToExisting = useMutation({
    mutationFn: (albumId: string) => api.addToAlbum(albumId, assetIds, caption.trim() || undefined),
    onSuccess: () => {
      invalidate();
      onDone();
    },
  });

  const createWith = useMutation({
    mutationFn: (name: string) => api.createAlbum({ name, assetIds }),
    onSuccess: () => {
      invalidate();
      onDone();
    },
  });

  const busy = addToExisting.isPending || createWith.isPending;
  // Up by as much as an iPhone's keyboard covers.
  const aboveKeyboard = keyboard > 0 ? { paddingBottom: `calc(${keyboard}px + var(--space-3))` } : undefined;

  if (sharing) {
    return (
      <div className="dialog-backdrop" style={aboveKeyboard} onClick={onClose}>
        <form
          className="dialog card"
          onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) addToExisting.mutate(sharing.id);
          }}
          role="dialog"
          aria-modal="true"
          aria-label={`Add to ${sharing.name}`}
        >
          <header className="dialog-header dialog-header-back">
            <button type="button" className="btn btn-icon" onClick={() => setSharing(null)} aria-label="Back to the albums">
              <IconChevronLeft size={18} />
            </button>
            <h2>
              Add {assetIds.length === 1 ? 'a photo' : `${assetIds.length} photos`} to {sharing.name}
            </h2>
          </header>
          <textarea
            className="dialog-caption"
            placeholder="Say something with them… (optional)"
            aria-label="Caption"
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            maxLength={2000}
            rows={3}
            autoFocus
          />
          {addToExisting.isError && (
            <p className="dialog-error" role="alert">
              {addToExisting.error instanceof Error ? addToExisting.error.message : 'Could not add them.'}
            </p>
          )}
          <footer className="dialog-footer">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <IconSpinner size={17} /> : caption.trim() ? 'Add with caption' : 'Add'}
            </button>
          </footer>
        </form>
      </div>
    );
  }

  return (
    <div className="dialog-backdrop" style={aboveKeyboard} onClick={onClose}>
      <div
        className="dialog card"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Add to album"
      >
        <header className="dialog-header">
          <h2>Add {assetIds.length} {assetIds.length === 1 ? 'item' : 'items'} to…</h2>
        </header>

        <form
          className="dialog-create"
          onSubmit={(event) => {
            event.preventDefault();
            if (newAlbumName.trim()) createWith.mutate(newAlbumName.trim());
          }}
        >
          <input
            className="input"
            placeholder="New album name"
            value={newAlbumName}
            onChange={(event) => setNewAlbumName(event.target.value)}
            maxLength={200}
            autoFocus
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!newAlbumName.trim() || busy}
            aria-label="Create album and add"
          >
            <IconPlus size={17} />
          </button>
        </form>

        <div className="dialog-list">
          {isLoading ? (
            <div className="dialog-loading">
              <IconSpinner size={20} />
            </div>
          ) : albums && albums.length > 0 ? (
            albums.map((album) => (
              <button
                key={album.id}
                type="button"
                className="dialog-album"
                onClick={() => (isShared(album, user?.id) ? setSharing(album) : addToExisting.mutate(album.id))}
                disabled={busy}
              >
                <span className="dialog-album-icon">
                  <IconAlbums size={16} />
                </span>
                <span className="dialog-album-name">{album.name}</span>
                {isShared(album, user?.id) && (
                  <span className="dialog-album-shared" title="Shared">
                    <IconUsers size={15} />
                  </span>
                )}
                <span className="dialog-album-count">{album.locked ? <IconLock size={15} /> : album.assetCount}</span>
              </button>
            ))
          ) : (
            <p className="dialog-hint">No albums yet — create one above.</p>
          )}
        </div>

        <footer className="dialog-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </footer>
      </div>
    </div>
  );
}

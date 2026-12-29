import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import { useUploads } from '../hooks/useUploads';
import { api, assetThumbnailUrl } from '../lib/api';
import { IconAlbums, IconPhotos, IconPlus, IconSpinner } from './Icons';
import './AddToAlbumDialog.css';

/**
 * Where should these go? Asked before the photo picker opens, so that photos
 * meant for an album never have to be found again in the library.
 */
export function UploadSheet({ onClose }: { onClose: () => void }) {
  const { pickFiles } = useUploads();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keyboard = useKeyboardInset();
  const [name, setName] = useState('');

  const { data, isLoading } = useQuery({ queryKey: ['albums'], queryFn: api.albums });
  const albums = data?.filter((album) => album.canEdit);

  const create = useMutation({
    mutationFn: (albumName: string) => api.createAlbum({ name: albumName }),
    // A browser opens its picker only in answer to a tap, and by now that one
    // is spent: the new album's own page has the button for it.
    onSuccess: (album) => {
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      onClose();
      navigate(`/albums/${album.id}`);
    },
  });

  return (
    <div
      className="dialog-backdrop"
      style={keyboard > 0 ? { paddingBottom: `calc(${keyboard}px + var(--space-3))` } : undefined}
      onClick={onClose}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      <div
        className="dialog card"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Upload photos"
      >
        <header className="dialog-header">
          <h2>Upload to</h2>
        </header>

        <div className="dialog-list">
          <button
            type="button"
            className="dialog-album"
            autoFocus
            onClick={() => {
              pickFiles();
              onClose();
            }}
          >
            <span className="dialog-album-icon is-accent">
              <IconPhotos size={19} />
            </span>
            <span className="dialog-album-name">Just my library</span>
          </button>

          {isLoading && (
            <div className="dialog-loading">
              <IconSpinner size={20} />
            </div>
          )}
          {albums?.map((album) => (
            <button
              key={album.id}
              type="button"
              className="dialog-album"
              onClick={() => {
                pickFiles({ id: album.id, name: album.name });
                onClose();
              }}
            >
              <span className="dialog-album-icon">
                {album.coverAssetId ? (
                  <img src={assetThumbnailUrl(album.coverAssetId, album.updatedAt)} alt="" />
                ) : (
                  <IconAlbums size={19} />
                )}
              </span>
              <span className="dialog-album-name">{album.name}</span>
              <span className="dialog-album-count">{album.assetCount.toLocaleString()}</span>
            </button>
          ))}
        </div>

        <form
          className="dialog-create"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !create.isPending) create.mutate(name.trim());
          }}
        >
          <input
            className="input"
            placeholder="Or start a new album"
            aria-label="New album name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
          />
          <button
            type="submit"
            className="btn btn-primary btn-icon"
            disabled={!name.trim() || create.isPending}
            aria-label="Create album"
          >
            <IconPlus size={17} />
          </button>
        </form>
        {create.isError && (
          <p className="dialog-error" role="alert">
            {create.error instanceof Error ? create.error.message : 'Could not make the album.'}
          </p>
        )}
      </div>
    </div>
  );
}

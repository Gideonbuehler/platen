import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlbums, IconLock, IconPlus, IconSpinner, IconUsers } from '../components/Icons';
import type { Album } from '@platen/shared';
import { useAuth } from '../hooks/useAuth';
import { api, assetThumbnailUrl } from '../lib/api';
import './Albums.css';

export function AlbumsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');

  const { user } = useAuth();
  const { data: albums, isLoading } = useQuery({ queryKey: ['albums'], queryFn: api.albums });
  // Albums other people made and shared with you come first: they are the new ones.
  const sharedWithMe = (albums ?? []).filter((album) => album.ownerId !== user?.id);
  const mine = (albums ?? []).filter((album) => album.ownerId === user?.id);

  const createAlbum = useMutation({
    mutationFn: (albumName: string) => api.createAlbum({ name: albumName }),
    // Opened at once: the next thing is to put photos in it.
    onSuccess: (album) => {
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      navigate(`/albums/${album.id}`);
    },
  });

  if (isLoading) {
    return (
      <div className="albums-loading">
        <IconSpinner size={26} />
      </div>
    );
  }

  return (
    <>
      <header className="albums-header">
        <div>
          <h1>Albums</h1>
          {albums && albums.length > 0 && (
            <p className="albums-subtitle">
              {albums.length} {albums.length === 1 ? 'album' : 'albums'}
            </p>
          )}
        </div>

        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <IconPlus size={17} />
          New album
        </button>
      </header>

      {creating && (
        <form
          className="albums-create card"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) createAlbum.mutate(name.trim());
          }}
        >
          <input
            className="input"
            placeholder="Album name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
            maxLength={200}
          />
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || createAlbum.isPending}>
            Create
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setCreating(false);
              setName('');
            }}
          >
            Cancel
          </button>
        </form>
      )}

      {albums && albums.length === 0 ? (
        <div className="albums-empty">
          <IconAlbums size={40} />
          <h2>No albums yet</h2>
          <p>Group photos into albums to find them faster, or to share a set with someone.</p>
        </div>
      ) : (
        <>
          {sharedWithMe.length > 0 && (
            <>
              <h2 className="albums-section-title">Shared with you</h2>
              <div className="albums-grid">
                {sharedWithMe.map((album) => (
                  <AlbumCard key={album.id} album={album} mine={false} />
                ))}
              </div>
            </>
          )}
          {mine.length > 0 && (
            <>
              {sharedWithMe.length > 0 && <h2 className="albums-section-title">Your albums</h2>}
              <div className="albums-grid">
                {mine.map((album) => (
                  <AlbumCard key={album.id} album={album} mine />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

function AlbumCard({ album, mine }: { album: Album; mine: boolean }) {
  return (
    <Link to={`/albums/${album.id}`} className="album-card">
      <div className="album-cover">
        {album.coverAssetId ? (
          <img
            src={assetThumbnailUrl(album.coverAssetId, album.updatedAt)}
            alt=""
            loading="lazy"
            onError={(event) => {
              event.currentTarget.style.visibility = 'hidden';
            }}
          />
        ) : (
          <div className="album-cover-empty">
            {album.locked ? <IconLock size={26} /> : <IconAlbums size={26} />}
          </div>
        )}
      </div>

      <div className="album-meta">
        <h3>{album.name}</h3>
        <p>
          {album.locked ? 'Locked' : `${album.assetCount} ${album.assetCount === 1 ? 'item' : 'items'}`}
          {mine && album.sharedWith.length > 0 && (
            <span className="album-shared">
              <IconUsers size={13} />
              {album.sharedWith.length}
            </span>
          )}
        </p>
        {!mine && (
          <p className="album-from">
            <IconUsers size={13} />
            From {album.ownerName}
          </p>
        )}
      </div>
    </Link>
  );
}

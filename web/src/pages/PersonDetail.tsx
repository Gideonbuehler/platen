import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Asset } from '@platen/shared';
import { AddToAlbumDialog } from '../components/AddToAlbumDialog';
import { IconCheck, IconChevronLeft, IconSpinner, IconUsers } from '../components/Icons';
import { Lightbox } from '../components/Lightbox';
import { NotThemDialog } from '../components/NotThemDialog';
import { PersonPictureDialog } from '../components/PersonPictureDialog';
import { PhotoGrid } from '../components/PhotoGrid';
import { SelectionBar } from '../components/SelectionBar';
import { api, faceThumbnailUrl } from '../lib/api';
import { moveToSecureQuestion } from '../lib/unlocks';
import './People.css';

export function PersonDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<'album' | 'not-them' | null>(null);
  const [picking, setPicking] = useState(false);
  const closePicking = useCallback(() => setPicking(false), []);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const { data: person, isLoading } = useQuery({
    queryKey: ['person', id],
    queryFn: () => api.person(id!),
    enabled: Boolean(id),
  });

  const { data: page } = useQuery({
    queryKey: ['person-assets', id],
    queryFn: () => api.personAssets(id!),
    enabled: Boolean(id),
  });

  // Seed the input once the person loads, without clobbering an in-progress edit.
  useEffect(() => {
    if (person && !editing) setName(person.name ?? '');
  }, [person, editing]);

  const rename = useMutation({
    mutationFn: (value: string) => api.updatePerson(id!, { name: value || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['person', id] });
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setEditing(false);
    },
  });

  const hide = useMutation({
    mutationFn: (isHidden: boolean) => api.updatePerson(id!, { isHidden }),
    onSuccess: (changed) => {
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      void queryClient.invalidateQueries({ queryKey: ['people-suggestions'] });
      queryClient.setQueryData(['person', id], changed);
      // Where there is an Undo for a moment, and a list of everyone hidden.
      if (changed.isHidden) navigate('/people', { state: { hid: { id: changed.id, name: changed.name } } });
    },
    onError: (error: unknown) => window.alert(error instanceof Error ? error.message : 'That did not work.'),
  });

  const assets = useMemo(() => page?.items ?? [], [page]);
  const selectedIds = useMemo(() => [...selection], [selection]);

  const done = () => {
    setDialog(null);
    setSelection(new Set());
  };

  // Photos here also show in Photos, albums, search and with other people.
  const act = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onError: (error: unknown) => window.alert(error instanceof Error ? error.message : 'That did not work.'),
    onSettled: () => queryClient.invalidateQueries(),
  });

  const setFavorite = (items: Asset[], isFavorite: boolean) => {
    const ids = new Set(items.map((asset) => asset.id));
    // At once, without waiting for the server.
    queryClient.setQueryData<typeof page>(['person-assets', id], (previous) =>
      previous && {
        ...previous,
        items: previous.items.map((asset) => (ids.has(asset.id) ? { ...asset, isFavorite } : asset)),
      },
    );
    act.mutate(() => Promise.all(items.map((asset) => api.updateAsset(asset.id, { isFavorite }))));
  };

  const openAt = useCallback(
    (asset: Asset) => setLightboxIndex(assets.findIndex((a) => a.id === asset.id)),
    [assets],
  );

  if (isLoading || !person) {
    return (
      <div className="people-loading">
        <IconSpinner size={26} />
      </div>
    );
  }

  return (
    <>
      <Link to="/people" className="album-back">
        <IconChevronLeft size={16} />
        People
      </Link>

      <header className="person-detail-header">
        <div className="person-detail-avatar">
          {person.coverFaceId ? (
            <img src={faceThumbnailUrl(person.coverFaceId)} alt="" />
          ) : (
            <div className="person-avatar-empty">
              <IconUsers size={26} />
            </div>
          )}
        </div>

        <div className="person-detail-meta">
          {editing ? (
            <form
              className="person-name-form"
              onSubmit={(event) => {
                event.preventDefault();
                rename.mutate(name.trim());
              }}
            >
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Add a name"
                maxLength={120}
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-icon" aria-label="Save name">
                <IconCheck size={17} />
              </button>
            </form>
          ) : (
            <button type="button" className="person-detail-name" onClick={() => setEditing(true)}>
              {person.name ?? 'Add a name'}
            </button>
          )}

          <p className="people-subtitle">
            {person.assetCount} {person.assetCount === 1 ? 'photo' : 'photos'} ·{' '}
            {person.faceCount} {person.faceCount === 1 ? 'face' : 'faces'}
          </p>
        </div>

        {person.faceCount > 1 && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setPicking(true)}
          >
            Change picture
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={hide.isPending}
          onClick={() => hide.mutate(!person.isHidden)}
        >
          {person.isHidden ? 'Unhide' : 'Hide this person'}
        </button>
      </header>

      {picking && <PersonPictureDialog person={person} onClose={closePicking} />}

      <PhotoGrid
        assets={assets}
        onOpen={openAt}
        selection={selection}
        onSelectionChange={setSelection}
        empty={
          <div className="people-empty">
            <IconUsers size={38} />
            <h2>No photos</h2>
            <p>The photos this person appeared in may have been deleted.</p>
          </div>
        }
      />

      {lightboxIndex !== null && assets[lightboxIndex] && (
        <Lightbox
          assets={assets}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onToggleFavorite={(asset) => setFavorite([asset], !asset.isFavorite)}
          onDelete={(asset) => {
            act.mutate(() => api.deleteAssets([asset.id]));
            // Stay in the viewer on the next photo, unless that was the last one.
            if (lightboxIndex >= assets.length - 1) setLightboxIndex(null);
          }}
        />
      )}

      <SelectionBar
        count={selection.size}
        onClear={done}
        onNotThem={() => setDialog('not-them')}
        onFavorite={() => {
          setFavorite(assets.filter((asset) => selection.has(asset.id) && !asset.isFavorite), true);
          done();
        }}
        onAddToAlbum={() => setDialog('album')}
        onArchive={() => {
          act.mutate(() => Promise.all(selectedIds.map((assetId) => api.updateAsset(assetId, { isArchived: true }))));
          done();
        }}
        onSecure={() => {
          if (!window.confirm(moveToSecureQuestion(selectedIds.length))) return;
          act.mutate(() => api.addToSecure(selectedIds));
          done();
        }}
        onDelete={() => {
          act.mutate(() => api.deleteAssets(selectedIds));
          done();
        }}
      />

      {dialog === 'album' && (
        <AddToAlbumDialog assetIds={selectedIds} onClose={() => setDialog(null)} onDone={done} />
      )}

      {dialog === 'not-them' && (
        <NotThemDialog
          person={person}
          assetIds={selectedIds}
          onClose={() => setDialog(null)}
          onDone={() => {
            // Someone without a name goes when their last photo does.
            if (!person.name && selection.size >= assets.length) navigate('/people');
            done();
            void queryClient.invalidateQueries();
          }}
        />
      )}
    </>
  );
}

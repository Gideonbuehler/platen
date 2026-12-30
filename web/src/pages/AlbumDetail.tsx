import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlbumActivity } from '../components/AlbumActivity';
import { GridSizeControl } from '../components/GridSizeControl';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Asset } from '@platen/shared';
import {
  IconAlbums,
  IconChevronLeft,
  IconLock,
  IconPlus,
  IconShare,
  IconSpinner,
  IconTrash,
} from '../components/Icons';
import { AlbumLockPanel } from '../components/AlbumLockPanel';
import { LockScreen } from '../components/LockScreen';
import { Lightbox } from '../components/Lightbox';
import { PhotoGrid } from '../components/PhotoGrid';
import { SelectionBar } from '../components/SelectionBar';
import { useAuth } from '../hooks/useAuth';
import { useUploads, useUploadTarget } from '../hooks/useUploads';
import { api, assetPreviewUrl } from '../lib/api';
import { moveToSecureQuestion, useUnlocked } from '../lib/unlocks';
import { inviteMessage, isShared, smsHref } from '../lib/invite';
import './Albums.css';

export function AlbumDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [startWithComments, setStartWithComments] = useState(false);
  // In the address, so a reload or a link comes back to the same side of the album.
  const [params, setParams] = useSearchParams();
  const [sharePanelOpen, setSharePanelOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [publicLink, setPublicLink] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  // A locked album takes the PIN again before it is deleted.
  const [deleting, setDeleting] = useState(false);
  const [deletePin, setDeletePin] = useState('');
  const [lockPanelOpen, setLockPanelOpen] = useState(false);
  const unlocked = useUnlocked(id!);

  const { data: album, isLoading } = useQuery({
    queryKey: ['album', id, unlocked],
    queryFn: () => api.album(id!),
    enabled: Boolean(id),
  });

  const { pickFiles } = useUploads();
  useUploadTarget(album?.canEdit ? album : null);
  const isOpen = album !== undefined && (!album.locked || unlocked);

  const { data: page, isFetching: pageLoading } = useQuery({
    queryKey: ['album-assets', id],
    queryFn: () => api.albumAssets(id!),
    enabled: isOpen,
  });

  const assets = useMemo(() => page?.items ?? [], [page]);

  // Another album, or its other side: a photo that was open is not part of it.
  const tab = params.get('tab');
  useEffect(() => {
    setLightboxIndex(null);
    setSelection(new Set());
  }, [id, tab]);

  // The photo a notification is about, once the album is here and up to date.
  const linkedPhoto = params.get('photo');
  const linkedComments = params.has('comments');
  useEffect(() => {
    if (!linkedPhoto || !page || pageLoading) return;
    const index = page.items.findIndex((asset) => asset.id === linkedPhoto);
    setStartWithComments(linkedComments);
    setLightboxIndex(index === -1 ? null : index);
    setParams({}, { replace: true });
  }, [linkedPhoto, linkedComments, page, pageLoading, setParams]);

  const removeFromAlbum = useMutation({
    mutationFn: (assetIds: string[]) => api.removeFromAlbum(id!, assetIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['album-assets', id] });
      void queryClient.invalidateQueries({ queryKey: ['album', id] });
      setSelection(new Set());
    },
  });

  const deleteAlbum = useMutation({
    mutationFn: (pin?: string) => api.deleteAlbum(id!, pin),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      navigate('/albums');
    },
  });

  const shareWithUser = useMutation({
    mutationFn: (email: string) => api.shareAlbumWith(id!, email),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['album', id] });
      setShareEmail('');
      setShareError(null);
    },
    onError: (error: unknown) => {
      setShareError(error instanceof Error ? error.message : 'Could not share the album.');
    },
  });

  const createInvite = useMutation({
    mutationFn: () => api.createAlbumInvite(id!, true),
    onSuccess: (invite) => setInviteLink(`${window.location.origin}/i/${invite.token}`),
    onError: (error: unknown) => setShareError(error instanceof Error ? error.message : 'Could not make a link.'),
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => api.removeAlbumMember(id!, userId),
    onSuccess: (_result, userId) => {
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      if (userId === user?.id) navigate('/albums');
      else void queryClient.invalidateQueries({ queryKey: ['album', id] });
    },
    onError: (error: unknown) => setShareError(error instanceof Error ? error.message : 'Could not do that.'),
  });

  const createLink = useMutation({
    mutationFn: () => api.createShareLink({ albumId: id!, allowDownload: true }),
    onSuccess: (link) => {
      setPublicLink(`${window.location.origin}/s/${link.key}`);
    },
  });

  const openAt = useCallback(
    (asset: Asset) => {
      setStartWithComments(false);
      setLightboxIndex(assets.findIndex((a) => a.id === asset.id));
    },
    [assets],
  );
  // From the activity: the album's photos, opened at that one.
  const openPhoto = useCallback(
    (assetId: string, options?: { comments?: boolean }) => {
      const at = assets.findIndex((a) => a.id === assetId);
      if (at < 0) return;
      setStartWithComments(options?.comments ?? false);
      setLightboxIndex(at);
    },
    [assets],
  );

  if (isLoading || !album) {
    return (
      <div className="albums-loading">
        <IconSpinner size={26} />
      </div>
    );
  }

  const owned = album.ownerId === user?.id;
  if (!isOpen) {
    return (
      <>
        <Link to="/albums" className="album-back">
          <IconChevronLeft size={16} />
          Albums
        </Link>
        {!album.needsPin && (
          <LockScreen
            key={album.id}
            scope={album.id}
            title={album.name}
            hint={owned ? 'This album is locked.' : `${album.ownerName} locked this album. Open it with your own PIN.`}
            label={album.pinLength ? 'PIN' : 'Album password'}
            pinLength={album.pinLength}
            autoComplete="off"
            open={(password) => api.unlockAlbum(album.id, password)}
          >
            {!lockPanelOpen && (
              <button type="button" className="btn btn-ghost" onClick={() => setLockPanelOpen(true)}>
                Forgot the PIN?
              </button>
            )}
          </LockScreen>
        )}
        {(album.needsPin || lockPanelOpen) && (
          <AlbumLockPanel album={album} forgotten onDone={() => setLockPanelOpen(false)} />
        )}
      </>
    );
  }
  const shared = isShared(album, user?.id);
  const view = shared && tab === 'activity' ? 'activity' : 'photos';
  const message = inviteLink ? inviteMessage(album.name, inviteLink) : '';

  return (
    <>
      <Link to="/albums" className="album-back">
        <IconChevronLeft size={16} />
        Albums
      </Link>

      <header className={`album-hero${album.coverAssetId ? ' has-cover' : ''}`}>
        {album.coverAssetId && (
          <img className="album-hero-cover" src={assetPreviewUrl(album.coverAssetId, album.updatedAt)} alt="" />
        )}
        <div className="album-hero-title">
          <h1>{album.name}</h1>
          <p className="albums-subtitle">
            {album.assetCount} {album.assetCount === 1 ? 'item' : 'items'}
            {!owned && ` · ${album.ownerName}’s album`}
          </p>
        </div>

        <div className="album-detail-actions">
          {album.canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => pickFiles(album)}>
              <IconPlus size={17} />
              Add photos
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setSharePanelOpen((open) => !open)}
          >
            <IconShare size={17} />
            {owned ? 'Share' : 'People'}
          </button>
          {owned && (
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              aria-label="Lock and cover"
              title="Lock and cover"
              aria-expanded={lockPanelOpen}
              onClick={() => setLockPanelOpen((open) => !open)}
            >
              <IconLock size={17} />
            </button>
          )}
          {owned && (
            <button
              type="button"
              className="btn btn-danger btn-icon"
              aria-label="Delete album"
              onClick={() => {
                if (album.locked) setDeleting((open) => !open);
                else if (window.confirm(`Delete the album "${album.name}"? The photos themselves are kept.`)) {
                  deleteAlbum.mutate(undefined);
                }
              }}
            >
              <IconTrash size={17} />
            </button>
          )}
        </div>
      </header>

      {deleting && owned && album.locked && (
        <section className="album-share-panel card">
          <h3>Delete “{album.name}”?</h3>
          <p className="album-share-hint">
            Enter your PIN to delete it. The photos themselves are kept, and show in Photos again.
          </p>
          <form
            className="album-lock-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (deletePin) deleteAlbum.mutate(deletePin, { onError: () => setDeletePin('') });
            }}
          >
            <input
              type="password"
              className="input"
              placeholder={album.pinLength ? 'Your PIN' : 'Album password'}
              aria-label={album.pinLength ? 'Your PIN' : 'Album password'}
              inputMode={album.pinLength ? 'numeric' : undefined}
              autoComplete="off"
              value={deletePin}
              onChange={(event) => setDeletePin(event.target.value)}
              autoFocus
            />
            <div className="album-share-row">
              <button type="submit" className="btn btn-danger" disabled={!deletePin || deleteAlbum.isPending}>
                Delete album
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setDeleting(false)}>
                Cancel
              </button>
            </div>
          </form>
          {deleteAlbum.isError && (
            <p className="login-error" role="alert">
              {deleteAlbum.error instanceof Error ? deleteAlbum.error.message : 'Could not delete it.'}
            </p>
          )}
        </section>
      )}

      {lockPanelOpen && owned && (
        <AlbumLockPanel key={String(album.locked)} album={album} onDone={() => setLockPanelOpen(false)} />
      )}

      {sharePanelOpen && (
        <section className="album-share-panel card">
          {album.canEdit && (
            <>
              <h3>Invite by text</h3>
              {inviteLink ? (
                <>
                  <div className="album-share-link">
                    <span>{inviteLink}</span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void navigator.clipboard?.writeText(inviteLink)}
                    >
                      Copy
                    </button>
                  </div>
                  <div className="album-share-row" style={{ marginTop: 'var(--space-3)' }}>
                    <a className="btn btn-primary" href={smsHref(message)}>
                      Text it
                    </a>
                    {typeof navigator.share === 'function' && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void navigator.share({ text: message }).catch(() => {})}
                      >
                        Other ways…
                      </button>
                    )}
                  </div>
                  <p className="album-share-hint">
                    Whoever opens the link can join for 30 days, creating an account if they need one.
                  </p>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => createInvite.mutate()}
                  disabled={createInvite.isPending}
                >
                  Make an invitation link
                </button>
              )}
            </>
          )}

          {owned && (
            <>
              <h3 style={{ marginTop: 'var(--space-5)' }}>Share with someone on this server</h3>
              <form
                className="album-share-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (shareEmail.trim()) shareWithUser.mutate(shareEmail.trim());
                }}
              >
                <input
                  type="email"
                  className="input"
                  placeholder="their@email.com"
                  value={shareEmail}
                  onChange={(event) => setShareEmail(event.target.value)}
                />
                <button type="submit" className="btn btn-secondary" disabled={shareWithUser.isPending}>
                  Invite
                </button>
              </form>
            </>
          )}

          {shareError && <p className="login-error">{shareError}</p>}

          <h3 style={{ marginTop: 'var(--space-5)' }}>People in this album</h3>
          <div className="album-share-people">
            <span className="album-share-chip">
              {album.ownerName}
              {owned ? ' (you)' : ' (owner)'}
            </span>
            {album.sharedWith.map((person) => (
              <span key={person.id} className="album-share-chip">
                {person.name}
                {person.id === user?.id ? ' (you)' : ''}
                {owned && (
                  <button
                    type="button"
                    className="album-share-remove"
                    aria-label={`Take ${person.name} out of the album`}
                    onClick={() => {
                      if (window.confirm(`Take ${person.name} out of “${album.name}”?`)) removeMember.mutate(person.id);
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          {!owned && user && (
            <button
              type="button"
              className="btn btn-ghost album-leave"
              onClick={() => {
                if (window.confirm(`Leave “${album.name}”? Photos you added stay in it.`)) removeMember.mutate(user.id);
              }}
            >
              Leave album
            </button>
          )}

          {owned && !album.locked && (
            <>
          <h3 style={{ marginTop: 'var(--space-5)' }}>Public link</h3>
          {publicLink ? (
            <div className="album-share-link">
              <span>{publicLink}</span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void navigator.clipboard?.writeText(publicLink)}
              >
                Copy
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => createLink.mutate()}
              disabled={createLink.isPending}
            >
              Create a link anyone can open
            </button>
          )}
            </>
          )}
        </section>
      )}

      {shared && (
        <div className="album-views" role="tablist" aria-label="Photos or activity">
          {(['photos', 'activity'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => {
                setSelection(new Set());
                setParams(key === 'activity' ? { tab: 'activity' } : {}, { replace: true });
              }}
            >
              {key === 'photos' ? 'Photos' : 'Activity'}
            </button>
          ))}
        </div>
      )}

      {album.assetCount > 0 && view === 'photos' && (
        <div className="album-grid-tools">
          <GridSizeControl />
        </div>
      )}

      {view === 'activity' ? (
        <AlbumActivity album={album} assets={assets} self={user?.id} onOpenPhoto={openPhoto} />
      ) : (
        <PhotoGrid
          assets={assets}
          onOpen={openAt}
          selection={selection}
          onSelectionChange={setSelection}
          empty={
            <div className="album-detail-empty">
              <IconAlbums size={40} />
              <h2>This album is empty</h2>
              <p>
                {album.canEdit
                  ? 'Upload photos straight into it, or select some in your timeline and choose “Add to album”.'
                  : 'Photos people add will show here.'}
              </p>
              {album.canEdit && (
                <button type="button" className="btn btn-primary" onClick={() => pickFiles(album)}>
                  <IconPlus size={17} />
                  Add photos
                </button>
              )}
            </div>
          }
        />
      )}

      <SelectionBar
        count={selection.size}
        onClear={() => setSelection(new Set())}
        onSecure={
          // Only one's own photos can go in one's own folder.
          assets.some((asset) => selection.has(asset.id) && asset.ownerId === user?.id)
            ? () => {
                const ids = assets.filter((a) => selection.has(a.id) && a.ownerId === user?.id).map((a) => a.id);
                if (!window.confirm(moveToSecureQuestion(ids.length))) return;
                setSelection(new Set());
                api
                  .addToSecure(ids)
                  .catch((error: unknown) => window.alert(error instanceof Error ? error.message : 'Could not move them.'))
                  .finally(() => void queryClient.invalidateQueries());
              }
            : undefined
        }
        onDelete={() => {
          if (album.locked && !window.confirm('Take these out of the album? They show in Photos again.')) return;
          removeFromAlbum.mutate([...selection]);
        }}
      />

      {lightboxIndex !== null && assets[lightboxIndex] && (
        <Lightbox
          assets={assets}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          canAddToAlbum={!album.locked}
          album={shared ? { id: album.id, ownsAlbum: owned, self: user?.id } : undefined}
          startWithComments={startWithComments}
        />
      )}
    </>
  );
}

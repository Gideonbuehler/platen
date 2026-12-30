import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Asset } from '@platen/shared';
import { GridSizeControl } from '../components/GridSizeControl';
import { IconLock, IconSpinner } from '../components/Icons';
import { Lightbox } from '../components/Lightbox';
import { LockScreen } from '../components/LockScreen';
import { PhotoGrid } from '../components/PhotoGrid';
import { SelectionBar } from '../components/SelectionBar';
import { api } from '../lib/api';
import { SECURE, relock, useUnlocked } from '../lib/unlocks';
import './Albums.css';

const NONE: Asset[] = [];

/** Photos seen nowhere else, opened with the account's password. */
export function SecurePage() {
  const unlocked = useUnlocked(SECURE);
  if (!unlocked) {
    return (
      <LockScreen
        scope={SECURE}
        title="Secure folder"
        hint="Enter the password you sign in to Platen with."
        label="Your account password"
        autoComplete="current-password"
        open={api.unlockSecure}
      />
    );
  }
  return <SecurePhotos />;
}

function SecurePhotos() {
  const queryClient = useQueryClient();
  const [trashed, setTrashed] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<number | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: [SECURE, trashed],
    queryFn: () => api.securePhotos(trashed),
  });
  const assets = data?.items ?? NONE;
  const ids = [...selection];

  const run = (action: Promise<unknown>) => {
    setSelection(new Set());
    action
      .catch((reason: unknown) => window.alert(reason instanceof Error ? reason.message : 'Could not do that.'))
      .finally(() => void queryClient.invalidateQueries());
  };
  const openAt = useCallback((asset: Asset) => setViewing(assets.findIndex(({ id }) => id === asset.id)), [assets]);

  return (
    <>
      <header className="albums-header">
        <div>
          <h1>Secure folder</h1>
          <p className="albums-subtitle">
            {trashed
              ? 'Deleted from here and from locked albums. Gone for good after 30 days.'
              : 'Only here: not in Photos, albums, search or memories.'}
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => relock(SECURE)}>
          <IconLock size={17} />
          Lock now
        </button>
      </header>

      <div className="album-views" role="tablist" aria-label="Photos or deleted photos">
        {[false, true].map((deleted) => (
          <button
            key={String(deleted)}
            type="button"
            role="tab"
            aria-selected={trashed === deleted}
            onClick={() => {
              setSelection(new Set());
              setTrashed(deleted);
            }}
          >
            {deleted ? 'Deleted' : 'Photos'}
          </button>
        ))}
      </div>

      {assets.length > 0 && (
        <div className="album-grid-tools">
          <GridSizeControl />
        </div>
      )}

      {isLoading ? (
        <div className="albums-loading">
          <IconSpinner size={26} />
        </div>
      ) : (
        <PhotoGrid
          assets={assets}
          onOpen={openAt}
          selection={selection}
          onSelectionChange={setSelection}
          empty={
            <div className="album-detail-empty">
              <IconLock size={40} />
              <h2>{error ? 'Could not load it' : trashed ? 'Nothing deleted' : 'Nothing in here yet'}</h2>
              <p>
                {error instanceof Error
                  ? error.message
                  : trashed
                    ? 'Locked photos you delete wait here.'
                    : 'Select photos in Photos or an album, then choose “Secure folder”.'}
              </p>
            </div>
          }
        />
      )}

      <SelectionBar
        count={selection.size}
        variant={trashed ? 'trash' : 'default'}
        onClear={() => setSelection(new Set())}
        onMoveOut={() => run(api.removeFromSecure(ids))}
        onDelete={() => run(api.deleteAssets(ids))}
        onRestore={() => run(api.restoreAssets(ids))}
        onDeleteForever={() => {
          if (window.confirm(`Permanently delete ${ids.length} item(s)? This cannot be undone.`)) {
            run(api.deleteAssets(ids, true));
          }
        }}
      />

      {viewing !== null && assets[viewing] && (
        <Lightbox
          assets={assets}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
          canAddToAlbum={false}
          onDelete={
            trashed
              ? undefined
              : (asset) => {
                  if (viewing >= assets.length - 1) setViewing(null);
                  run(api.deleteAssets([asset.id]));
                }
          }
        />
      )}
    </>
  );
}

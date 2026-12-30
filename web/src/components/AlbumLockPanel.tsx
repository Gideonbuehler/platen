import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Album } from '@platen/shared';
import { api } from '../lib/api';
import { relock, unlock } from '../lib/unlocks';

/**
 * Its owner's choices about who sees an album: a password, and whether its
 * cover shows. With `forgotten`, over a locked album, it goes by the account's
 * password instead of the album's.
 */
export function AlbumLockPanel({
  album,
  forgotten = false,
  onDone,
}: {
  album: Album;
  forgotten?: boolean;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (action: () => Promise<unknown>, done = true) => {
    setBusy(true);
    setError(null);
    action()
      // Its photos have left, or come back to, every other page.
      .then(() => queryClient.invalidateQueries())
      .then(() => done && onDone())
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not do that.'))
      .finally(() => setBusy(false));
  };
  const accountPassword = forgotten ? account : undefined;
  const ready = !busy && (!forgotten || account !== '');

  return (
    <section className="album-share-panel card">
      <h3>{forgotten ? 'Forgot the password?' : album.locked ? 'Change the password' : 'Lock with a password'}</h3>
      <p className="album-share-hint">
        {forgotten
          ? 'Choose a new one, or take the lock off, with the password you sign in with.'
          : 'Its photos only show in here, for whoever knows the password. They leave Photos, search, People, Places and memories, and public links to them stop working.'}
      </p>
      <form
        className="album-lock-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (password !== again) return setError('The two passwords are not the same.');
          run(async () => unlock(album.id, await api.lockAlbum(album.id, password, accountPassword)));
        }}
      >
        {forgotten && (
          <input
            type="password"
            className="input"
            placeholder="Your account password"
            aria-label="Your account password"
            autoComplete="current-password"
            value={account}
            onChange={(event) => setAccount(event.target.value)}
          />
        )}
        <input
          type="password"
          className="input"
          placeholder="New album password"
          aria-label="New album password"
          autoComplete="new-password"
          minLength={4}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <input
          type="password"
          className="input"
          placeholder="The same again"
          aria-label="New album password again"
          autoComplete="new-password"
          value={again}
          onChange={(event) => setAgain(event.target.value)}
        />
        <div className="album-share-row">
          <button type="submit" className="btn btn-primary" disabled={!ready || password.length < 4}>
            {album.locked ? 'Change password' : 'Lock album'}
          </button>
          {album.locked && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!ready}
              onClick={() => {
                if (!window.confirm('Take the lock off? Its photos show in Photos and search again.')) return;
                run(async () => {
                  await api.unlockAlbumForGood(album.id, accountPassword);
                  relock(album.id);
                });
              }}
            >
              Remove lock
            </button>
          )}
        </div>
      </form>
      {album.sharedWith.length > 0 && !forgotten && (
        <p className="album-share-hint">The people in this album need the password too: tell them yourself.</p>
      )}
      {error && (
        <p className="login-error" role="alert">
          {error}
        </p>
      )}

      {!forgotten && !album.locked && (
        <label className="album-lock-cover">
          <input
            type="checkbox"
            checked={album.coverHidden}
            disabled={busy}
            onChange={(event) => {
              const coverHidden = event.target.checked;
              run(() => api.updateAlbum(album.id, { coverHidden }), false);
            }}
          />
          <span>
            Hide the cover
            <small>Shows a plain tile among your albums, without locking anything.</small>
          </span>
        </label>
      )}
    </section>
  );
}

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Album } from '@platen/shared';
import { api } from '../lib/api';
import { relock, unlock } from '../lib/unlocks';

/**
 * Its owner's choices about who sees an album: locking it with their PIN (one
 * for all the albums they lock), and whether its cover shows. With `forgotten`,
 * over a locked album, it goes by the account's password instead of the PIN.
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
  const { data: present } = useQuery({ queryKey: ['album-pin'], queryFn: api.albumPin });
  const [proof, setProof] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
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

  if (!present) return null;
  const hasPin = present.length !== null;
  // Locking with the PIN there is takes nothing more; choosing or changing one does.
  const choosing = album.locked || !hasPin;
  const byPin = hasPin && !forgotten;
  const proofLabel = byPin ? 'Your PIN now' : 'Your account password';

  const submit = () => {
    if (choosing && !/^\d{4,6}$/.test(pin)) return setError('Use a PIN of 4 to 6 digits.');
    if (choosing && pin !== again) return setError('The two PINs are not the same.');
    run(async () => {
      if (!album.locked) return unlock(album.id, await api.lockAlbum(album.id, hasPin ? undefined : pin));
      await api.changeAlbumPin(pin, byPin ? { currentPin: proof } : { accountPassword: proof });
      unlock(album.id, await api.unlockAlbum(album.id, pin));
    });
  };
  const digits = (label: string, value: string, set: (value: string) => void) => (
    <input
      type="password"
      className="input"
      placeholder={label}
      aria-label={label}
      inputMode="numeric"
      maxLength={6}
      autoComplete="new-password"
      value={value}
      onChange={(event) => set(event.target.value.replace(/\D/g, ''))}
    />
  );

  return (
    <section className="album-share-panel card">
      <h3>{forgotten ? 'Forgot the PIN?' : album.locked ? 'Change your PIN' : 'Lock this album'}</h3>
      <p className="album-share-hint">
        {forgotten
          ? 'Choose a new one, or take the lock off, with the password you sign in with. The new PIN is for all the albums you have locked.'
          : album.locked
            ? 'It changes for all the albums you have locked.'
            : `Its photos only show in here, for whoever knows your PIN. They leave Photos, search, People, Places and memories, and public links to them stop working. ${
                hasPin ? 'It opens with the same PIN as your other locked albums.' : 'One PIN opens all the albums you lock.'
              }`}
      </p>
      <form
        className="album-lock-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {album.locked && (
          <input
            type="password"
            className="input"
            placeholder={proofLabel}
            aria-label={proofLabel}
            inputMode={byPin ? 'numeric' : undefined}
            autoComplete={byPin ? 'off' : 'current-password'}
            value={proof}
            onChange={(event) => setProof(event.target.value)}
          />
        )}
        {choosing && digits('New PIN (4 to 6 digits)', pin, setPin)}
        {choosing && digits('The same again', again, setAgain)}
        <div className="album-share-row">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || (choosing && pin.length < 4) || (album.locked && !proof)}
          >
            {album.locked ? 'Change PIN' : 'Lock album'}
          </button>
          {album.locked && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || (forgotten && !proof)}
              onClick={() => {
                if (!window.confirm('Take the lock off this album? Its photos show in Photos and search again.')) return;
                run(async () => {
                  await api.unlockAlbumForGood(album.id, forgotten ? proof : undefined);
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
        <p className="album-share-hint">
          The people in this album need your PIN too: tell them yourself. It also opens any other locked album you share
          with them.
        </p>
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

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { FaceDestination } from '@platen/shared';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import { api, faceThumbnailUrl } from '../lib/api';
import { IconPlus, IconSpinner, IconUsers } from './Icons';
import './AddToAlbumDialog.css';

interface NotThemDialogProps {
  person: { id: string; name: string | null };
  assetIds: string[];
  onClose: () => void;
  onDone: () => void;
}

/** Photos that are not of this person: say who it is, or only take them out. */
export function NotThemDialog({ person, assetIds, onClose, onDone }: NotThemDialogProps) {
  const keyboard = useKeyboardInset();
  const [name, setName] = useState('');
  const { data: everyone, isLoading } = useQuery({ queryKey: ['people'], queryFn: api.people });
  const others = everyone?.filter((other) => other.id !== person.id) ?? [];

  const move = useMutation({
    mutationFn: (to: FaceDestination) => api.reassignFaces(person.id, assetIds, to),
    onSuccess: onDone,
  });

  return (
    <div
      className="dialog-backdrop"
      style={keyboard > 0 ? { paddingBottom: `calc(${keyboard}px + var(--space-3))` } : undefined}
      onClick={onClose}
    >
      <div
        className="dialog card"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Who is it?"
      >
        <header className="dialog-header">
          <h2>Not {person.name ?? 'this person'}. Who is it?</h2>
        </header>

        <form
          className="dialog-create"
          onSubmit={(event) => {
            event.preventDefault();
            const wanted = name.trim();
            if (!wanted) return;
            // Someone already here, typed instead of tapped.
            const known = others.find((other) => other.name?.toLowerCase() === wanted.toLowerCase());
            move.mutate(known ? { personId: known.id } : { name: wanted });
          }}
        >
          <input
            className="input"
            placeholder="Someone new"
            aria-label="Name of someone new"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
          />
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || move.isPending} aria-label="Move to them">
            <IconPlus size={17} />
          </button>
        </form>

        <div className="dialog-list">
          {isLoading ? (
            <div className="dialog-loading">
              <IconSpinner size={20} />
            </div>
          ) : (
            others.map((other) => (
              <button
                key={other.id}
                type="button"
                className="dialog-album"
                disabled={move.isPending}
                onClick={() => move.mutate({ personId: other.id })}
              >
                <span className="dialog-album-icon">
                  {other.coverFaceId ? (
                    <img src={faceThumbnailUrl(other.coverFaceId)} alt="" loading="lazy" />
                  ) : (
                    <IconUsers size={16} />
                  )}
                </span>
                <span className="dialog-album-name">{other.name ?? 'No name yet'}</span>
                <span className="dialog-album-count">{other.assetCount}</span>
              </button>
            ))
          )}
        </div>

        {move.isError && (
          <p className="dialog-error" role="alert">
            {move.error instanceof Error ? move.error.message : 'Could not move them.'}
          </p>
        )}

        <footer className="dialog-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-secondary" disabled={move.isPending} onClick={() => move.mutate(null)}>
            Just remove
          </button>
        </footer>
      </div>
    </div>
  );
}

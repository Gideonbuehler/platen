import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Person } from '@platen/shared';
import { api, faceThumbnailUrl } from '../lib/api';
import { IconCheck, IconSpinner } from './Icons';
import './AddToAlbumDialog.css';
import './PersonPictureDialog.css';

/** Every face found of someone, to pick their picture from: seen large first, then saved. */
export function PersonPictureDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState(person.coverFaceId);

  const { data: faces, isError } = useQuery({
    queryKey: ['person-faces', person.id],
    queryFn: () => api.personFaces(person.id),
  });

  const save = useMutation({
    mutationFn: (faceId: string) => api.updatePerson(person.id, { coverFaceId: faceId }),
    onSuccess: () => {
      // Their picture shows wherever they do.
      for (const key of ['person', 'people', 'groups', 'group', 'people-suggestions']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      onClose();
    },
  });

  // The page behind stays where it is while the faces scroll.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog card picture-dialog"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Choose a picture"
      >
        <header className="picture-preview">
          {picked && <img key={picked} src={faceThumbnailUrl(picked)} alt="" />}
          <h2>{person.name ? `Picture for ${person.name}` : 'Choose a picture'}</h2>
        </header>

        <div className="picture-scroll">
          {faces ? (
            <div className="picture-grid" role="radiogroup" aria-label="Pictures">
              {faces.map((face, index) => (
                <button
                  key={face.id}
                  type="button"
                  role="radio"
                  className="picture-choice"
                  aria-checked={face.id === picked}
                  aria-label={`Picture ${index + 1} of ${faces.length}`}
                  onClick={() => setPicked(face.id)}
                >
                  <img src={faceThumbnailUrl(face.id)} alt="" loading="lazy" />
                  {face.id === picked && (
                    <span className="picture-check">
                      <IconCheck size={13} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div className="dialog-loading">{isError ? 'Could not load the pictures.' : <IconSpinner size={20} />}</div>
          )}
        </div>

        {save.isError && (
          <p className="dialog-error" role="alert">
            {save.error instanceof Error ? save.error.message : 'Could not change the picture.'}
          </p>
        )}
        <footer className="picture-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!picked || picked === person.coverFaceId || save.isPending}
            onClick={() => picked && save.mutate(picked)}
          >
            {save.isPending ? <IconSpinner size={17} /> : 'Save'}
          </button>
        </footer>
      </div>
    </div>
  );
}

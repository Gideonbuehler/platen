import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Asset } from '@platen/shared';
import { IconCheck, IconChevronLeft, IconSpinner, IconUsers } from '../components/Icons';
import { Lightbox } from '../components/Lightbox';
import { PhotoGrid } from '../components/PhotoGrid';
import { api, faceThumbnailUrl } from '../lib/api';
import './People.css';

/**
 * A group of people: its photos, its people across the top, and ways to
 * rename it, choose who is in it, show only photos with all of them, or
 * delete it.
 */
export function GroupDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());

  const { data: group, isLoading } = useQuery({ queryKey: ['group', id], queryFn: () => api.group(id) });
  const { data: page } = useQuery({ queryKey: ['group-assets', id], queryFn: () => api.groupAssets(id) });
  const { data: people } = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: choosing });
  const assets: Asset[] = page?.items ?? [];

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['group', id] });
    void queryClient.invalidateQueries({ queryKey: ['group-assets', id] });
    void queryClient.invalidateQueries({ queryKey: ['groups'] });
  };

  const update = useMutation({
    mutationFn: (body: { name?: string; personIds?: string[]; matchAll?: boolean }) => api.updateGroup(id, body),
    onSuccess: () => {
      setEditingName(false);
      setChoosing(false);
      refresh();
    },
  });

  const remove = useMutation({
    mutationFn: () => api.deleteGroup(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      navigate('/people');
    },
  });

  if (isLoading || !group) {
    return (
      <div className="people-loading">
        <IconSpinner size={26} />
      </div>
    );
  }

  const toggle = (personId: string) => {
    const next = new Set(chosen);
    if (next.has(personId)) next.delete(personId);
    else next.add(personId);
    setChosen(next);
  };

  return (
    <>
      <Link to="/people" className="album-back">
        <IconChevronLeft size={16} />
        People
      </Link>

      <header className="person-detail-header">
        <div className="group-detail-faces">
          {group.people.slice(0, 4).map((person) => (
            <Link key={person.id} to={`/people/${person.id}`} className="group-detail-face" title={person.name ?? 'Unnamed'}>
              {person.coverFaceId ? (
                <img src={faceThumbnailUrl(person.coverFaceId)} alt={person.name ?? ''} />
              ) : (
                <IconUsers size={18} />
              )}
            </Link>
          ))}
        </div>

        <div className="person-detail-meta">
          {editingName ? (
            <form
              className="person-name-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) update.mutate({ name: name.trim() });
              }}
            >
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Group name"
                maxLength={200}
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-icon" aria-label="Save name">
                <IconCheck size={17} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="person-detail-name"
              onClick={() => {
                setName(group.name);
                setEditingName(true);
              }}
            >
              {group.name}
            </button>
          )}

          <p className="people-subtitle">
            {group.people.map((person) => person.name ?? 'Unnamed').join(', ')} · {group.assetCount}{' '}
            {group.assetCount === 1 ? 'photo' : 'photos'}
          </p>
          <label className="people-group-together">
            <input
              type="checkbox"
              checked={group.matchAll}
              onChange={(event) => update.mutate({ matchAll: event.target.checked })}
            />
            Only photos with all of them together
          </label>
        </div>

        <div className="people-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setChosen(new Set(group.people.map((person) => person.id)));
              setChoosing((v) => !v);
            }}
          >
            {choosing ? 'Cancel' : 'Choose people'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (window.confirm(`Delete “${group.name}”? The people and their photos stay.`)) remove.mutate();
            }}
          >
            Delete group
          </button>
        </div>
      </header>

      {choosing && (
        <>
          <div className="people-merge-bar">
            <span>{chosen.size === 0 ? 'Pick who is in it.' : `${chosen.size} chosen`}</span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={chosen.size === 0 || update.isPending}
              onClick={() => update.mutate({ personIds: [...chosen] })}
            >
              Save
            </button>
          </div>
          <div className="people-grid">
            {people?.map((person) => (
              <button key={person.id} type="button" className="person-card" onClick={() => toggle(person.id)}>
                <div className={`person-avatar${chosen.has(person.id) ? ' is-selected' : ''}`}>
                  {person.coverFaceId ? (
                    <img src={faceThumbnailUrl(person.coverFaceId)} alt="" loading="lazy" />
                  ) : (
                    <div className="person-avatar-empty">
                      <IconUsers size={22} />
                    </div>
                  )}
                  {chosen.has(person.id) && (
                    <span className="person-check">
                      <IconCheck size={14} />
                    </span>
                  )}
                </div>
                <span className="person-name">{person.name ?? 'Unnamed'}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {!choosing && (
        <PhotoGrid
          assets={assets}
          onOpen={(asset) => setLightboxIndex(assets.findIndex((a) => a.id === asset.id))}
          selection={selection}
          onSelectionChange={setSelection}
          empty={
            <div className="people-empty">
              <IconUsers size={38} />
              <h2>No photos</h2>
              <p>
                {group.matchAll
                  ? 'None have everyone in together yet.'
                  : 'Photos show up here as faces are found.'}
              </p>
            </div>
          }
        />
      )}

      {lightboxIndex !== null && assets[lightboxIndex] && (
        <Lightbox
          assets={assets}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}

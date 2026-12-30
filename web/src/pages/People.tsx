import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconChevronRight, IconSpinner, IconUsers } from '../components/Icons';
import { api, assetThumbnailUrl, faceThumbnailUrl } from '../lib/api';
import './People.css';
import { MergeSuggestions } from '../components/MergeSuggestions';

/** How long Undo stays up after hiding someone. */
const UNDO_MS = 8_000;

export function PeoplePage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [merging, setMerging] = useState(false);
  // Choosing people for a new group: the same picking as merging.
  const [grouping, setGrouping] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [together, setTogether] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const picking = merging || grouping;

  const { data: status } = useQuery({
    queryKey: ['face-status'],
    queryFn: api.faceStatus,
    // Follow along while a first scan works through the library.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 5_000;
      return data.state === 'loading' || data.pending > 0 ? 5_000 : false;
    },
  });

  const { data: people, isLoading } = useQuery({ queryKey: ['people'], queryFn: api.people });
  const { data: hidden } = useQuery({ queryKey: ['people', 'hidden'], queryFn: api.hiddenPeople });
  const [hiddenOpen, setHiddenOpen] = useState(false);

  // Just hidden on their own page, which leads here.
  const { state } = useLocation() as { state: { hid?: { id: string; name: string | null } } | null };
  const [undo, setUndo] = useState(state?.hid ?? null);
  useEffect(() => {
    // Said once: not again on a reload, or on the way back here.
    if (state?.hid) navigate('.', { replace: true, state: null });
  }, [state, navigate]);
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const unhide = useMutation({
    mutationFn: (id: string) => api.updatePerson(id, { isHidden: false }),
    onSuccess: (person) => {
      setUndo(null);
      for (const key of [['people'], ['people-suggestions'], ['person', person.id]]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onError: (error: unknown) => window.alert(error instanceof Error ? error.message : 'That did not work.'),
  });

  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: api.groups });

  const createGroup = useMutation({
    mutationFn: () => api.createGroup({ name: groupName.trim(), personIds: [...selected], matchAll: together }),
    onSuccess: (group) => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      setGrouping(false);
      setSelected(new Set());
      setGroupName('');
      setTogether(false);
      navigate(`/groups/${group.id}`);
    },
  });

  const rescan = useMutation({
    mutationFn: () => api.rescanFaces(false),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['face-status'] }),
  });

  const merge = useMutation({
    mutationFn: ({ target, sources }: { target: string; sources: string[] }) =>
      api.mergePeople(target, sources),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setSelected(new Set());
      setMerging(false);
    },
  });

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  if (isLoading) {
    return (
      <div className="people-loading">
        <IconSpinner size={26} />
      </div>
    );
  }

  if (status && !status.enabled) {
    return (
      <>
        <header className="people-header">
          <h1>People</h1>
        </header>
        <div className="people-empty">
          <IconUsers size={40} />
          <h2>Face grouping is turned off</h2>
          <p>
            Set <code>ENABLE_FACES=true</code> on the server to group photos by who is in them.
            It downloads about 190 MB of models and adds a little CPU work per photo.
          </p>
        </div>
      </>
    );
  }

  const scanning = status && (status.state === 'loading' || status.pending > 0);

  return (
    <>
      <header className="people-header">
        <div>
          <h1>People</h1>
          {people && people.length > 0 && (
            <p className="people-subtitle">
              {people.length} {people.length === 1 ? 'person' : 'people'} found
            </p>
          )}
        </div>

        <div className="people-actions">
          {people && people.length > 0 && !merging && (
            <button
              type="button"
              className={`btn ${grouping ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setGrouping((v) => !v);
                setSelected(new Set());
              }}
            >
              {grouping ? 'Cancel' : 'New group'}
            </button>
          )}
          {people && people.length > 1 && !grouping && (
            <button
              type="button"
              className={`btn ${merging ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setMerging((v) => !v);
                setSelected(new Set());
              }}
            >
              {merging ? 'Cancel' : 'Merge people'}
            </button>
          )}
        </div>
      </header>

      {scanning && status && (
        <div className="people-scanning">
          <IconSpinner size={15} />
          <span>
            {status.state === 'loading'
              ? 'Loading face models…'
              : `Scanning photos for faces — ${status.scanned.toLocaleString()} of ${status.total.toLocaleString()} done`}
          </span>
        </div>
      )}

      {!picking && <MergeSuggestions />}

      {grouping && (
        <div className="people-merge-bar people-group-bar">
          <input
            className="input people-group-name"
            placeholder="Group name, like Family"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            autoFocus
          />
          <label className="people-group-together">
            <input type="checkbox" checked={together} onChange={(event) => setTogether(event.target.checked)} />
            Only photos with all of them
          </label>
          <span>{selected.size === 0 ? 'Pick who is in it.' : `${selected.size} chosen`}</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={selected.size === 0 || groupName.trim().length === 0 || createGroup.isPending}
            onClick={() => createGroup.mutate()}
          >
            Create group
          </button>
        </div>
      )}

      {!picking && groups && groups.length > 0 && (
        <section className="people-groups">
          <h2>Groups</h2>
          <div className="people-groups-row">
            {groups.map((group) => (
              <Link key={group.id} to={`/groups/${group.id}`} className="group-card">
                <div className="group-cover">
                  {group.coverAssetId ? (
                    <img src={assetThumbnailUrl(group.coverAssetId)} alt="" loading="lazy" />
                  ) : (
                    <IconUsers size={24} />
                  )}
                </div>
                <span className="person-name">{group.name}</span>
                <span className="person-count">
                  {group.assetCount} {group.assetCount === 1 ? 'photo' : 'photos'}
                </span>
              </Link>
            ))}
          </div>
          <h2>Everyone</h2>
        </section>
      )}

      {merging && (
        <div className="people-merge-bar">
          <span>
            {selected.size === 0
              ? 'Pick the people who are the same person.'
              : `${selected.size} selected — the first one keeps its name.`}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={selected.size < 2 || merge.isPending}
            onClick={() => {
              const [target, ...sources] = [...selected];
              if (target && sources.length > 0) merge.mutate({ target, sources });
            }}
          >
            Merge {selected.size > 1 ? selected.size : ''}
          </button>
        </div>
      )}

      {people && people.length === 0 ? (
        <div className="people-empty">
          <IconUsers size={40} />
          <h2>No people yet</h2>
          <p>
            {status && status.pending > 0
              ? 'Still scanning your library. People appear as faces are found and grouped.'
              : 'Nobody has been recognised in enough photos yet. A face needs to turn up more than once before it becomes a person.'}
          </p>
          {status && status.pending === 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => rescan.mutate()}
              disabled={rescan.isPending}
            >
              Scan for faces
            </button>
          )}
        </div>
      ) : (
        <div className="people-grid">
          {people?.map((person) => {
            const isSelected = selected.has(person.id);
            const content = (
              <>
                <div className={`person-avatar${isSelected ? ' is-selected' : ''}`}>
                  {person.coverFaceId ? (
                    <img src={faceThumbnailUrl(person.coverFaceId)} alt="" loading="lazy" />
                  ) : (
                    <div className="person-avatar-empty">
                      <IconUsers size={22} />
                    </div>
                  )}
                  {picking && isSelected && (
                    <span className="person-check">
                      <IconCheck size={14} />
                    </span>
                  )}
                </div>
                <span className="person-name">{person.name ?? 'Unnamed'}</span>
                <span className="person-count">
                  {person.assetCount} {person.assetCount === 1 ? 'photo' : 'photos'}
                </span>
              </>
            );

            return picking ? (
              <button
                key={person.id}
                type="button"
                className="person-card"
                onClick={() => toggle(person.id)}
              >
                {content}
              </button>
            ) : (
              <Link key={person.id} to={`/people/${person.id}`} className="person-card">
                {content}
              </Link>
            );
          })}
        </div>
      )}

      {!picking && hidden && hidden.length > 0 && (
        <section className="people-hidden">
          <h2>
            <button type="button" aria-expanded={hiddenOpen} onClick={() => setHiddenOpen((shown) => !shown)}>
              Hidden
              <span>{hidden.length}</span>
              <IconChevronRight size={16} />
            </button>
          </h2>
          {hiddenOpen && (
            <div className="people-grid">
              {hidden.map((person) => (
                <div key={person.id} className="person-hidden">
                  <Link to={`/people/${person.id}`} className="person-card">
                    <div className="person-avatar">
                      {person.coverFaceId ? (
                        <img src={faceThumbnailUrl(person.coverFaceId)} alt="" loading="lazy" />
                      ) : (
                        <div className="person-avatar-empty">
                          <IconUsers size={22} />
                        </div>
                      )}
                    </div>
                    <span className="person-name">{person.name ?? 'Unnamed'}</span>
                  </Link>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label={`Unhide ${person.name ?? 'this person'}`}
                    disabled={unhide.isPending}
                    onClick={() => unhide.mutate(person.id)}
                  >
                    Unhide
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {undo && (
        <div className="people-undo" role="status">
          <span>{undo.name ?? 'This person'} is hidden</span>
          <button type="button" disabled={unhide.isPending} onClick={() => unhide.mutate(undo.id)}>
            Undo
          </button>
        </div>
      )}
    </>
  );
}

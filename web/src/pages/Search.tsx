import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Asset } from '@platen/shared';
import { IconSearch, IconSpinner, IconUsers } from '../components/Icons';
import { Lightbox } from '../components/Lightbox';
import { PhotoGrid } from '../components/PhotoGrid';
import { api, faceThumbnailUrl } from '../lib/api';
import './Search.css';

/** Example prompts, to teach what semantic search can actually do. */
const SUGGESTIONS = [
  'sunset over water',
  'snow covered mountains',
  'birthday cake and candles',
  'dog on a beach',
  'city street at night',
  'plate of food',
];

export function SearchPage() {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());

  const { data: status } = useQuery({ queryKey: ['search-status'], queryFn: api.searchStatus });

  // People and groups are found by name, in the page: there are few enough of them.
  const { data: people } = useQuery({ queryKey: ['people'], queryFn: api.people });
  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: api.groups });
  const typed = input.trim().toLowerCase();
  const peopleFound = useMemo(
    () => (typed && people ? people.filter((person) => person.name?.toLowerCase().includes(typed)) : []),
    [people, typed],
  );
  const groupsFound = useMemo(
    () =>
      typed && groups
        ? groups.filter(
            (group) =>
              group.name.toLowerCase().includes(typed) ||
              group.people.some((person) => person.name?.toLowerCase().includes(typed)),
          )
        : [],
    [groups, typed],
  );

  // Debounce so a fast typist does not queue a CLIP text encode per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 350);
    return () => clearTimeout(timer);
  }, [input]);

  const semantic = status?.enabled ?? false;

  const { data: results, isFetching, error } = useQuery({
    queryKey: ['search', query, semantic],
    queryFn: async () => {
      if (semantic) {
        const hits = await api.search(query);
        return hits.map((hit) => hit.asset);
      }
      return api.searchMetadata(query);
    },
    enabled: query.length > 0,
  });

  const assets = useMemo(() => results ?? [], [results]);

  const openAt = useCallback(
    (asset: Asset) => setLightboxIndex(assets.findIndex((a) => a.id === asset.id)),
    [assets],
  );

  const indexProgress =
    status && status.total > 0 ? Math.round((status.indexed / status.total) * 100) : 100;

  return (
    <>
      <header className="search-header">
        <h1>Search</h1>

        <div className="search-field">
          <IconSearch size={18} />
          <input
            className="search-input"
            placeholder={
              semantic ? 'Describe a photo — “red umbrella in the rain”' : 'Filename, camera, place…'
            }
            value={input}
            onChange={(event) => setInput(event.target.value)}
            autoFocus
          />
          {isFetching && <IconSpinner size={17} />}
        </div>

        {semantic && status && status.indexed < status.total && (
          <p className="search-indexing">
            Indexing your library for search — {indexProgress}% done (
            {status.indexed.toLocaleString()} of {status.total.toLocaleString()}). Results improve as
            it finishes.
          </p>
        )}

        {!semantic && (
          <p className="search-indexing">
            Semantic search is off, so this searches filenames and camera details only. Enable it by
            setting <code>ENABLE_ML=true</code> on the server.
          </p>
        )}
      </header>

      {query.length === 0 ? (
        <div className="search-suggestions">
          <p>Try searching for…</p>
          <div className="search-chips">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="search-chip"
                onClick={() => setInput(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {(peopleFound.length > 0 || groupsFound.length > 0) && (
            <div className="search-people">
              {peopleFound.map((person) => (
                <Link key={person.id} to={`/people/${person.id}`} className="search-person">
                  <span className="search-person-face">
                    {person.coverFaceId ? <img src={faceThumbnailUrl(person.coverFaceId)} alt="" /> : <IconUsers size={18} />}
                  </span>
                  {person.name}
                </Link>
              ))}
              {groupsFound.map((group) => (
                <Link key={group.id} to={`/groups/${group.id}`} className="search-person search-group">
                  <span className="search-person-face">
                    <IconUsers size={18} />
                  </span>
                  {group.name}
                </Link>
              ))}
            </div>
          )}

          {assets.length > 0 && (
            <p className="search-count">
              {assets.length} {assets.length === 1 ? 'result' : 'results'}
            </p>
          )}

          {error && (
            <div className="search-error" role="alert">
              {error instanceof Error ? error.message : 'Search failed.'}
            </div>
          )}

          <PhotoGrid
            assets={assets}
            onOpen={openAt}
            selection={selection}
            onSelectionChange={setSelection}
            empty={
              peopleFound.length > 0 || groupsFound.length > 0 ? null : isFetching ? (
                <IconSpinner size={26} />
              ) : error ? (
                <div className="search-empty">
                  <IconSearch size={38} />
                  <h2>Search unavailable</h2>
                  <p>{error instanceof Error ? error.message : 'Something went wrong.'}</p>
                </div>
              ) : (
                <div className="search-empty">
                  <IconSearch size={38} />
                  <h2>No matches</h2>
                  <p>
                    {semantic
                      ? 'Try describing the scene differently — colours, objects, or the place.'
                      : 'Try part of a filename, or a camera model.'}
                  </p>
                </div>
              )
            }
          />
        </>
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

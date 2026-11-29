import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Person, PersonMergeSuggestion } from '@platen/shared';
import { api, faceThumbnailUrl } from '../lib/api';
import { IconUsers } from './Icons';

/**
 * "Same person?" cards: groups the face grouping kept apart that look alike.
 * Merge folds the second into the first (the named one, else the larger);
 * "Not the same" is remembered so the pair is not suggested again.
 */

const SHOWN = 3;

function Face({ person }: { person: Person }) {
  return (
    <div className="merge-face">
      <div className="person-avatar">
        {person.coverFaceId ? (
          <img src={faceThumbnailUrl(person.coverFaceId)} alt="" loading="lazy" />
        ) : (
          <div className="person-avatar-empty">
            <IconUsers size={24} />
          </div>
        )}
      </div>
      <span className="merge-face-name">{person.name ?? 'Unnamed'}</span>
      <span className="merge-face-count">
        {person.assetCount.toLocaleString()} {person.assetCount === 1 ? 'photo' : 'photos'}
      </span>
    </div>
  );
}

export function MergeSuggestions() {
  const queryClient = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const { data: suggestions } = useQuery({
    queryKey: ['people-suggestions'],
    queryFn: api.personSuggestions,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['people-suggestions'] });
    void queryClient.invalidateQueries({ queryKey: ['people'] });
  };

  const merge = useMutation({
    mutationFn: (s: PersonMergeSuggestion) => api.mergePeople(s.keep.id, [s.merge.id]),
    onSuccess: refresh,
  });
  const dismiss = useMutation({
    mutationFn: (s: PersonMergeSuggestion) => api.dismissPersonSuggestion(s.keep.id, s.merge.id),
    onSuccess: refresh,
  });

  if (!suggestions || suggestions.length === 0) return null;
  const visible = showAll ? suggestions : suggestions.slice(0, SHOWN);
  const busy = merge.isPending || dismiss.isPending;

  return (
    <section className="merge-suggestions" aria-label="Suggested merges">
      <div className="merge-suggestions-head">
        <h2>Same person?</h2>
        <span className="merge-suggestions-count">
          {suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'}
        </span>
      </div>

      <ul>
        {visible.map((s) => (
          <li key={`${s.keep.id}-${s.merge.id}`} className="merge-card card">
            <div className="merge-pair">
              <Face person={s.keep} />
              <span className="merge-plus" aria-hidden="true">
                +
              </span>
              <Face person={s.merge} />
            </div>
            <div className="merge-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => merge.mutate(s)}>
                Merge
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => dismiss.mutate(s)}>
                Not the same
              </button>
            </div>
          </li>
        ))}
      </ul>

      {suggestions.length > SHOWN && (
        <button type="button" className="btn btn-ghost merge-more" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : `Show all ${suggestions.length}`}
        </button>
      )}
    </section>
  );
}

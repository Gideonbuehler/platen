import { useEffect } from 'react';
import { useUploads } from '../hooks/useUploads';
import { IconSpinner } from './Icons';

/** Rows shown before the rest become a count: the list can be thousands long. */
const MAX_LISTED = 100;

const PHASES = {
  checking: 'Checking',
  uploading: 'Uploading',
  retrying: 'Connection trouble, trying again:',
} as const;

/** The corner panel that follows an upload. */
export function UploadPanel() {
  const { summary, notices, retryFailed, dismiss } = useUploads();
  const { total, uploaded, duplicates, failed, unfiled, album, current, active } = summary;
  const finished = uploaded + duplicates + failed.length;
  const needsReading = failed.length > 0 || unfiled.length > 0 || notices.length > 0;

  // Leaves by itself after a clean run. With something to read it waits for
  // Dismiss: an overnight import's failures must still be there in the morning.
  useEffect(() => {
    if (total === 0 || active || needsReading) return;
    const timer = setTimeout(dismiss, 4_000);
    return () => clearTimeout(timer);
  }, [total, active, needsReading, dismiss]);

  if (total === 0 && notices.length === 0) return null;

  const counts = [
    `${uploaded.toLocaleString()} uploaded`,
    duplicates > 0 && `${duplicates.toLocaleString()} already in your library`,
    failed.length > 0 && `${failed.length.toLocaleString()} failed`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="shell-uploads card">
      <div className="shell-uploads-header">
        {active && <IconSpinner size={15} />}
        <span>
          {active ? `${finished.toLocaleString()} of ${total.toLocaleString()} done` : counts}
        </span>
        {!active && (
          <button type="button" className="shell-uploads-close" onClick={dismiss}>
            Dismiss
          </button>
        )}
      </div>

      {album && (
        <p className="shell-uploads-note">
          {active ? 'Going to' : 'In'} <strong>{album.name}</strong>
        </p>
      )}

      {active && current && (
        <div className="shell-uploads-current">
          <span className="shell-uploads-name">
            {PHASES[current.phase]} {current.name}
          </span>
          <div className="shell-uploads-bar">
            <div style={{ width: `${Math.round(current.progress * 100)}%` }} />
          </div>
        </div>
      )}

      {active && finished > 0 && <p className="shell-uploads-note">{counts}</p>}

      {notices.map((notice) => (
        <p key={notice} className="shell-uploads-note">
          {notice}
        </p>
      ))}

      {failed.length > 0 && (
        <>
          <ul className="shell-uploads-errors">
            {failed.slice(0, MAX_LISTED).map((item) => (
              <li key={item.id}>
                <strong>{item.file.name}</strong>: {item.error}
              </li>
            ))}
            {failed.length > MAX_LISTED && (
              <li>and {(failed.length - MAX_LISTED).toLocaleString()} more</li>
            )}
          </ul>
        </>
      )}

      {unfiled.map(({ album: missed, count, error }) => (
        <p key={missed.id} className="shell-uploads-note is-error">
          {count.toLocaleString()} {count === 1 ? 'photo is' : 'photos are'} in your library but could not be added to{' '}
          {missed.name}: {error}
        </p>
      ))}

      {!active && (failed.length > 0 || unfiled.length > 0) && (
        <button type="button" className="btn btn-secondary shell-uploads-retry" onClick={retryFailed}>
          Try again
        </button>
      )}
    </div>
  );
}

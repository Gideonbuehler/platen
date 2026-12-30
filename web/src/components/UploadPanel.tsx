import { useEffect } from 'react';
import { useUploads } from '../hooks/useUploads';
import { useOtherUploads, type OtherUpload } from '../hooks/useOtherUploads';
import { IconClose, IconSpinner } from './Icons';

/** Rows shown before the rest become a count: the list can be thousands long. */
const MAX_LISTED = 100;

const PHASES = {
  checking: 'Checking',
  uploading: 'Uploading',
  retrying: 'Connection trouble, trying again:',
  waiting: 'No connection. This carries on when it is back:',
} as const;

/** The corner panel: this page's upload, and those of the person's other devices. */
export function UploadPanel() {
  const { summary, notices } = useUploads();
  const { others, dismiss } = useOtherUploads(summary);
  const own = summary.total > 0 || notices.length > 0;
  if (!own && others.length === 0) return null;
  return (
    <div className="shell-uploads card">
      {own && <OwnUpload />}
      {others.map((upload) => (
        <Elsewhere key={upload.deviceId} upload={upload} onDismiss={() => dismiss(upload)} />
      ))}
    </div>
  );
}

function Elsewhere({ upload, onDismiss }: { upload: OtherUpload; onDismiss: () => void }) {
  const { deviceName, state, total, done, failed, current, album, own } = upload;
  const { pickFiles } = useUploads();
  const running = state === 'uploading' || state === 'waiting';
  const part = total > 0 ? Math.min(1, (done + failed + (current?.progress ?? 0)) / total) : 0;
  const amount = `${done.toLocaleString()} of ${total.toLocaleString()}`;

  const detail = {
    uploading: `${amount}${album ? ` into ${album}` : ''}${current ? ` · ${current.name}` : ''}`,
    waiting: `${amount} · waiting for its connection`,
    stopped: own
      ? album
        ? `Stopped at ${amount}. Open ${album} and add the same photos again: it carries on from there.`
        : `Stopped at ${amount}. Choose the same photos again and it carries on from there.`
      : `Stopped at ${amount}. Open Platen there to carry on.`,
    done: `${done.toLocaleString()} ${done === 1 ? 'photo' : 'photos'} uploaded`,
  }[state];

  return (
    <div className="shell-elsewhere">
      <div className="shell-uploads-header">
        {running && <IconSpinner size={14} />}
        <span className="shell-uploads-device">{own ? 'Your last upload' : deviceName}</span>
        <button type="button" className="shell-uploads-close" onClick={onDismiss} aria-label={`Hide ${deviceName}`}>
          <IconClose size={15} />
        </button>
      </div>
      <p className={`shell-uploads-note${running ? ' is-one-line' : ''}`}>
        {detail}
        {failed > 0 && `, ${failed.toLocaleString()} failed`}
      </p>
      {running && (
        <div className="shell-uploads-bar" role="progressbar" aria-valuenow={Math.round(part * 100)} aria-label={deviceName}>
          <div style={{ width: `${part * 100}%` }} />
        </div>
      )}
      {own && !album && (
        <button type="button" className="btn btn-secondary shell-uploads-retry" onClick={() => pickFiles()}>
          Choose photos
        </button>
      )}
    </div>
  );
}

function OwnUpload() {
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

  const counts = [
    `${uploaded.toLocaleString()} uploaded`,
    duplicates > 0 && `${duplicates.toLocaleString()} already in your library`,
    failed.length > 0 && `${failed.length.toLocaleString()} failed`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div>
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

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NewBackupKey } from '@platen/shared';
import { api } from '../lib/api';
import { IconSpinner } from './Icons';

/** Something to paste into the shortcut. */
function Copy({ text, label, onError }: { text: string; label: string; onError: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="settings-copy">
      <code>{text}</code>
      <button
        type="button"
        className="btn btn-secondary"
        aria-label={`Copy ${label}`}
        onClick={() => {
          // Only there on https pages; the text can still be selected.
          const done = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
          done.then(
            () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2000);
            },
            () => onError('Could not copy. Press and hold the text to copy it.'),
          );
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** A key, and the steps, for a shortcut that sends an iPhone's new photos here. */
export function PhoneBackupSettings({ onError }: { onError: (text: string) => void }) {
  const queryClient = useQueryClient();
  const [settingUp, setSettingUp] = useState(false);
  const [name, setName] = useState('iPhone');
  const [password, setPassword] = useState('');
  const [made, setMade] = useState<NewBackupKey | null>(null);

  const { data: keys } = useQuery({
    queryKey: ['backup-keys'],
    queryFn: api.backupKeys,
    // While setting up, to see the first photo arrive.
    refetchInterval: made ? 4_000 : false,
  });
  const fail = (error: unknown) => onError(error instanceof Error ? error.message : 'That did not work.');

  const create = useMutation({
    mutationFn: () => api.createBackupKey({ name: name.trim(), password }),
    onSuccess: (key) => {
      setMade(key);
      setPassword('');
      setSettingUp(false);
      void queryClient.invalidateQueries({ queryKey: ['backup-keys'] });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteBackupKey(id),
    onSuccess: (_, id) => {
      if (made?.id === id) setMade(null);
      void queryClient.invalidateQueries({ queryKey: ['backup-keys'] });
    },
    onError: fail,
  });

  const working = made && keys?.find((key) => key.id === made.id)?.lastUsedAt;

  return (
    <section className="settings-section card">
      <h2>iPhone backup</h2>
      <p className="settings-hint">
        A shortcut in Apple’s Shortcuts app can send your newest photos here by itself. Setting it up takes about five
        minutes.
      </p>

      {keys && keys.length > 0 && (
        <ul className="settings-users">
          {keys.map((key) => (
            <li key={key.id}>
              <div>
                <span className="settings-user-name">{key.name}</span>
                <span className="settings-user-usage">
                  {key.lastUsedAt
                    ? `Last used ${new Date(key.lastUsedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${key.received.toLocaleString()} added`
                    : 'Not used yet'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                aria-label={`Remove ${key.name}`}
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Remove ${key.name}? Its shortcut stops backing up. Photos already here stay.`)) {
                    remove.mutate(key.id);
                  }
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {made ? (
        <>
          <ol className="settings-steps">
            <li>
              On the iPhone, open <b>Shortcuts</b>, tap <b>+</b>, and add the action <b>Find Photos</b>. Tap{' '}
              <b>Add Filter</b> and make it: <b>Date Taken</b> is in the last <b>3 days</b>.
            </li>
            <li>
              Add <b>Repeat with Each</b>. It should say <b>Photos</b>. If not, tap the word that is there and choose the
              result of <b>Find Photos</b>.
            </li>
            <li>
              Add <b>Get Contents of URL</b> and drag it between Repeat and End Repeat. Paste this as the URL:
              <Copy text={`${window.location.origin}/api/phone-backup`} label="the address" onError={onError} />
            </li>
            <li>
              Tap the arrow next to the URL. Set <b>Method</b> to <b>POST</b>. Under <b>Headers</b>, add one with the key{' '}
              <b>Authorization</b> and this as its text:
              <Copy text={`Bearer ${made.key}`} label="the key" onError={onError} />
              Use the Copy button. The text is <b>Bearer</b>, one space and the key, all on one line.
            </li>
            <li>
              Set <b>Request Body</b> to <b>Form</b>. Add a field of type <b>File</b>, with the key <b>file</b>. Tap its
              value and pick <b>Repeat Item</b> from the variables; typing the words does not work.
            </li>
            <li>
              Tap play to try it, and choose <b>Always Allow</b> when asked. If it refuses to send many photos, turn on{' '}
              <b>Allow Sharing Large Amounts of Data</b> in the iPhone’s Settings, under Apps, Shortcuts, Advanced. Before iOS
              18, Shortcuts is in the main list.
            </li>
            <li>
              In the <b>Automation</b> tab, add one for when the <b>Charger</b> is connected, or a <b>Time of Day</b>.
              For the charger, tick only <b>Is Connected</b>. Choose <b>Run Immediately</b> and your shortcut.
            </li>
          </ol>
          <p className={`settings-message ${working ? 'is-ok' : ''}`} role="status">
            {working ? 'It works: Platen has received from this iPhone.' : 'Waiting for the first photo…'}
          </p>
          <p className="settings-hint">
            The key is only shown now. It can add photos and nothing else. Changing your password removes it.
            {window.location.protocol === 'http:' && ' This page is not on https, so use this address at home only.'}
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </>
      ) : settingUp ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div className="settings-grid">
            <label className="settings-field">
              <span className="label">Name</span>
              <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required />
            </label>
            <label className="settings-field">
              <span className="label">Your password</span>
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
          </div>
          <div className="settings-actions">
            <button type="submit" className="btn btn-primary" disabled={create.isPending}>
              {create.isPending ? <IconSpinner size={17} /> : 'Continue'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setSettingUp(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn btn-secondary" onClick={() => setSettingUp(true)}>
          {keys && keys.length > 0 ? 'Set up another iPhone' : 'Set up'}
        </button>
      )}
    </section>
  );
}

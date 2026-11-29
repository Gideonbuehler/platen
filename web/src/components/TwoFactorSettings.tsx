import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TwoFactorSetup } from '@platen/shared';
import { useAuth } from '../hooks/useAuth';
import { api } from '../lib/api';

/**
 * Two-step sign-in: turn it on with an authenticator app, see how many
 * recovery codes are left, or turn it off.
 *
 * Setup is three steps — confirm your password, scan the QR code, type the
 * code it shows — and ends by showing ten recovery codes, once.
 */
export function TwoFactorSettings({ onMessage }: { onMessage: (kind: 'ok' | 'error', text: string) => void }) {
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const { data: status } = useQuery({ queryKey: ['two-factor'], queryFn: api.twoFactorStatus });

  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [turningOff, setTurningOff] = useState(false);

  const fail = (error: unknown) =>
    onMessage('error', error instanceof Error ? error.message : 'Something went wrong.');

  const reset = () => {
    setPassword('');
    setCode('');
    setSetup(null);
    setTurningOff(false);
  };

  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ['two-factor'] });
    await refreshUser();
  };

  const begin = useMutation({
    mutationFn: () => api.twoFactorSetup(password),
    onSuccess: (result) => {
      setSetup(result);
      setPassword('');
    },
    onError: fail,
  });

  const enable = useMutation({
    mutationFn: () => api.twoFactorEnable(code),
    onSuccess: async (result) => {
      setRecoveryCodes(result.recoveryCodes);
      reset();
      await done();
      onMessage('ok', 'Two-step sign-in is on.');
    },
    onError: fail,
  });

  const disable = useMutation({
    mutationFn: () => api.twoFactorDisable(password, code),
    onSuccess: async () => {
      reset();
      setRecoveryCodes(null);
      await done();
      onMessage('ok', 'Two-step sign-in is off.');
    },
    onError: fail,
  });

  const downloadCodes = () => {
    if (!recoveryCodes) return;
    const text = `Platen recovery codes\nEach works once, in place of an authenticator code.\n\n${recoveryCodes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'platen-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="settings-section card">
      <h2>Two-step sign-in</h2>
      <p className="settings-hint">
        After your password, Platen also asks for a code from an authenticator app on your phone
        (Google Authenticator, 1Password, Authy and the like), so a stolen password alone is not
        enough. Worth turning on if Platen is reachable from outside your home.
      </p>

      {recoveryCodes && (
        <div className="two-factor-codes">
          <p className="settings-hint" style={{ marginBottom: 'var(--space-3)' }}>
            <strong>Save these recovery codes now.</strong> Each one signs you in once without your
            phone. They will not be shown again.
          </p>
          <ul>
            {recoveryCodes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ul>
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" onClick={downloadCodes}>
              Download as a text file
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setRecoveryCodes(null)}>
              I have saved them
            </button>
          </div>
        </div>
      )}

      {status?.enabled && !recoveryCodes && (
        <>
          <div className="settings-index-head">
            <span className="settings-dot is-ready" aria-hidden="true" />
            <span className="settings-index-state">
              On · {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? '' : 's'} left
            </span>
          </div>

          {!turningOff ? (
            <button type="button" className="btn btn-secondary" onClick={() => setTurningOff(true)}>
              Turn off
            </button>
          ) : (
            <form
              className="two-factor-form"
              onSubmit={(event) => {
                event.preventDefault();
                disable.mutate();
              }}
            >
              <input
                className="input"
                type="password"
                placeholder="Your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
              <input
                className="input"
                placeholder="Code or recovery code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                required
              />
              <div className="settings-actions">
                <button type="submit" className="btn btn-danger" disabled={disable.isPending}>
                  Turn off two-step sign-in
                </button>
                <button type="button" className="btn btn-ghost" onClick={reset}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {status && !status.enabled && !setup && (
        <form
          className="two-factor-form"
          onSubmit={(event) => {
            event.preventDefault();
            begin.mutate();
          }}
        >
          <input
            className="input"
            type="password"
            placeholder="Confirm your password to start"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
          <button type="submit" className="btn btn-primary" disabled={begin.isPending}>
            Turn on
          </button>
        </form>
      )}

      {setup && (
        <form
          className="two-factor-setup"
          onSubmit={(event) => {
            event.preventDefault();
            enable.mutate();
          }}
        >
          <img
            className="two-factor-qr"
            src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qrSvg)}`}
            alt="QR code for your authenticator app"
            width={180}
            height={180}
          />
          <div className="two-factor-steps">
            <p className="settings-hint" style={{ marginBottom: 'var(--space-2)' }}>
              1. Scan this with your authenticator app. Can&apos;t scan? Enter this key instead:
            </p>
            <code className="two-factor-secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
            <p className="settings-hint" style={{ margin: 'var(--space-3) 0 var(--space-2)' }}>
              2. Type the 6-digit code it shows:
            </p>
            <input
              className="input"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              required
              autoFocus
            />
            <div className="settings-actions" style={{ marginTop: 'var(--space-3)' }}>
              <button type="submit" className="btn btn-primary" disabled={enable.isPending}>
                Confirm and turn on
              </button>
              <button type="button" className="btn btn-ghost" onClick={reset}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}

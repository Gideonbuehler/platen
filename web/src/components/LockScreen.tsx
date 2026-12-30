import { useState, type ReactNode } from 'react';
import type { UnlockResponse } from '@platen/shared';
import { unlock } from '../lib/unlocks';
import { IconLock, IconSpinner } from './Icons';

interface LockScreenProps {
  scope: string;
  title: string;
  hint: string;
  label: string;
  /** The account's password may be filled in by the browser; an album's is another one. */
  autoComplete: 'current-password' | 'off';
  /** A PIN of this many digits: opens by itself once they are typed. */
  pinLength?: number | null;
  open: (password: string) => Promise<UnlockResponse>;
  children?: ReactNode;
}

/** Asks for the password of a locked album, or of the secure folder. */
export function LockScreen({ scope, title, hint, label, autoComplete, pinLength, open, children }: LockScreenProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (typed: string) => {
    if (!typed || busy) return;
    setBusy(true);
    setError(null);
    open(typed)
      .then((answer) => unlock(scope, answer))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not open it.');
        setPassword('');
        setBusy(false);
      });
  };

  return (
    <form
      className="lock-screen card"
      onSubmit={(event) => {
        event.preventDefault();
        submit(password);
      }}
    >
      <span className="lock-screen-icon">
        <IconLock size={28} />
      </span>
      <h1>{title}</h1>
      <p>{hint}</p>
      <input
        type="password"
        className="input"
        aria-label={label}
        placeholder={label}
        autoComplete={autoComplete}
        inputMode={pinLength ? 'numeric' : undefined}
        maxLength={pinLength ?? undefined}
        value={password}
        onChange={(event) => {
          if (busy) return;
          const typed = pinLength ? event.target.value.replace(/\D/g, '') : event.target.value;
          setPassword(typed);
          if (typed.length === pinLength) submit(typed);
        }}
        autoFocus
      />
      {error && (
        <p className="login-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={!password || busy}>
        {busy ? <IconSpinner size={17} /> : 'Open'}
      </button>
      {children}
    </form>
  );
}

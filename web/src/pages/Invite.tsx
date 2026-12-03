import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { InviteInfo } from '@platen/shared';
import { IconLogo, IconSpinner } from '../components/Icons';
import { useAuth } from '../hooks/useAuth';
import { api, ApiRequestError } from '../lib/api';
import { isAndroid } from '../lib/invite';
import './Login.css';
import './Invite.css';

/**
 * The page an invitation to a shared album opens: the link someone texted.
 *
 * It shows what the invitation is to, then joins: in the phone app (which
 * picks it up through the platen:// link, with this server's address), or
 * here on the web, signing in or creating an account first. An invitation
 * lets a new person create an account even while sign-ups are off.
 */
export function InvitePage() {
  const { token = '' } = useParams<{ token: string }>();
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // The app can pick an invitation up on Android. There is none on an iPhone,
  // where the web page is the way in.
  const android = isAndroid();

  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .inviteInfo(token)
      .then(setInfo)
      .catch((err: unknown) => setProblem(err instanceof Error ? err.message : 'This invitation could not be opened.'));
  }, [token]);

  const appLink = `platen://invite/${encodeURIComponent(token)}?server=${encodeURIComponent(window.location.origin)}`;

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const { albumId } = await api.acceptInvite(token);
      // The album is in the list now: a list fetched before joining must not hide it.
      await queryClient.invalidateQueries({ queryKey: ['albums'] });
      navigate(`/albums/${albumId}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join the album.');
      setBusy(false);
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'register') await register(email, password, name, token);
      else await login(email, password, needsCode ? code : undefined);
      // Signed in: the invitation is accepted (again, harmlessly, after a sign-up).
      const { albumId } = await api.acceptInvite(token);
      await queryClient.invalidateQueries({ queryKey: ['albums'] });
      navigate(`/albums/${albumId}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'two_factor_required') {
        setNeedsCode(true);
        setBusy(false);
        return;
      }
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-aurora" aria-hidden="true" />
      <main className="login-card invite-card">
        <div className="login-brand">
          <IconLogo size={30} />
          <h1>Platen</h1>
        </div>

        {problem ? (
          <p className="invite-problem">{problem}</p>
        ) : !info ? (
          <div className="invite-loading">
            <IconSpinner size={22} />
          </div>
        ) : (
          <>
            <div className="invite-album">
              <div className="invite-cover">
                {info.hasCover ? (
                  <img
                    src={`/api/invites/${encodeURIComponent(token)}/cover`}
                    alt=""
                    // Its thumbnail may not be made yet: leave the grey square, not a broken-picture icon.
                    onError={(event) => {
                      event.currentTarget.style.visibility = 'hidden';
                    }}
                  />
                ) : null}
              </div>
              <p className="invite-by">{info.invitedBy} invited you to</p>
              <h2 className="invite-name">{info.albumName}</h2>
              <p className="invite-detail">
                {info.assetCount} {info.assetCount === 1 ? 'photo' : 'photos'} ·{' '}
                {info.canEdit ? 'add your own, comment and react' : 'look, comment and react'}
              </p>
            </div>

            {android && (
              <a className="btn btn-primary invite-app" href={appLink}>
                Open in the Platen app
              </a>
            )}

            {user ? (
              <button
                type="button"
                className={android ? 'btn invite-web' : 'btn btn-primary invite-web'}
                onClick={() => void join()}
                disabled={busy}
              >
                {busy ? <IconSpinner size={16} /> : null}
                Join as {user.name}
              </button>
            ) : (
              <>
                <p className="invite-or">
                  {android ? 'or join here on the web' : 'Create an account or sign in to join'}
                </p>
                <form className="login-form" onSubmit={onSubmit}>
                  {mode === 'register' && (
                    <div>
                      <label className="label" htmlFor="name">
                        Your name
                      </label>
                      <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
                    </div>
                  )}
                  <div>
                    <label className="label" htmlFor="email">
                      Email
                    </label>
                    <input
                      id="email"
                      type="email"
                      className="input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="username"
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="password">
                      Password
                    </label>
                    <input
                      id="password"
                      type="password"
                      className="input"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      minLength={8}
                      required
                    />
                  </div>
                  {needsCode && mode === 'login' && (
                    <div>
                      <label className="label" htmlFor="code">
                        Authenticator code
                      </label>
                      <input
                        id="code"
                        className="input"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        autoComplete="one-time-code"
                        required
                      />
                    </div>
                  )}
                  {error && (
                    <div className="login-error" role="alert">
                      {error}
                    </div>
                  )}
                  <button type="submit" className="btn btn-primary login-submit" disabled={busy}>
                    {busy ? <IconSpinner size={17} /> : null}
                    {mode === 'register' ? 'Create account and join' : 'Sign in and join'}
                  </button>
                </form>
                <button
                  type="button"
                  className="login-switch"
                  onClick={() => {
                    setMode(mode === 'register' ? 'login' : 'register');
                    setError(null);
                  }}
                >
                  {mode === 'register' ? 'Already have an account? Sign in' : 'New here? Create an account'}
                </button>
              </>
            )}
            {user && error && (
              <div className="login-error" role="alert">
                {error}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

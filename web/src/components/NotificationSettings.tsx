import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../hooks/useAuth';
import { api } from '../lib/api';
import { desktop } from '../lib/desktop';
import { notificationsOn, pushSupport, turnOffNotifications, turnOnNotifications } from '../lib/push';

/** Shared-album notifications, on or off for this browser. */
export function NotificationSettings({ onError }: { onError: (text: string) => void }) {
  const { user } = useAuth();
  const [support] = useState(pushSupport);
  const { data: server } = useQuery({ queryKey: ['web-push'], queryFn: api.webPush, enabled: support === 'ok' });
  /** Null until the browser has said. */
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (support !== 'ok') return;
    notificationsOn().then(setOn, () => setOn(false));
  }, [support]);

  const change = async (next: boolean) => {
    if (!user) return;
    setBusy(true);
    setOn(next);
    try {
      await (next ? turnOnNotifications(user.id) : turnOffNotifications());
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not change notifications.');
      setOn(await notificationsOn().catch(() => false));
    } finally {
      setBusy(false);
    }
  };

  if (desktop) return null;

  return (
    <section className="settings-section card">
      <h2>Notifications</h2>
      {support === 'ok' && server?.publicKey === null ? (
        <p className="settings-hint">Turned off on this server.</p>
      ) : support === 'ok' ? (
        <div className="settings-switch">
          <label htmlFor="settings-notifications">
            On this device
            <span>When someone comments, reacts or adds photos in a shared album.</span>
          </label>
          <input
            id="settings-notifications"
            type="checkbox"
            role="switch"
            className="switch"
            checked={on === true}
            disabled={on === null || busy || !server}
            onChange={(event) => void change(event.target.checked)}
          />
        </div>
      ) : support === 'home-screen' ? (
        <>
          <p className="settings-hint">To get notifications here, put Platen on your Home Screen:</p>
          <ol className="settings-steps">
            <li>Tap Share in your browser.</li>
            <li>Choose Add to Home Screen.</li>
            <li>Open Platen from there and come back to this page.</li>
          </ol>
        </>
      ) : (
        <p className="settings-hint">
          {support === 'insecure'
            ? 'Notifications need a secure address. This page was not opened over https.'
            : support === 'old-ios'
              ? 'Notifications need iOS 16.4 or later.'
              : 'This browser cannot show notifications.'}
        </p>
      )}
    </section>
  );
}

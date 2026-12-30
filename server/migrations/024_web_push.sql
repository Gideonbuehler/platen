-- Browsers to send notifications to (standard Web Push). The endpoint is an
-- address at the browser maker's push service; the keys encrypt what is sent
-- there, so that only the browser can read it.
CREATE TABLE web_push_subscriptions (
  endpoint   text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX web_push_subscriptions_user_idx ON web_push_subscriptions (user_id);

-- The key pair this server signs its pushes with (VAPID), made on first use.
-- Browsers tie their subscription to it, so there is only ever one.
CREATE TABLE web_push_keys (
  only_one    boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  public_key  text NOT NULL,
  private_key text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

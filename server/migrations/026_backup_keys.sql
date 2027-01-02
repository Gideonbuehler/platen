-- Keys for an iPhone shortcut that sends new photos (routes/phoneBackup.ts).
-- A key can add photos to its owner's library and nothing else. Only its hash
-- is kept; the key itself is shown once.
CREATE TABLE backup_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  received     integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX backup_keys_user_idx ON backup_keys(user_id);

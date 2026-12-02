-- Shared albums: joining by an invitation link, a feed of what people add and
-- say, reactions to photos, and the phones to notify.

ALTER TABLE album_users ADD COLUMN joined_at timestamptz NOT NULL DEFAULT now();

-- A link that lets whoever has it join an album (texted to them). Anyone with
-- the link can join until it expires, which is why it expires.
CREATE TABLE album_invites (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id   uuid NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      text NOT NULL UNIQUE,
  can_edit   boolean NOT NULL DEFAULT true,
  expires_at timestamptz NOT NULL,
  use_count  integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX album_invites_album_idx ON album_invites (album_id);

-- What happened in an album, newest first: photos added (with the caption
-- they came with), comments (on the album or on one photo), people joining.
CREATE TABLE album_activity (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id   uuid NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  kind       text NOT NULL CHECK (kind IN ('added', 'comment', 'joined')),
  body       text,
  -- A comment on one photo.
  asset_id   uuid REFERENCES assets(id) ON DELETE CASCADE,
  -- The photos an 'added' post brought.
  asset_ids  uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX album_activity_album_idx ON album_activity (album_id, created_at DESC);
CREATE INDEX album_activity_asset_idx ON album_activity (asset_id) WHERE asset_id IS NOT NULL;
CREATE INDEX album_activity_added_idx ON album_activity USING gin (asset_ids);

-- One reaction per person per photo in an album; reacting again changes it.
CREATE TABLE album_reactions (
  album_id   uuid NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  asset_id   uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (album_id, asset_id, user_id)
);

-- Phones to send notifications to (Expo push tokens).
CREATE TABLE push_tokens (
  token      text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform   text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);

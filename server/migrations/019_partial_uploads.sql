-- Large files on their way up, in pieces.
--
-- The bytes are in the upload temp folder; how many have arrived is the size
-- of that file, never a number kept here that a crash could leave wrong. Found
-- again by checksum, so an upload can carry on after the connection drops, the
-- page is reloaded, or from another device that has the same file.
CREATE TABLE partial_uploads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  checksum        bytea NOT NULL,
  size            bigint NOT NULL,
  filename        text NOT NULL,
  mime_type       text NOT NULL DEFAULT '',
  taken_at        text,
  device_id       text,
  device_asset_id text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, checksum)
);
CREATE INDEX partial_uploads_updated_idx ON partial_uploads(updated_at);

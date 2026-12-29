-- Live Photos (src/services/live-photos.ts): an iPhone saves one as a still
-- and a separate short .mov. Both stay stored as they came; the video points
-- at its still, which plays it, and is left out of every list.
--
-- content_id: the identifier Apple writes into both halves.
-- live_photo_id: on the video, the still it belongs to.
-- live_scanned_at: when the file was last read for its content_id; NULL means
--   never, and the startup catch-up queues it.
ALTER TABLE assets
  ADD COLUMN content_id text,
  ADD COLUMN live_photo_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  ADD COLUMN live_scanned_at timestamptz;

CREATE INDEX assets_content_id_idx ON assets (owner_id, content_id) WHERE content_id IS NOT NULL;
-- One video per still.
CREATE UNIQUE INDEX assets_live_photo_idx ON assets (live_photo_id) WHERE live_photo_id IS NOT NULL;

-- The halves go to the trash, and come back from it, together. Done here so
-- that no route which trashes or restores photos can forget the hidden half.
CREATE FUNCTION sync_live_photo_trash() RETURNS trigger AS $fn$
BEGIN
  UPDATE assets SET deleted_at = NEW.deleted_at
  WHERE (live_photo_id = NEW.id OR id = NEW.live_photo_id)
    AND deleted_at IS DISTINCT FROM NEW.deleted_at;
  RETURN NULL;
END;
$fn$ LANGUAGE plpgsql;
CREATE TRIGGER assets_live_photo_trash AFTER UPDATE OF deleted_at ON assets FOR EACH ROW
  WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION sync_live_photo_trash();

-- HEIC could not be decoded until now, so those photos have no previews, or
-- ones made from a tiny embedded picture. Make them all again, once.
DELETE FROM jobs WHERE dedupe_key IN (
  SELECT 'thumbnail:' || id FROM assets WHERE mime_type IN ('image/heic', 'image/heif')
);
UPDATE assets SET thumb_status = 'pending'
WHERE mime_type IN ('image/heic', 'image/heif') AND thumb_status = 'failed';
INSERT INTO jobs (type, payload, dedupe_key)
SELECT 'thumbnail', jsonb_build_object('assetId', id), 'thumbnail:' || id
FROM assets WHERE mime_type IN ('image/heic', 'image/heif')
ON CONFLICT (dedupe_key) DO NOTHING;

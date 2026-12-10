-- Motion photos (src/lib/motion-photo.ts): stills from Samsung and Pixel
-- cameras that carry a short clip after the picture. The clip is copied out
-- to the asset's derivatives as motion.mp4 when the thumbnail is made.
--
-- motion_ms: the clip's length, 0 when its header does not say; NULL when
--   the photo has no clip.
-- motion_scanned_at: when the file was last looked at; NULL means never, and
--   the startup catch-up queues it.
ALTER TABLE assets
  ADD COLUMN motion_ms integer,
  ADD COLUMN motion_scanned_at timestamptz;

-- Looking a photo over for a clip changes none of its previews, and phones
-- key their image caches on updated_at: bumping it here would have every
-- phone download every JPEG's thumbnail again after the startup catch-up.
-- So an update that records a scan leaves updated_at alone. The thumbnail
-- job, which does change the previews, bumps it in its own update first.
DROP TRIGGER assets_touch ON assets;
CREATE TRIGGER assets_touch BEFORE UPDATE ON assets FOR EACH ROW
  WHEN (OLD.motion_scanned_at IS NOT DISTINCT FROM NEW.motion_scanned_at)
  EXECUTE FUNCTION touch_updated_at();

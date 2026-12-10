-- A ThumbHash of the photo, base64 (src/lib/thumbhash.ts), from its grid
-- thumbnail. The apps decode it into a blurred preview shown while the real
-- thumbnail loads. Null until the thumbnail exists; filled in for older photos
-- at startup.
ALTER TABLE assets ADD COLUMN thumbhash text
  CHECK (thumbhash IS NULL OR thumbhash ~ '^[A-Za-z0-9+/]+={0,2}$');

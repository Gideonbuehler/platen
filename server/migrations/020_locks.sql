-- Albums with a password, and a secure folder opened with the account's own.
--
-- assets.is_locked is what every list, search and file request goes by. It is
-- derived: in the secure folder, or in an album of its owner's that has a
-- password. Triggers keep it right, so that no way of changing an album can
-- forget to.

ALTER TABLE albums ADD COLUMN password_hash text;
-- Shows a plain tile in place of the cover, without locking anything.
ALTER TABLE albums ADD COLUMN cover_hidden boolean NOT NULL DEFAULT false;

ALTER TABLE assets ADD COLUMN in_secure boolean NOT NULL DEFAULT false;
ALTER TABLE assets ADD COLUMN is_locked boolean NOT NULL DEFAULT false;
CREATE INDEX assets_locked_idx ON assets (owner_id, taken_at DESC, id DESC) WHERE is_locked;

-- A Live Photo's video goes with its still.
CREATE FUNCTION refresh_locks(ids uuid[]) RETURNS void AS $fn$
  UPDATE assets t SET in_secure = s.in_secure, is_locked = s.locked
  FROM (
    SELECT a.id, main.in_secure,
           main.in_secure OR EXISTS (
             SELECT 1 FROM album_assets aa JOIN albums al ON al.id = aa.album_id
             WHERE aa.asset_id = main.id AND al.owner_id = main.owner_id AND al.password_hash IS NOT NULL
           ) AS locked
    FROM assets a JOIN assets main ON main.id = COALESCE(a.live_photo_id, a.id)
    WHERE a.id = ANY(ids) OR a.live_photo_id = ANY(ids)
  ) s
  WHERE t.id = s.id AND (t.in_secure, t.is_locked) IS DISTINCT FROM (s.in_secure, s.locked);
$fn$ LANGUAGE sql;

CREATE FUNCTION album_assets_locks() RETURNS trigger AS $fn$
BEGIN
  PERFORM refresh_locks(ARRAY(SELECT DISTINCT asset_id FROM changed));
  RETURN NULL;
END $fn$ LANGUAGE plpgsql;
CREATE TRIGGER album_assets_locks_added AFTER INSERT ON album_assets
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION album_assets_locks();
CREATE TRIGGER album_assets_locks_removed AFTER DELETE ON album_assets
  REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION album_assets_locks();

CREATE FUNCTION albums_locks() RETURNS trigger AS $fn$
BEGIN
  PERFORM refresh_locks(ARRAY(SELECT asset_id FROM album_assets WHERE album_id = NEW.id));
  RETURN NULL;
END $fn$ LANGUAGE plpgsql;
CREATE TRIGGER albums_locks AFTER UPDATE OF password_hash ON albums
  FOR EACH ROW WHEN ((OLD.password_hash IS NULL) <> (NEW.password_hash IS NULL)) EXECUTE FUNCTION albums_locks();

CREATE FUNCTION assets_locks() RETURNS trigger AS $fn$
BEGIN
  PERFORM refresh_locks(ARRAY[COALESCE(NEW.live_photo_id, NEW.id), NEW.id]);
  RETURN NULL;
END $fn$ LANGUAGE plpgsql;
CREATE TRIGGER assets_locks_added AFTER INSERT ON assets
  FOR EACH ROW WHEN (NEW.in_secure) EXECUTE FUNCTION assets_locks();
-- pg_trigger_depth: refresh_locks sets in_secure on the video itself.
CREATE TRIGGER assets_locks_changed AFTER UPDATE OF in_secure, live_photo_id ON assets
  FOR EACH ROW WHEN (pg_trigger_depth() = 0
    AND (OLD.in_secure, OLD.live_photo_id) IS DISTINCT FROM (NEW.in_secure, NEW.live_photo_id))
  EXECUTE FUNCTION assets_locks();

-- Faces outside of locked photos: what People, groups and search may show.
CREATE VIEW open_faces AS
  SELECT f.* FROM faces f JOIN assets a ON a.id = f.asset_id WHERE NOT a.is_locked;

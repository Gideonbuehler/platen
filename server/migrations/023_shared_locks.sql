-- A photo added to a locked album somebody else shares was hidden from everyone
-- but the person who added it: it stayed in their own Photos. Everyone in a
-- locked album opens it with a PIN of their own now, so theirs leaves Photos
-- too, for as long as they are in the album and it is locked.
CREATE OR REPLACE FUNCTION refresh_locks(ids uuid[]) RETURNS void AS $fn$
  UPDATE assets t SET in_secure = s.in_secure, is_locked = s.locked
  FROM (
    SELECT a.id, main.in_secure,
           main.in_secure OR EXISTS (
             SELECT 1 FROM album_assets aa JOIN albums al ON al.id = aa.album_id
             WHERE aa.asset_id = main.id AND al.password_hash IS NOT NULL
               AND (al.owner_id = main.owner_id
                    OR EXISTS (SELECT 1 FROM album_users au WHERE au.album_id = al.id AND au.user_id = main.owner_id))
           ) AS locked
    FROM assets a JOIN assets main ON main.id = COALESCE(a.live_photo_id, a.id)
    WHERE a.id = ANY(ids) OR a.live_photo_id = ANY(ids)
  ) s
  WHERE t.id = s.id AND (t.in_secure, t.is_locked) IS DISTINCT FROM (s.in_secure, s.locked);
$fn$ LANGUAGE sql;

-- Someone who leaves can no longer open the album: what they added is back in
-- their Photos. Joining (again) hides it.
CREATE FUNCTION album_users_locks() RETURNS trigger AS $fn$
BEGIN
  PERFORM refresh_locks(ARRAY(
    SELECT aa.asset_id FROM album_assets aa JOIN assets a ON a.id = aa.asset_id
    WHERE aa.album_id = COALESCE(NEW.album_id, OLD.album_id)
      AND a.owner_id = COALESCE(NEW.user_id, OLD.user_id)));
  RETURN NULL;
END $fn$ LANGUAGE plpgsql;
CREATE TRIGGER album_users_locks AFTER INSERT OR DELETE ON album_users
  FOR EACH ROW EXECUTE FUNCTION album_users_locks();

SELECT refresh_locks(ARRAY(
  SELECT aa.asset_id FROM album_assets aa JOIN albums al ON al.id = aa.album_id WHERE al.password_hash IS NOT NULL));

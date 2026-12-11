-- Photos a phone album's mirror put in an album and that have since left it.
-- A photo can leave the phone album and come back (moved between albums, put
-- in the trash and restored, or simply not recognised for a while after the
-- phone gives its photos new ids). Coming back is not news: only a photo that
-- was never in the album is announced to the people it is shared with.
CREATE TABLE album_past_assets (
  album_id uuid NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (album_id, asset_id)
);

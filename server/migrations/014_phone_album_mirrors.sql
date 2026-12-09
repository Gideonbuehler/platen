-- Albums that mirror an album on someone's phone: made by the app, kept in
-- step as photos go in and out of the phone album, private until shared.

-- Which phone (the app's device id) and which of its albums. Cleared when the
-- album stops mirroring and becomes an ordinary one.
ALTER TABLE albums ADD COLUMN mirror_device_id text;
ALTER TABLE albums ADD COLUMN mirror_source_id text;
-- The phone album's name when last synced: a name changed on the phone renames
-- the album, a name changed in Platen stays.
ALTER TABLE albums ADD COLUMN mirror_name text;

CREATE UNIQUE INDEX albums_mirror_idx ON albums (owner_id, mirror_device_id, mirror_source_id)
  WHERE mirror_source_id IS NOT NULL;

-- Photos the mirror put in. Only these does it take out again: photos added
-- by hand, or by people the album is shared with, stay.
ALTER TABLE album_assets ADD COLUMN via_mirror boolean NOT NULL DEFAULT false;

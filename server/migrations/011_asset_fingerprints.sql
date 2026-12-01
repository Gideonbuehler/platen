-- A picture fingerprint per photo (src/lib/fingerprint.ts), from its grid
-- thumbnail: how copies saved in different files are found. Null until the
-- thumbnail exists; filled in for older photos at startup.
ALTER TABLE assets ADD COLUMN fingerprint bytea;

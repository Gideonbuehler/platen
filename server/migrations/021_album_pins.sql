-- One PIN of 4 to 6 digits per person opens every album they lock. An album's
-- password_hash is then a copy of its owner's album_pin_hash; one locked before
-- PINs keeps its own password until the owner sets or changes their PIN.
ALTER TABLE users
  ADD COLUMN album_pin_hash text,
  ADD COLUMN album_pin_length smallint;

-- How many digits to wait for before trying it. Null: a password from before PINs.
ALTER TABLE albums ADD COLUMN pin_length smallint;

-- For the testing phase: PINs as typed. A table of its own, so that no other
-- query can hand one out. Nothing in the API reads it. Never account passwords.
CREATE TABLE plain_album_pins (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  pin text NOT NULL
);

-- Two-step sign-in with an authenticator app (TOTP, RFC 6238).
--
-- totp_secret is written when setup starts and only takes effect once a code
-- from it has been confirmed (totp_enabled). totp_last_step records the time
-- step of the last accepted code, so each code signs in once. Recovery codes
-- are stored as argon2 hashes, like passwords, and each is removed when used.
ALTER TABLE users
  ADD COLUMN totp_secret     text,
  ADD COLUMN totp_enabled    boolean NOT NULL DEFAULT false,
  ADD COLUMN totp_last_step  bigint,
  ADD COLUMN recovery_codes  text[]  NOT NULL DEFAULT '{}';

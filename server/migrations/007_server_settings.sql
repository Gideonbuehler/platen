-- Server settings changed from the web or mobile UI.
--
-- Each row overrides the environment variable of the same name. Values are
-- kept in the same string form an env var would have and are validated by the
-- same schema at boot, so a row behaves exactly as if the container had been
-- started with that variable. Deleting a row returns the setting to whatever
-- the container's environment (or the built-in default) says.
CREATE TABLE server_settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

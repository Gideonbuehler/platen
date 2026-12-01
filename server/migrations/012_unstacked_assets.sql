-- Photos taken out of a stack of lookalikes: they show on their own in the
-- timeline again, and are left out of every stack from then on.
CREATE TABLE unstacked_assets (
  asset_id   uuid PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

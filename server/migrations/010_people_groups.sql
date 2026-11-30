-- Named groups of people ("Family", "Climbing friends"): a group's photos are
-- the ones with any of its people in them, or, with match_all, only the ones
-- with all of them together.
CREATE TABLE people_groups (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  match_all  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX people_groups_owner_idx ON people_groups (owner_id);

CREATE TABLE people_group_members (
  group_id  uuid NOT NULL REFERENCES people_groups(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, person_id)
);
CREATE INDEX people_group_members_person_idx ON people_group_members (person_id);

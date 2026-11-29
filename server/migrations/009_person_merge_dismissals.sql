-- Pairs of people someone has said are not the same person, so a suggested
-- merge between them is not offered again. Stored with person_a < person_b so
-- each pair has one row; deleting either person removes it.
CREATE TABLE person_merge_dismissals (
  person_a   uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  person_b   uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_a, person_b),
  CHECK (person_a < person_b)
);

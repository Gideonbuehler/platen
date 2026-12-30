-- Faces in photos that are in the trash no longer count towards a person, nor
-- serve as their picture: their page does not show those photos either.
CREATE OR REPLACE VIEW open_faces AS
  SELECT f.* FROM faces f JOIN assets a ON a.id = f.asset_id WHERE NOT a.is_locked AND a.deleted_at IS NULL;

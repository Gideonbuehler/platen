-- The colour a photo is mostly made of, as '#rrggbb' (src/lib/dominant-color.ts),
-- from its grid thumbnail. The phone's viewer tints its background and accent
-- with it. Null until the thumbnail exists; filled in for older photos at startup.
ALTER TABLE assets ADD COLUMN dominant_color text
  CHECK (dominant_color IS NULL OR dominant_color ~ '^#[0-9a-f]{6}$');

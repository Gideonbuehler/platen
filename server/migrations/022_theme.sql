-- The colour theme each person has chosen, so it follows them from the web to
-- the phone: a name the apps know (lib/tint.ts), or hue-0 to hue-359.
ALTER TABLE users ADD COLUMN theme text NOT NULL DEFAULT 'violet';

-- A video's scrubbing previews (src/lib/storyboard.ts): small frames tiled into
-- storyboard.webp beside its thumbnail, and this, how they are laid out.
-- Null for stills and until the storyboard is made; older videos get theirs
-- at startup.
ALTER TABLE assets ADD COLUMN storyboard jsonb;

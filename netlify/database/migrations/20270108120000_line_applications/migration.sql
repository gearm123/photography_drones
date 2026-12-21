-- Photographer applications that come in through LINE: where they came from, and how many sample photos they sent (kept in Netlify Blobs).
ALTER TABLE photographer_leads
  ADD COLUMN source text,
  ADD COLUMN sample_photos smallint NOT NULL DEFAULT 0 CHECK (sample_photos BETWEEN 0 AND 3);
CREATE INDEX photographer_leads_source_idx ON photographer_leads (source, created_at DESC) WHERE source IS NOT NULL;

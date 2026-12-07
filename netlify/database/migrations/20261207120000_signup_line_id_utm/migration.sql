ALTER TABLE photographer_leads ALTER COLUMN email DROP NOT NULL;

ALTER TABLE photographer_leads
  ADD COLUMN line_id text,
  ADD COLUMN utm_source text,
  ADD COLUMN utm_campaign text;

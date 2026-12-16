ALTER TABLE photographer_leads
  ADD COLUMN rating numeric(2,1) NOT NULL DEFAULT 3.0 CHECK (rating BETWEEN 1.0 AND 5.0);
ALTER TABLE photographer_profiles
  ADD COLUMN rating numeric(2,1) NOT NULL DEFAULT 3.0 CHECK (rating BETWEEN 1.0 AND 5.0);

ALTER TABLE photographer_leads DROP CONSTRAINT IF EXISTS photographer_leads_currency_check;
ALTER TABLE photographer_leads
  ADD CONSTRAINT photographer_leads_currency_check CHECK (
    currency IS NULL OR currency IN ('USD', 'EUR', 'GBP', 'ILS', 'THB')
  );
ALTER TABLE photographer_profiles DROP CONSTRAINT IF EXISTS photographer_profiles_currency_check;
ALTER TABLE photographer_profiles
  ADD CONSTRAINT photographer_profiles_currency_check CHECK (
    currency IS NULL OR currency IN ('USD', 'EUR', 'GBP', 'ILS', 'THB')
  );

-- Public profiles may now be minimal: empty location, working areas, or specialties.
ALTER TABLE photographer_profiles DROP CONSTRAINT IF EXISTS photographer_profiles_location_len;
ALTER TABLE photographer_profiles
  ADD CONSTRAINT photographer_profiles_location_len CHECK (
    location = '' OR char_length(location) BETWEEN 2 AND 120
  );
ALTER TABLE photographer_profiles DROP CONSTRAINT IF EXISTS photographer_profiles_working_areas_len;
ALTER TABLE photographer_profiles
  ADD CONSTRAINT photographer_profiles_working_areas_len CHECK (
    working_areas = '' OR char_length(working_areas) BETWEEN 2 AND 800
  );
ALTER TABLE photographer_profiles DROP CONSTRAINT IF EXISTS photographer_profiles_specialties_check;
ALTER TABLE photographer_profiles
  ADD CONSTRAINT photographer_profiles_specialties_check CHECK (
    cardinality(specialties) <= 4
    AND specialties <@ ARRAY['mobile', 'professional', 'drone', 'hotels']::text[]
  );

-- One-time publish of everyone already approved. The +66 condition is the temporary launch rule.
INSERT INTO photographer_profiles (
  photographer_id, display_name, location, working_areas, specialties,
  hourly_rate_cents, currency, portfolio_urls, active, published_at
)
SELECT
  id,
  btrim(name),
  COALESCE(btrim(location), ''),
  COALESCE(NULLIF(btrim(working_areas), ''), btrim(location), ''),
  CASE
    WHEN cardinality(specialties) BETWEEN 1 AND 4 THEN specialties
    WHEN specialization IN ('mobile', 'professional', 'drone', 'hotels') THEN ARRAY[specialization]
    ELSE ARRAY[]::text[]
  END,
  CASE WHEN currency IS NOT NULL THEN hourly_rate_cents END,
  CASE WHEN hourly_rate_cents IS NOT NULL THEN currency END,
  COALESCE(portfolio_urls[1:3], CASE WHEN portfolio_url IS NOT NULL THEN ARRAY[portfolio_url] END, ARRAY[]::text[]),
  true,
  created_at
FROM photographer_leads
WHERE status = 'approved'
  AND char_length(btrim(name)) >= 2
  AND (COALESCE(btrim(location), '') <> '' OR phone_normalized LIKE '+66%')
ON CONFLICT (photographer_id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  location = EXCLUDED.location,
  working_areas = EXCLUDED.working_areas,
  specialties = EXCLUDED.specialties,
  hourly_rate_cents = EXCLUDED.hourly_rate_cents,
  currency = EXCLUDED.currency,
  portfolio_urls = EXCLUDED.portfolio_urls,
  active = true,
  published_at = COALESCE(photographer_profiles.published_at, EXCLUDED.published_at),
  updated_at = now();

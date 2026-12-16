-- Public service tiers, derived from equipment and specialties so equipment itself stays private.
ALTER TABLE photographer_profiles ADD COLUMN services text[] NOT NULL DEFAULT ARRAY['phone']::text[];

UPDATE photographer_profiles AS profile
SET services =
  ARRAY['phone']::text[]
  || CASE WHEN lead.equipment IN ('camera', 'camera-drone') OR 'professional' = ANY(profile.specialties)
       THEN ARRAY['camera'] ELSE ARRAY[]::text[] END
  || CASE WHEN lead.equipment IN ('drone', 'camera-drone') OR 'drone' = ANY(profile.specialties)
       THEN ARRAY['drone'] ELSE ARRAY[]::text[] END
FROM photographer_leads AS lead
WHERE lead.id = profile.photographer_id;

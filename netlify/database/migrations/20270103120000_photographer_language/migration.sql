-- The language of every bot message to a photographer. Thai until they choose.
ALTER TABLE photographer_availability ADD COLUMN language text NOT NULL DEFAULT 'th' CHECK (language IN ('en', 'th'));

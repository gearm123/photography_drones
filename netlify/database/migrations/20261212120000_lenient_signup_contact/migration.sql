-- Sign-ups keep the phone exactly as typed; a best-effort international form goes in phone_normalized.
-- A repeat sign-up is no longer rejected, so the unique indexes go.
ALTER TABLE photographer_leads DROP CONSTRAINT IF EXISTS photographer_leads_phone_len;
ALTER TABLE photographer_leads ADD COLUMN phone_normalized text;
DROP INDEX IF EXISTS photographer_leads_phone_idx;
DROP INDEX IF EXISTS photographer_leads_email_lower_idx;
UPDATE photographer_leads SET phone_normalized = phone WHERE phone ~ '^\+[1-9][0-9]{7,14}$';

-- Onboarding tracking: when the onboarding/bank-details message was sent (and whether LINE accepted it), when the form link was opened, and when it was submitted.
ALTER TABLE photographer_availability
  ADD COLUMN onboarding_sent_at timestamptz,
  ADD COLUMN onboarding_send_ok boolean,
  ADD COLUMN form_opened_at timestamptz,
  ADD COLUMN form_submitted_at timestamptz;

ALTER TABLE line_unlinked_users
  ADD COLUMN onboarding_sent_at timestamptz,
  ADD COLUMN onboarding_send_ok boolean,
  ADD COLUMN form_opened_at timestamptz;

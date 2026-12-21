-- Onboarding for any new LINE friend: their language and the form they fill in (name, phone, encrypted bank details) wait on the unlinked user until an admin confirms who they are.
ALTER TABLE line_unlinked_users
  ADD COLUMN language text CHECK (language IS NULL OR language IN ('en', 'th')),
  ADD COLUMN entered_name text,
  ADD COLUMN entered_phone text,
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN payout_encrypted text;

-- Single-use form links (7 days) tied to the LINE user.
CREATE TABLE line_onboarding_tokens (
  token text PRIMARY KEY,
  line_user_id text NOT NULL REFERENCES line_unlinked_users (line_user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX line_onboarding_tokens_user_idx ON line_onboarding_tokens (line_user_id);

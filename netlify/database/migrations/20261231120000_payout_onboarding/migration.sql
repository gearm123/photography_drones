-- Single-use links (valid 7 days) that open the payout details form for a linked photographer.
CREATE TABLE photographer_payout_tokens (
  token text PRIMARY KEY,
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX photographer_payout_tokens_photographer_idx ON photographer_payout_tokens (photographer_id);

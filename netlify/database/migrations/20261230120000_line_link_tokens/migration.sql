-- Per-photographer LINE link: a single-use token the photographer sends to the bot as "LINK <token>".
CREATE TABLE line_link_tokens (
  token text PRIMARY KEY,
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);
CREATE INDEX line_link_tokens_photographer_idx ON line_link_tokens (photographer_id);

-- People who added the bot or wrote to it without a valid token, until an admin assigns them to a photographer.
CREATE TABLE line_unlinked_users (
  line_user_id text PRIMARY KEY,
  display_name text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

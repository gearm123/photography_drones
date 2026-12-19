-- LINE messenger: photographer_availability.channel now holds the linked LINE user id. One LINE user, one photographer.
CREATE UNIQUE INDEX photographer_availability_channel_idx ON photographer_availability (channel) WHERE channel IS NOT NULL;

-- Webhook event ids already handled, so a redelivered event does nothing twice.
CREATE TABLE line_webhook_events (
  event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- What a LINE user was last asked for, such as "pin:42".
CREATE TABLE line_state (
  line_user_id text PRIMARY KEY,
  state text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bookings ADD COLUMN reminder_sent_at timestamptz;

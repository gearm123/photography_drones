-- Dispatch engine: offers, availability, reliability, and the outbox the "log" messenger writes to.
CREATE TABLE dispatch_offers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id bigint NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id),
  wave integer NOT NULL CHECK (wave IN (1, 2)),
  sent_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  response text CHECK (response IN ('accepted', 'declined', 'expired')),
  eta_minutes integer CHECK (eta_minutes IS NULL OR eta_minutes > 0)
);
CREATE INDEX dispatch_offers_booking_idx ON dispatch_offers (booking_id);

CREATE TABLE photographer_availability (
  photographer_id bigint PRIMARY KEY REFERENCES photographer_leads (id) ON DELETE CASCADE,
  available boolean NOT NULL DEFAULT false,
  -- Where offers reach this photographer (for example a linked chat id). Null until linked.
  channel text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE photographer_reliability (
  photographer_id bigint PRIMARY KEY REFERENCES photographer_leads (id) ON DELETE CASCADE,
  accepted integer NOT NULL DEFAULT 0,
  declined integer NOT NULL DEFAULT 0,
  ignored integer NOT NULL DEFAULT 0,
  cancelled_after_accept integer NOT NULL DEFAULT 0,
  no_show_by_photographer integer NOT NULL DEFAULT 0
);

CREATE TABLE dispatch_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  recipient text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL
);

ALTER TABLE bookings
  ADD COLUMN dispatch_started_at timestamptz,
  ADD COLUMN dispatch_wave integer NOT NULL DEFAULT 0,
  ADD COLUMN checked_in_at timestamptz,
  ADD COLUMN pin_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN admin_alerted_at timestamptz;

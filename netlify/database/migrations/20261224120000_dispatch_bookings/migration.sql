-- Uber-style dispatch: a booking is requested for a place and time, then a photographer is assigned.
-- Old columns stay, but photographer_id is now optional (legacy bookings keep it).
ALTER TABLE bookings ALTER COLUMN photographer_id DROP NOT NULL;

ALTER TABLE bookings
  ADD COLUMN mode text NOT NULL DEFAULT 'scheduled' CHECK (mode IN ('now', 'scheduled')),
  ADD COLUMN region_id text,
  ADD COLUMN lat double precision,
  ADD COLUMN lng double precision,
  ADD COLUMN place_name text,
  ADD COLUMN location_notes text,
  ADD COLUMN assigned_photographer_id bigint REFERENCES photographer_leads (id),
  ADD COLUMN eta_minutes integer CHECK (eta_minutes IS NULL OR eta_minutes >= 0),
  ADD COLUMN pin text CHECK (pin IS NULL OR pin ~ '^[0-9]{4}$'),
  ADD COLUMN rating smallint CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  ADD COLUMN rating_comment text;

-- Existing bookings were all assigned to their chosen photographer.
UPDATE bookings SET assigned_photographer_id = photographer_id WHERE photographer_id IS NOT NULL;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check CHECK (
    status IN (
      'payment_pending', 'searching', 'assigned', 'en_route', 'in_progress', 'completed',
      'completed_no_show', 'payment_issue', 'cancelled', 'no_match', 'expired',
      'requested', 'awaiting_payment', 'authorized', 'confirmed'
    )
  );

CREATE INDEX bookings_searching_idx ON bookings (created_at) WHERE status = 'searching';

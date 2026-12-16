ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check CHECK (
    status IN ('requested', 'payment_pending', 'awaiting_payment', 'authorized', 'confirmed', 'completed', 'cancelled', 'expired')
  );

-- The reference follows the id, so it is unique and existing bookings get one too.
ALTER TABLE bookings
  ADD COLUMN reference text GENERATED ALWAYS AS ('TF-' || (id + 4820)::text) STORED UNIQUE,
  ADD COLUMN payment_link text,
  ADD COLUMN paid_at timestamptz;

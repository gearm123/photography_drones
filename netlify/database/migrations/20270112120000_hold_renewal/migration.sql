-- When the scheduled job tried to renew a booking's PayPal hold, so it is tried once.
ALTER TABLE bookings ADD COLUMN hold_renewal_at timestamptz;

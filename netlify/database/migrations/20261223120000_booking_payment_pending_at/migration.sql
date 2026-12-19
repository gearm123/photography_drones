-- When a booking last entered payment_pending, so unpaid bookings can expire.
ALTER TABLE bookings ADD COLUMN payment_pending_at timestamptz;
UPDATE bookings SET payment_pending_at = updated_at WHERE status = 'payment_pending';

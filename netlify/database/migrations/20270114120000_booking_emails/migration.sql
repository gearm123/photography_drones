-- Customer emails already sent, so each kind goes out once per booking.
CREATE TABLE booking_emails (
  booking_id bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, kind)
);

-- Where the photographer shared their location at check-in, and whether it could be checked against the booking.
ALTER TABLE bookings
  ADD COLUMN checked_in_lat double precision,
  ADD COLUMN checked_in_lng double precision,
  ADD COLUMN checkin_unverified boolean NOT NULL DEFAULT false;

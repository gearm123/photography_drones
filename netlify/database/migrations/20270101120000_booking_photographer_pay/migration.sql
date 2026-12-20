-- What the photographer earns for the booking, saved when it is made (first hour + extra hours from the pricing then).
ALTER TABLE bookings ADD COLUMN photographer_pay integer;

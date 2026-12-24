-- Why PayPal refused an approved order ('declined' or 'failed'), and the browser language for the replacement order.
ALTER TABLE bookings ADD COLUMN payment_error text;
ALTER TABLE bookings ADD COLUMN payment_locale text;

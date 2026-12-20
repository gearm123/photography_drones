-- When the correct PIN was entered (the paid session starts), and when its 10-minute-left reminder was sent.
ALTER TABLE bookings ADD COLUMN session_started_at timestamptz;
ALTER TABLE bookings ADD COLUMN session_reminded_at timestamptz;

ALTER TABLE bookings ADD COLUMN source text NOT NULL DEFAULT 'app' CHECK (source IN ('web', 'app'));

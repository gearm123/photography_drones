-- Whose script failed, and on which screen. Never the error text.
ALTER TABLE booking_events
  ADD COLUMN error_where text CHECK (error_where IN ('loading', 'home', 'search', 'confirm', 'form'));

ALTER TABLE booking_events DROP CONSTRAINT booking_events_detail_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_detail_check CHECK (
  detail IN ('', 'name', 'phone', 'email', 'place', 'time', 'server', 'network', 'syntax', 'chunk_load', 'webgl', 'promise', 'other', 'own_script', 'external_script')
);

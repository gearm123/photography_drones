-- Who leaves before the booking page is ready, and why. Country is set by the server; no IP, city, error text or user agent.
ALTER TABLE booking_events
  ADD COLUMN country text CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN hidden boolean,
  ADD COLUMN browser_version integer CHECK (browser_version > 0),
  ADD COLUMN net text CHECK (net IN ('slow-2g', '2g', '3g', '4g')),
  ADD COLUMN stage text;

ALTER TABLE booking_events DROP CONSTRAINT booking_events_event_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_event_check CHECK (
  event IN ('open', 'app_start', 'ready', 'interact', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect', 'js_error', 'left')
);
ALTER TABLE booking_events DROP CONSTRAINT booking_events_detail_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_detail_check CHECK (
  detail IN ('', 'name', 'phone', 'email', 'place', 'time', 'server', 'network', 'syntax', 'chunk_load', 'webgl', 'promise', 'other')
);

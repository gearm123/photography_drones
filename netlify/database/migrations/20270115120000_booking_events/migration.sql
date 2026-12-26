-- Anonymous booking funnel: one row per visit, event and detail. No IP, name, phone or email.
CREATE TABLE booking_events (
  visit text NOT NULL,
  event text NOT NULL CHECK (event IN ('open', 'ready', 'interact', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect')),
  detail text NOT NULL DEFAULT '' CHECK (detail IN ('', 'name', 'phone', 'email', 'place', 'time', 'server', 'network')),
  mode text CHECK (mode IN ('now', 'scheduled')),
  source text,
  device text CHECK (device IN ('iphone', 'android', 'desktop')),
  in_app text CHECK (in_app IN ('facebook', 'instagram', 'other')),
  ms integer CHECK (ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (visit, event, detail)
);
CREATE INDEX booking_events_created_idx ON booking_events (created_at DESC);

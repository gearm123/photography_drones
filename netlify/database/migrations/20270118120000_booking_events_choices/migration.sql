-- The choices a visitor makes between "ready" and opening the form.
ALTER TABLE booking_events DROP CONSTRAINT booking_events_event_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_event_check CHECK (
  event IN ('open', 'app_start', 'ready', 'interact', 'start_tap', 'day_chosen', 'place_chosen', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect', 'js_error', 'left')
);

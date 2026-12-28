-- What visitors touch on the page. The primary key keeps each detail once per visit.
ALTER TABLE booking_events DROP CONSTRAINT booking_events_event_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_event_check CHECK (
  event IN ('open', 'app_start', 'ready', 'interact', 'touch', 'start_tap', 'day_chosen', 'place_chosen', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect', 'js_error', 'left')
);
ALTER TABLE booking_events DROP CONSTRAINT booking_events_detail_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_detail_check CHECK (
  detail IN ('', 'name', 'phone', 'email', 'place', 'time', 'server', 'network', 'syntax', 'chunk_load', 'webgl', 'promise', 'other', 'own_script', 'external_script',
    'swipe', 'photo', 'offer_text', 'refund_link', 'whatsapp', 'area_menu', 'ask_us', 'logo', 'tab_gallery', 'tab_bookings', 'tab_profile')
);

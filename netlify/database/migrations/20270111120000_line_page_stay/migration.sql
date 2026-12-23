-- "stay": the /line page was visible for 3 seconds in total.
ALTER TABLE line_page_events DROP CONSTRAINT line_page_events_event_check;
ALTER TABLE line_page_events ADD CONSTRAINT line_page_events_event_check CHECK (event IN ('view', 'stay', 'tap', 'left'));

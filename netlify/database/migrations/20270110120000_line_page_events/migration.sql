-- Anonymous counts from the /line bridge page: views, taps on the LINE links, and pages that went hidden right after a tap.
CREATE TABLE line_page_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event text NOT NULL CHECK (event IN ('view', 'tap', 'left')),
  platform text NOT NULL CHECK (platform IN ('iphone', 'android', 'other')),
  in_app text NOT NULL CHECK (in_app IN ('facebook', 'instagram', 'other')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX line_page_events_created_idx ON line_page_events (created_at DESC);

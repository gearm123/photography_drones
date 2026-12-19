-- Editable customer prices and photographer pay, one row per country. Whole units of the currency.
CREATE TABLE pricing_configs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  country text NOT NULL,
  currency text NOT NULL,
  default_hours integer NOT NULL CHECK (default_hours > 0),
  min_hours integer NOT NULL CHECK (min_hours > 0),
  max_hours integer NOT NULL CHECK (max_hours >= min_hours),
  tiers jsonb NOT NULL,
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX pricing_configs_country_idx ON pricing_configs (lower(country));

INSERT INTO pricing_configs (country, currency, default_hours, min_hours, max_hours, tiers, active)
VALUES (
  'Thailand', 'THB', 2, 1, 8,
  '[
    {"id":"phone","name":"Phone photography","firstHourPrice":1150,"extraHourPrice":600,"payFirstHour":1000,"payExtraHour":500},
    {"id":"camera","name":"Camera photography","firstHourPrice":2000,"extraHourPrice":1000,"payFirstHour":1700,"payExtraHour":850},
    {"id":"drone","name":"Drone photography","firstHourPrice":3000,"extraHourPrice":1500,"payFirstHour":2600,"payExtraHour":1300}
  ]'::jsonb,
  true
);

-- Money columns are whole units of the currency (for example 2000 THB).
CREATE TABLE bookings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id),
  region text,
  country text,
  service text NOT NULL CHECK (service IN ('phone', 'camera', 'drone')),
  hours integer NOT NULL CHECK (hours > 0),
  hourly_price integer NOT NULL CHECK (hourly_price > 0),
  total_amount integer NOT NULL CHECK (total_amount > 0),
  currency text NOT NULL,
  start_at timestamptz NOT NULL,
  meeting_point text NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (
    status IN ('awaiting_payment', 'authorized', 'confirmed', 'completed', 'cancelled', 'expired')
  ),
  payment_provider text NOT NULL,
  payment_id text,
  customer_token text NOT NULL,
  partner_id text
);

CREATE INDEX bookings_created_at_idx ON bookings (created_at DESC);

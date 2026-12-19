-- One ledger entry per finished booking: what the photographer earned, and what was captured from the customer.
CREATE TABLE photographer_payouts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id),
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL,
  reference text NOT NULL,
  paid_on date NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE photographer_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id bigint NOT NULL UNIQUE REFERENCES bookings (id),
  photographer_id bigint NOT NULL REFERENCES photographer_leads (id),
  kind text NOT NULL CHECK (kind IN ('job', 'no_show')),
  pay integer NOT NULL CHECK (pay >= 0),
  captured integer NOT NULL DEFAULT 0 CHECK (captured >= 0),
  currency text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  payout_id bigint REFERENCES photographer_payouts (id)
);
CREATE INDEX photographer_ledger_open_idx ON photographer_ledger (photographer_id, created_at) WHERE payout_id IS NULL;

-- Where to pay a photographer. The details (account number or phone) are encrypted by the server.
CREATE TABLE photographer_payout_methods (
  photographer_id bigint PRIMARY KEY REFERENCES photographer_leads (id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('promptpay', 'truemoney', 'bank')),
  details_encrypted text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bookings ADD COLUMN rated_at timestamptz;

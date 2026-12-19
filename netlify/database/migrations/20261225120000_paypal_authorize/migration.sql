-- PayPal authorize-then-capture: money is held when the customer approves and captured at arrival.
ALTER TABLE bookings
  ADD COLUMN authorization_id text,
  ADD COLUMN authorized_at timestamptz,
  ADD COLUMN capture_id text,
  ADD COLUMN captured_amount integer CHECK (captured_amount IS NULL OR captured_amount >= 0),
  ADD COLUMN refunded_amount integer NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  ADD COLUMN voided_at timestamptz,
  ADD COLUMN assigned_at timestamptz;

-- Fees per country. A null fee means the service's first-hour price.
ALTER TABLE pricing_configs
  ADD COLUMN no_show_fee integer CHECK (no_show_fee IS NULL OR no_show_fee > 0),
  ADD COLUMN late_cancel_fee integer CHECK (late_cancel_fee IS NULL OR late_cancel_fee > 0),
  ADD COLUMN cancel_free_window_now_minutes integer NOT NULL DEFAULT 5 CHECK (cancel_free_window_now_minutes >= 0),
  ADD COLUMN cancel_free_hours_scheduled integer NOT NULL DEFAULT 24 CHECK (cancel_free_hours_scheduled >= 0);

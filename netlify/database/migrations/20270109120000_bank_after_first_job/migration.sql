-- Bank details are asked after the first completed job: when the "add your bank account" card went out, and when its one reminder did.
ALTER TABLE photographer_availability
  ADD COLUMN bank_prompted_at timestamptz,
  ADD COLUMN bank_reminded_at timestamptz;

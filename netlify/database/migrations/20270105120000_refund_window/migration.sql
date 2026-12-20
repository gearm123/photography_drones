-- Customers have 48 hours after a job to report a problem. The report is kept on the booking; an open one holds the photographer's pay.
ALTER TABLE bookings
  ADD COLUMN completed_at timestamptz,
  ADD COLUMN refund_status text CHECK (refund_status IS NULL OR refund_status IN ('requested', 'refunded', 'partial', 'rejected')),
  ADD COLUMN refund_reason text,
  ADD COLUMN refund_text text,
  ADD COLUMN refund_requested_at timestamptz,
  ADD COLUMN refund_resolved_at timestamptz;

UPDATE bookings b SET completed_at = l.created_at FROM photographer_ledger l WHERE l.booking_id = b.id AND l.kind = 'job' AND b.status = 'completed';

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check CHECK (
    status IN (
      'payment_pending', 'searching', 'assigned', 'en_route', 'in_progress', 'completed', 'refund_requested',
      'completed_no_show', 'payment_issue', 'cancelled', 'no_match', 'expired',
      'requested', 'awaiting_payment', 'authorized', 'confirmed'
    )
  );

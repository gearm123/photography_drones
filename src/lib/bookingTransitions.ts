/** The one place that says which status may follow which. Legacy statuses stay so old rows keep working. */
export const bookingTransitions: Record<string, readonly string[]> = {
  payment_pending: ['searching', 'payment_issue', 'cancelled', 'expired'],
  payment_issue: ['payment_pending', 'searching', 'in_progress', 'cancelled'],
  searching: ['assigned', 'no_match', 'cancelled'],
  assigned: ['en_route', 'searching', 'cancelled'],
  en_route: ['in_progress', 'completed_no_show', 'payment_issue', 'searching', 'cancelled'],
  in_progress: ['completed'],
  completed: ['refund_requested'],
  refund_requested: ['completed'],
  completed_no_show: [],
  cancelled: [],
  no_match: ['searching', 'cancelled'],
  expired: [],
  // Legacy, from before dispatch.
  requested: ['payment_pending', 'cancelled'],
  awaiting_payment: ['authorized', 'cancelled', 'expired'],
  authorized: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled'],
}

export const dispatchStatuses = [
  'payment_pending', 'searching', 'assigned', 'en_route', 'in_progress', 'completed', 'refund_requested',
  'completed_no_show', 'payment_issue', 'cancelled', 'no_match', 'expired',
] as const

export function canTransition(from: string, to: string): boolean {
  return bookingTransitions[from]?.includes(to) ?? false
}

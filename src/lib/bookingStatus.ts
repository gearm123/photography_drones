import { canTransition } from './bookingTransitions.ts'

export const bookingStatuses = [
  { value: 'payment_pending', label: 'Payment pending' },
  { value: 'searching', label: 'Searching' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'en_route', label: 'En route' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'refund_requested', label: 'Refund requested' },
  { value: 'completed_no_show', label: 'Completed (no-show)' },
  { value: 'payment_issue', label: 'Payment issue' },
  { value: 'no_match', label: 'No match' },
  { value: 'requested', label: 'Requested' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'authorized', label: 'Authorized' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
] as const

export type BookingStatus = (typeof bookingStatuses)[number]['value']

export const bookingActions = [
  { value: 'paypal_confirm', label: 'Photographer confirmed', from: ['requested', 'payment_pending'], to: 'payment_pending' },
  { value: 'send_link', label: 'Send payment link', from: ['requested', 'payment_pending'], to: 'payment_pending' },
  { value: 'replace_link', label: 'Replace link', from: ['payment_pending'], to: 'payment_pending' },
  { value: 'mark_paid', label: 'Mark as paid', from: ['payment_pending', 'payment_issue'], to: 'searching' },
  { value: 'confirm', label: 'Confirm', from: ['authorized'], to: 'confirmed' },
  { value: 'cancel_fee', label: 'Cancel (charge fee)', from: ['assigned', 'en_route'], to: 'cancelled' },
  { value: 'cancel', label: 'Cancel (no fee)', from: ['requested', 'payment_pending', 'payment_issue', 'searching', 'assigned', 'en_route', 'no_match', 'awaiting_payment', 'authorized', 'confirmed'], to: 'cancelled' },
  { value: 'complete', label: 'Complete', from: ['confirmed', 'in_progress'], to: 'completed' },
] as const satisfies readonly { value: string; label: string; from: readonly BookingStatus[]; to: BookingStatus }[]

export type BookingAction = (typeof bookingActions)[number]['value']

export function actionAllowed(action: BookingAction, status: string): boolean {
  // Keeping the status (replacing a link) is not a transition.
  return bookingActions.some(
    (rule) => rule.value === action && (rule.from as readonly string[]).includes(status) && (rule.to === status || canTransition(status, rule.to)),
  )
}

export function bookingStatusLabel(value: string): string {
  return bookingStatuses.find((status) => status.value === value)?.label ?? value
}

export type AdminBooking = {
  id: string
  reference: string
  paymentLink: string
  paidAt: string
  createdAt: string
  status: string
  customerName: string
  customerPhone: string
  customerWhatsapp: string
  photographerName: string
  photographerWhatsapp: string
  service: string
  hours: number
  total: number
  currency: string
  startAt: string
  meetingPoint: string
  notes: string
  reviewNote: string
  capturedAmount: number
  refundedAmount: number
  customerLink: string
  rating: number | null
  ratingComment: string
  refundStatus: string
  refundReason: string
  refundText: string
  refundRequestedAt: string
}

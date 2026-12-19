export const bookingStatuses = [
  { value: 'requested', label: 'Requested' },
  { value: 'payment_pending', label: 'Payment pending' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'authorized', label: 'Authorized' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
] as const

export type BookingStatus = (typeof bookingStatuses)[number]['value']

export const bookingActions = [
  { value: 'paypal_confirm', label: 'Photographer confirmed', from: ['requested'], to: 'payment_pending' },
  { value: 'send_link', label: 'Send payment link', from: ['requested'], to: 'payment_pending' },
  { value: 'replace_link', label: 'Replace link', from: ['payment_pending'], to: 'payment_pending' },
  { value: 'mark_paid', label: 'Mark as paid', from: ['payment_pending'], to: 'confirmed' },
  { value: 'confirm', label: 'Confirm', from: ['authorized'], to: 'confirmed' },
  { value: 'cancel', label: 'Cancel', from: ['requested', 'payment_pending', 'awaiting_payment', 'authorized', 'confirmed'], to: 'cancelled' },
  { value: 'complete', label: 'Complete', from: ['confirmed'], to: 'completed' },
] as const satisfies readonly { value: string; label: string; from: readonly BookingStatus[]; to: BookingStatus }[]

export type BookingAction = (typeof bookingActions)[number]['value']

export function actionAllowed(action: BookingAction, status: string): boolean {
  return bookingActions.some((rule) => rule.value === action && (rule.from as readonly string[]).includes(status))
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
  customerLink: string
}

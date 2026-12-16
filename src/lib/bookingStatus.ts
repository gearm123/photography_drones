export const bookingStatuses = [
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'authorized', label: 'Authorized' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
] as const

export type BookingStatus = (typeof bookingStatuses)[number]['value']

export const bookingActions = [
  { value: 'confirm', label: 'Confirm', from: ['authorized'], to: 'confirmed' },
  { value: 'cancel', label: 'Cancel', from: ['awaiting_payment', 'authorized'], to: 'cancelled' },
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
}

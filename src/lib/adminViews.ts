/** Pure helpers for the admin list views (filters, badges, test accounts). */

export const bookingViews = [
  { value: 'active', label: 'Active', statuses: ['searching', 'assigned', 'en_route', 'in_progress'] },
  { value: 'completed', label: 'Completed', statuses: ['completed', 'completed_no_show'] },
  { value: 'refund', label: 'Refund requested', statuses: ['refund_requested'] },
  { value: 'cancelled', label: 'Cancelled & no match', statuses: ['cancelled', 'no_match'] },
  { value: 'all', label: 'All', statuses: null },
] as const

export type BookingView = (typeof bookingViews)[number]['value']

export function inBookingView(view: BookingView, status: string): boolean {
  const found = bookingViews.find((item) => item.value === view)
  return !found?.statuses || (found.statuses as readonly string[]).includes(status)
}

export const isTestAccount = (name: string): boolean => /\(TEST\)/i.test(name)

export type Readiness = { lineLinked: boolean; payoutComplete: boolean; available: boolean }

export const readinessViews = [
  { value: 'all', label: 'Everyone' },
  { value: 'ready', label: 'Ready' },
  { value: 'needs_bank', label: 'Needs bank' },
  { value: 'not_on_line', label: 'Not on LINE' },
  { value: 'unavailable', label: 'Unavailable' },
] as const

export type ReadinessView = (typeof readinessViews)[number]['value']

export function inReadinessView(view: ReadinessView, info: Readiness | undefined): boolean {
  if (view === 'all') return true
  if (!info) return false
  if (view === 'ready') return info.lineLinked && info.payoutComplete && info.available
  if (view === 'needs_bank') return !info.payoutComplete
  if (view === 'not_on_line') return !info.lineLinked
  return !info.available
}

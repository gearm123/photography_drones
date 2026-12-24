export const dispatchAdminActions = [
  'assign', 'redispatch', 'arrived', 'job_done', 'photographer_here', 'customer_no_show', 'simulate_accept', 'simulate_decline', 'simulate_checkin', 'simulate_pin', 'simulate_noshow', 'simulate_done',
] as const

export type DispatchAdminAction = (typeof dispatchAdminActions)[number]

export const actionIsDispatchSimulation = (action: unknown): boolean => typeof action === 'string' && action.startsWith('simulate_')

/** The Dispatch tab groups, in display order. */
export const dispatchGroups = [
  { label: 'Searching', statuses: ['searching'] },
  { label: 'Assigned', statuses: ['assigned'] },
  { label: 'En route / arrived', statuses: ['en_route'] },
  { label: 'In progress', statuses: ['in_progress'] },
  { label: 'Completed', statuses: ['completed', 'completed_no_show'] },
  { label: 'No match', statuses: ['no_match'] },
  { label: 'Payment issue', statuses: ['payment_issue'] },
] as const

export type DispatchOffer = {
  id: string
  photographerId: string
  photographerName: string
  wave: number
  sentAt: string | null
  respondedAt: string | null
  response: string | null
  etaMinutes: number | null
}

export type DispatchBooking = {
  id: string
  reference: string
  status: string
  service: string
  hours: number
  mode: string
  startAt: string
  placeName: string
  mapUrl: string
  /** The island. */
  region: string
  notes: string | null
  /** Null for bookings made before pay was saved with them. */
  photographerPay: number | null
  whatsappUrl: string | null
  customerName: string
  customerPhone: string
  assignedPhotographer: { id: string; name: string } | null
  etaMinutes: number | null
  checkedInAt: string | null
  /** The check-in had no booking coordinates to compare with. */
  checkInUnverified: boolean
  /** The photographer has been there 15 minutes or more. */
  noShowAllowed: boolean
  rating: number | null
  ratingComment: string | null
  pinAttempts: number
  capturedAmount: number
  refundedAmount: number
  currency: string
  offers: DispatchOffer[]
  /** Who the admin can assign by hand. */
  eligible: { id: string; name: string; rating: number; onLine: boolean }[]
}

export type PhotographerDispatch = {
  id: string
  available: boolean
  lineLinked: boolean
  payoutComplete: boolean
  /** Bank and last 4 digits, or masked PromptPay. Null when missing or unreadable. */
  payoutMasked: string | null
  accepted: number
  declined: number
  ignored: number
  cancelledAfterAccept: number
  noShowByPhotographer: number
  ratingAverage: number | null
  ratingCount: number
  latestRatings: { reference: string; rating: number; comment: string | null; ratedAt: string | null }[]
}

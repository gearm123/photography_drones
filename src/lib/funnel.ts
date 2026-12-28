export const funnelEvents = ['open', 'app_start', 'ready', 'interact', 'touch', 'start_tap', 'day_chosen', 'place_chosen', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect', 'js_error', 'left'] as const
/** The only details a "touch" event may carry. */
export const funnelTouches = ['swipe', 'photo', 'offer_text', 'refund_link', 'whatsapp', 'area_menu', 'ask_us', 'logo', 'tab_gallery', 'tab_bookings', 'tab_profile', 'other'] as const
export const funnelDevices = ['iphone', 'android', 'desktop', 'unknown'] as const
export const funnelPeriods = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: '7 days' },
] as const

export type FunnelPeriod = (typeof funnelPeriods)[number]['value']
export type FunnelDevice = (typeof funnelDevices)[number]
export type DeviceCounts = Record<FunnelDevice, number>

export type Tally = { value: string; visits: number }[]

/** Visits of one device that never reached "ready". */
export type NotReady = {
  device: FunnelDevice
  visits: number
  leftMedianMs: number | null
  stages: Tally
  browserVersions: Tally
  nets: Tally
  errors: Tally
}

/** JavaScript errors of one device, ready or not. */
export type ErrorGroup = { device: FunnelDevice; visits: number; errors: Tally; wheres: Tally }

/** One visit, for the "Visits" list. `null` means the visit never reported it. */
export type VisitRow = {
  /** Thailand time of the first event, "YYYY-MM-DD HH:mm:ss". */
  time: string
  device: FunnelDevice
  app: string
  browserVersion: number | null
  hidden: boolean | null
  step: string
  readyMs: number | null
  leftMs: number | null
  errors: string[]
  /** "touch" details, first touched first. */
  touched: string[]
}

export type FunnelReport = {
  visitList: VisitRow[]
  visits: number
  /** Visits opened hidden that never reached "ready". Left out of every other number and list. */
  hiddenCopies: number
  visitsByDevice: DeviceCounts
  visitsByApp: { app: string; visits: number }[]
  steps: { event: string; visits: number; byDevice: DeviceCounts }[]
  readyMedianMs: number | null
  touches: { detail: string; visits: number; byDevice: DeviceCounts }[]
  formErrors: { field: string; visits: number; byDevice: DeviceCounts }[]
  sources: string[]
  countries: string[]
  byCountry: { country: string; visits: number; ready: number }[]
  notReady: NotReady[]
  jsErrors: ErrorGroup[]
  bookings: { created: number; paid: number; unpaid: number }
}

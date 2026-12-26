export const funnelEvents = ['open', 'ready', 'interact', 'form_open', 'form_start', 'form_error', 'submit', 'submit_failed', 'paypal_redirect'] as const
export const funnelDevices = ['iphone', 'android', 'desktop', 'unknown'] as const
export const funnelPeriods = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: '7 days' },
] as const

export type FunnelPeriod = (typeof funnelPeriods)[number]['value']
export type FunnelDevice = (typeof funnelDevices)[number]
export type DeviceCounts = Record<FunnelDevice, number>

export type FunnelReport = {
  visits: number
  visitsByDevice: DeviceCounts
  visitsByApp: { app: string; visits: number }[]
  steps: { event: string; visits: number; byDevice: DeviceCounts }[]
  readyMedianMs: number | null
  formErrors: { field: string; visits: number; byDevice: DeviceCounts }[]
  sources: string[]
  bookings: { created: number; paid: number; unpaid: number }
}

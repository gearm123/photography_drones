import type { Region } from './regions.ts'

const HOUR = 60 * 60 * 1000
export const MIN_LEAD_MS = 4 * HOUR
export const MAX_LEAD_MS = 7 * 24 * HOUR

/**
 * The start time of a scheduled booking, as a Date, or null when it is invalid or outside now+4h..now+7 days.
 * A time sent without a zone is read as the region's local time (Asia/Bangkok for Thailand).
 */
export function scheduledStart(raw: unknown, region: Region, now = Date.now()): Date | null {
  if (typeof raw !== 'string') return null
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?$/.exec(raw.trim())
  if (!match) return null
  const time = Date.parse(`${match[1]}${match[2] ?? region.utcOffset}`)
  return time >= now + MIN_LEAD_MS && time <= now + MAX_LEAD_MS ? new Date(time) : null
}

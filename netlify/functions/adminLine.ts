// LINE pushes to the admin: whichever LINE account is linked to the photographer in ADMIN_LINE_PHOTOGRAPHER_ID.
import { jobOfferText } from '../../src/lib/dispatchMessages.ts'
import { serviceTierNames } from '../../src/lib/pricing.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { SITE_ORIGIN } from '../../src/seo/site.ts'
import { dispatchConfig } from './dispatchEngine.ts'
import { lineSettings, realLineApi } from './line.ts'

type Row = Record<string, unknown>

const first = (value: unknown): Row | undefined => (Array.isArray(value) ? (value as Row[])[0] : undefined)

/** Where to push, or null when the admin's LINE is not set up. */
async function adminLine(db: QueryDatabase) {
  const id = process.env.ADMIN_LINE_PHOTOGRAPHER_ID?.trim() ?? ''
  const line = lineSettings()
  if (!/^\d{1,15}$/.test(id) || !line) return null
  const channel = first(await db.sql`SELECT channel FROM photographer_availability WHERE photographer_id = ${Number(id)}`)?.channel
  return channel ? { api: realLineApi(line.token), to: String(channel) } : null
}

async function push(db: QueryDatabase, texts: () => Promise<string[]>): Promise<void> {
  try {
    const admin = await adminLine(db)
    if (!admin) return
    await admin.api.push(admin.to, (await texts()).map((text) => ({ type: 'text', text: text.slice(0, 5000) })))
  } catch (error) {
    // Never throws: a LINE failure must not fail the booking.
    console.error(`admin LINE message failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

export function lineAdminAlert(db: QueryDatabase, subject: string, detail: string): Promise<void> {
  return push(db, async () => [`${subject}\n${detail}`])
}

/** A paid booking: the summary, then the job offer on its own so it can be forwarded to photographers. */
export function lineAdminNewBooking(db: QueryDatabase, bookingId: unknown, now = Date.now()): Promise<void> {
  return push(db, async () => {
    const row = first(await db.sql`SELECT * FROM bookings WHERE id = ${Number(bookingId)}`)
    if (!row) throw new Error('booking not found')
    const mode = row.mode === 'now' ? 'now' : 'scheduled'
    const start = new Date(row.start_at as string | Date)
    const service = String(row.service)
    const hours = Number(row.hours)
    // "Book now" is searched from payment; a scheduled booking until shortly before it starts.
    const left = mode === 'now' ? dispatchConfig.nowNoMatchAfterMs : start.getTime() - dispatchConfig.scheduledNoMatchBeforeMs - now
    const summary = [
      'NEW BOOKING',
      mode === 'now' ? 'Book now' : 'Scheduled',
      `Reference: ${String(row.reference)}`,
      `Place: ${String(row.place_name ?? row.meeting_point ?? '')}`,
      `Start: ${start.toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' })} (Thailand)`,
      `Hours: ${hours}`,
      `Service: ${serviceTierNames[service as keyof typeof serviceTierNames] ?? service}`,
      `Minutes left to find someone: ${Math.max(0, Math.floor(left / 60_000))}`,
      `${SITE_ORIGIN}/admin`,
    ].join('\n')
    const offer = jobOfferText({
      region: row.region == null ? '' : String(row.region),
      mode,
      startAt: start.toISOString(),
      hours,
      service,
      photographerPay: row.photographer_pay == null ? null : Number(row.photographer_pay),
      currency: String(row.currency),
    })
    return [summary, offer]
  })
}
